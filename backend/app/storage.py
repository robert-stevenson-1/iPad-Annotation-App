from __future__ import annotations

import os
import tempfile
import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image

from .config import ClassDef, Config
from .schemas import AnnotationDocument, ImageRecord

PREVIEW_DIR = "previews"


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class Storage:
    cfg: Config
    _images: dict[str, ImageRecord] = field(default_factory=dict)

    # ---- classes ----
    # Runtime-editable class list. The committed config.yaml is the default;
    # once the user edits classes in the UI we persist an override file that
    # wins on the next startup.
    def _classes_override(self) -> list[ClassDef] | None:
        p = self.cfg.classes_file
        if not p.exists():
            return None
        try:
            raw = json.loads(p.read_text())
        except Exception:
            return None
        return [ClassDef(id=int(c["id"]), name=c["name"], color=c["color"], hotkey=c.get("hotkey")) for c in raw]

    def get_classes(self) -> list[ClassDef]:
        return self._classes_override() or list(self.cfg.classes)

    def save_classes(self, classes: list[ClassDef]) -> list[ClassDef]:
        data = [{"id": c.id, "name": c.name, "color": c.color, "hotkey": c.hotkey} for c in classes]
        p = self.cfg.classes_file
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp_fd, tmp_path = tempfile.mkstemp(dir=p.parent, suffix=".tmp")
        try:
            with os.fdopen(tmp_fd, "w") as f:
                f.write(json.dumps(data, indent=2))
            os.replace(tmp_path, p)
        finally:
            if os.path.exists(tmp_path):
                os.unlink(tmp_path)
        self.cfg.classes = list(classes)
        return self.get_classes()

    def ensure_dirs(self) -> None:
        for d in (self.cfg.tiles, self.cfg.annotations_dir, self.cfg.exports_dir,
                  self.cfg.annotations_dir / PREVIEW_DIR):
            d.mkdir(parents=True, exist_ok=True)

    def scan(self) -> int:
        """Scan tiles dir into the in-memory index. Returns number of tiles found."""
        self.ensure_dirs()
        index: dict[str, ImageRecord] = {}
        for p in sorted(self.cfg.tiles.iterdir()):
            if not p.is_file() or p.suffix.lower() not in self.cfg.extensions:
                continue
            image_id = p.stem
            width, height = self._dimensions(p)
            doc = self._load_doc(image_id)
            index[image_id] = ImageRecord(
                image_id=image_id,
                filename=Path(p.name),
                width=width,
                height=height,
                status=doc.status if doc else "pending",
                annotator=doc.annotator if doc else self.cfg.annotator,
                updated=doc.updated if doc else None,
                box_count=len(doc.boxes) if doc else 0,
                mask_count=len(doc.masks) if doc else 0,
            )
        self._images = index
        return len(index)

    def _dimensions(self, p: Path) -> tuple[int, int]:
        try:
            with Image.open(p) as im:
                return im.size
        except Exception:
            return 0, 0

    # ---- image records ----
    def list_images(self, status: str | None, offset: int, limit: int) -> list[ImageRecord]:
        recs = sorted(self._images.values(), key=lambda r: r.filename)
        if status:
            recs = [r for r in recs if r.status == status]
        return recs[offset : offset + limit] if limit else recs[offset:]

    def total_images(self) -> int:
        return len(self._images)

    def get_image(self, image_id: str) -> ImageRecord | None:
        return self._images.get(image_id)

    def file_path(self, image_id: str) -> Path | None:
        rec = self._images.get(image_id)
        return (self.cfg.tiles / rec.filename) if rec else None

    def is_browser_decodable(self, image_id: str) -> bool:
        rec = self._images.get(image_id)
        return bool(rec) and rec.filename.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}

    def preview_path(self, image_id: str) -> Path | None:
        """Generate (or reuse) a browser-decodable PNG preview for non-decodable tiles."""
        rec = self._images.get(image_id)
        if not rec:
            return None
        out = self.cfg.annotations_dir / PREVIEW_DIR / f"{image_id}.png"
        if out.exists():
            return out
        src = self.file_path(image_id)
        if src is None:
            return None
        with Image.open(src) as im:
            rgb = im.convert("RGB")
            rgb.save(out, format="PNG")
        return out

    # ---- annotations ----
    def _doc_path(self, image_id: str) -> Path:
        return self.cfg.annotations_dir / f"{image_id}.json"

    def _load_doc(self, image_id: str) -> AnnotationDocument | None:
        p = self._doc_path(image_id)
        if not p.exists():
            return None
        try:
            return AnnotationDocument.model_validate_json(p.read_text())
        except Exception:
            return None

    def get_document(self, image_id: str) -> AnnotationDocument | None:
        return self._load_doc(image_id)

    def all_documents(self) -> list[AnnotationDocument]:
        return [d for image_id in self._images if (d := self._load_doc(image_id))]

    def save_document(self, doc: AnnotationDocument) -> AnnotationDocument:
        rec = self.get_image(doc.image_id)
        if rec is None:
            raise KeyError(f"unknown image {doc.image_id}")
        doc.width = rec.width
        doc.height = rec.height
        doc.updated = _utcnow()
        p = self._doc_path(doc.image_id)
        tmp_fd, tmp_path = tempfile.mkstemp(dir=p.parent, suffix=".tmp")
        try:
            with os.fdopen(tmp_fd, "w") as f:
                f.write(doc.model_dump_json(indent=2))
            os.replace(tmp_path, p)
        finally:
            if os.path.exists(tmp_path):
                os.unlink(tmp_path)
        self._images[doc.image_id].status = doc.status
        self._images[doc.image_id].box_count = len(doc.boxes)
        self._images[doc.image_id].mask_count = len(doc.masks)
        self._images[doc.image_id].annotator = doc.annotator
        self._images[doc.image_id].updated = doc.updated
        return doc

    def delete_document(self, image_id: str) -> bool:
        p = self._doc_path(image_id)
        if not p.exists():
            return False
        p.unlink()
        if rec := self._images.get(image_id):
            rec.status = "pending"
            rec.box_count = 0
            rec.mask_count = 0
            rec.updated = None
        return True

    # ---- progress ----
    def progress(self) -> dict:
        total = len(self._images)
        counts = {"pending": 0, "annotated": 0, "skipped": 0}
        per_class: dict[int, int] = {}
        for rec in self._images.values():
            counts[rec.status] = counts.get(rec.status, 0) + 1
            if doc := self._load_doc(rec.image_id):
                for b in doc.boxes:
                    per_class[b.class_id] = per_class.get(b.class_id, 0) + 1
                for m in doc.masks:
                    per_class[m.class_id] = per_class.get(m.class_id, 0) + 1
        return {"total": total, **counts, "per_class": per_class}
