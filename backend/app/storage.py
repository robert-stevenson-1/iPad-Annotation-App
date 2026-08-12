from __future__ import annotations

import json
import os
import tempfile
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from PIL import Image

from .config import ClassDef, Config
from .schemas import AnnotationDocument, ImageRecord

PREVIEW_DIR = "previews"

MAX_UPLOAD_BYTES = 100 * 1024 * 1024  # 100 MB per uploaded tile


class UploadTooLarge(Exception):
    """Raised when an uploaded file exceeds MAX_UPLOAD_BYTES (HTTP 413)."""

    def __init__(self, name: str):
        self.name = name
        super().__init__(f"{name} exceeds the {MAX_UPLOAD_BYTES // (1024 * 1024)} MB upload limit")


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class Storage:
    """Project-scoped storage: one in-memory image index per project root.

    All paths resolve under `root` (data/projects/<slug>/); app-level settings
    (extensions, annotator, split, yolo variant) come from `cfg`.
    """
    cfg: Config
    root: Path
    project: Project | None = None
    _images: dict[str, ImageRecord] = field(default_factory=dict)
    _scanned: bool = False
    _dir_sig: tuple | None = None

    @property
    def tiles(self) -> Path:
        return self.root / "tiles"

    @property
    def annotations_dir(self) -> Path:
        return self.root / "annotations"

    @property
    def exports_dir(self) -> Path:
        return self.root / "exports"

    @property
    def classes_file(self) -> Path:
        return self.root / "classes.json"

    # ---- classes ----
    # Runtime-editable class list. The committed config.yaml classes are the
    # per-project seed; once the user edits classes in the UI we persist an
    # override file in the project root that wins on the next startup.
    def _classes_override(self) -> list[ClassDef] | None:
        p = self.classes_file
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
        p = self.classes_file
        p.parent.mkdir(parents=True, exist_ok=True)
        self._atomic_write_text(p, json.dumps(data, indent=2))
        return self.get_classes()

    def _atomic_write_text(self, p: Path, text: str) -> None:
        tmp_fd, tmp_path = tempfile.mkstemp(dir=p.parent, suffix=".tmp")
        try:
            with os.fdopen(tmp_fd, "w") as f:
                f.write(text)
            os.replace(tmp_path, p)
        finally:
            if os.path.exists(tmp_path):
                os.unlink(tmp_path)

    def ensure_dirs(self) -> None:
        for d in (self.tiles, self.annotations_dir, self.exports_dir,
                  self.annotations_dir / PREVIEW_DIR):
            d.mkdir(parents=True, exist_ok=True)

    def _tiles_sig(self) -> tuple | None:
        """(mtime, size) of the tiles dir — changes on add/remove/rename."""
        try:
            st = self.tiles.stat()
        except FileNotFoundError:
            return None
        return (st.st_mtime, st.st_size)

    def _ensure_scanned(self) -> None:
        sig = self._tiles_sig()
        # ponytail: re-scan on dir-signature change so files added/removed via
        # the folder show up without a restart or the Scan button. Covers
        # add/remove/rename; in-place byte edits of an existing file miss it
        # (switch to per-file stat if that ever matters).
        if not self._scanned or sig != self._dir_sig:
            self.scan()

    def scan(self) -> int:
        """Scan the project's tiles dir into the in-memory index."""
        self.ensure_dirs()
        index: dict[str, ImageRecord] = {}
        for p in sorted(self.tiles.iterdir()):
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
                modified=datetime.fromtimestamp(p.stat().st_mtime, tz=timezone.utc),
                box_count=len(doc.boxes) if doc else 0,
                mask_count=len(doc.masks) if doc else 0,
            )
        self._images = index
        self._scanned = True
        self._dir_sig = self._tiles_sig()
        return len(index)

    def ingest_uploads(self, files: list[Any]) -> list[str]:
        """Persist uploaded tiles into this project's tiles dir. Returns saved names.

        Enforces MAX_UPLOAD_BYTES per file (aborts + deletes the partial file).
        """
        self.ensure_dirs()
        saved = []
        for f in files:
            name = (f.filename or "").split("/")[-1] or "upload.png"
            ext = Path(name).suffix.lower()
            if ext not in self.cfg.extensions:
                continue
            if f.size is not None and f.size > MAX_UPLOAD_BYTES:
                raise UploadTooLarge(name)
            dest = self._unique_path(self.tiles / name)
            try:
                self._stream_upload(f.file, dest)
            except UploadTooLarge:
                dest.unlink(missing_ok=True)
                raise
            saved.append(dest.name)
        if saved:
            self.scan()
        return saved

    def _stream_upload(self, src, dest: Path) -> None:
        total = 0
        with dest.open("wb") as out:
            while chunk := src.read(1024 * 1024):
                total += len(chunk)
                if total > MAX_UPLOAD_BYTES:
                    raise UploadTooLarge(dest.name)
                out.write(chunk)

    def _unique_path(self, p: Path) -> Path:
        if not p.exists():
            return p
        i = 1
        while True:
            cand = p.with_name(f"{p.stem}-{i}{p.suffix}")
            if not cand.exists():
                return cand
            i += 1

    def _dimensions(self, p: Path) -> tuple[int, int]:
        try:
            old = Image.MAX_IMAGE_PIXELS
            Image.MAX_IMAGE_PIXELS = None
            try:
                with Image.open(p) as im:
                    return im.size
            finally:
                Image.MAX_IMAGE_PIXELS = old
        except Exception:
            return 0, 0

    # ---- image records ----
    def list_images(
        self,
        status: str | None,
        offset: int,
        limit: int,
        sort_by: str = "name",
        sort_order: str = "asc",
    ) -> list[ImageRecord]:
        self._ensure_scanned()
        reverse = sort_order == "desc"
        if sort_by == "modified":
            # Two-step stable sort: group None (no mtime) last, then order by
            # mtime in the requested direction without moving the None group.
            recs = sorted(self._images.values(), key=lambda r: r.modified is None)
            recs = sorted(
                recs,
                key=lambda r: r.modified or datetime.min.replace(tzinfo=timezone.utc),
                reverse=reverse,
            )
        else:  # name
            recs = sorted(self._images.values(), key=lambda r: r.filename, reverse=reverse)
        if status:
            recs = [r for r in recs if r.status == status]
        return recs[offset : offset + limit] if limit else recs[offset:]

    def total_images(self) -> int:
        self._ensure_scanned()
        return len(self._images)

    def get_image(self, image_id: str) -> ImageRecord | None:
        self._ensure_scanned()
        return self._images.get(image_id)

    def file_path(self, image_id: str) -> Path | None:
        rec = self.get_image(image_id)
        return (self.tiles / rec.filename) if rec else None

    def is_browser_decodable(self, image_id: str) -> bool:
        rec = self.get_image(image_id)
        return bool(rec) and rec.filename.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}

    def preview_path(self, image_id: str) -> Path | None:
        """Generate (or reuse) a browser-decodable PNG preview for non-decodable tiles."""
        rec = self.get_image(image_id)
        if not rec:
            return None
        out = self.annotations_dir / PREVIEW_DIR / f"{image_id}.png"
        if out.exists():
            return out
        src = self.file_path(image_id)
        if src is None:
            return None
        old = Image.MAX_IMAGE_PIXELS
        Image.MAX_IMAGE_PIXELS = None
        try:
            with Image.open(src) as im:
                rgb = im.convert("RGB")
                rgb.save(out, format="PNG")
        finally:
            Image.MAX_IMAGE_PIXELS = old
        return out

    # ---- annotations ----
    def _doc_path(self, image_id: str) -> Path:
        return self.annotations_dir / f"{image_id}.json"

    def _load_doc(self, image_id: str) -> AnnotationDocument | None:
        p = self._doc_path(image_id)
        if not p.exists():
            return None
        try:
            return AnnotationDocument.model_validate_json(p.read_text())
        except Exception:
            return None

    def get_document(self, image_id: str) -> AnnotationDocument | None:
        self._ensure_scanned()
        return self._load_doc(image_id)

    def all_documents(self) -> list[AnnotationDocument]:
        self._ensure_scanned()
        return [d for image_id in self._images if (d := self._load_doc(image_id))]

    def save_document(self, doc: AnnotationDocument) -> AnnotationDocument:
        self._ensure_scanned()
        rec = self.get_image(doc.image_id)
        if rec is None:
            raise KeyError(f"unknown image {doc.image_id}")
        doc.width = rec.width
        doc.height = rec.height
        doc.updated = _utcnow()
        p = self._doc_path(doc.image_id)
        self._atomic_write_text(p, doc.model_dump_json(indent=2))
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

    def delete_images(self, image_ids: list[str]) -> int:
        """Delete tile files + annotation docs + previews; returns count removed."""
        self._ensure_scanned()
        deleted = 0
        for image_id in image_ids:
            rec = self._images.pop(image_id, None)
            if rec is None:
                continue
            (self.tiles / rec.filename).unlink(missing_ok=True)
            self._doc_path(image_id).unlink(missing_ok=True)
            (self.annotations_dir / PREVIEW_DIR / f"{image_id}.png").unlink(missing_ok=True)
            deleted += 1
        return deleted

    # ---- progress ----
    def progress(self) -> dict:
        self._ensure_scanned()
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
