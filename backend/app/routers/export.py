from __future__ import annotations

import json
import shutil
import zipfile
from pathlib import Path

from fastapi import APIRouter, Depends
from fastapi.responses import FileResponse

from ..deps import get_storage
from ..storage import Storage

router = APIRouter(prefix="/api/projects/{slug}/export", tags=["export"])


@router.post("")
def export(slug: str, storage: Storage = Depends(get_storage)):
    docs = [d for d in storage.all_documents() if d.boxes or d.masks]
    n_coco, n_yolo = 0, 0
    if docs:
        n_coco = _write_coco(storage, docs)
        n_yolo = _write_yolo(storage, docs)
    return {"images": len(docs), "coco_annotations": n_coco, "yolo_files": n_yolo}


@router.get("/download")
def download(slug: str, storage: Storage = Depends(get_storage)):
    """Regenerate the COCO + YOLO datasets and serve them as a single zip."""
    docs = [d for d in storage.all_documents() if d.boxes or d.masks]
    if docs:
        _write_coco(storage, docs)
        _write_yolo(storage, docs)
    zip_path = storage.exports_dir / f"{slug}-dataset.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for name in ("coco", "yolo"):
            base = storage.exports_dir / name
            if not base.exists():
                continue
            for p in sorted(base.rglob("*")):
                if p.is_file():
                    zf.write(p, p.relative_to(storage.exports_dir))
    return FileResponse(zip_path, media_type="application/zip", filename=f"{slug}-dataset.zip")


def _write_coco(storage: Storage, docs) -> int:
    from ..export import coco

    out_dir = storage.exports_dir / "coco"
    shutil.rmtree(out_dir, ignore_errors=True)
    img_dir = out_dir / "images"
    img_dir.mkdir(parents=True, exist_ok=True)
    file_names = {}
    for d in docs:
        if fn := _copy_tile(storage, d.image_id, img_dir):
            file_names[d.image_id] = fn
    data = coco.build_coco(docs, storage.get_classes(), file_names)
    _atomic_write(out_dir / "annotations.json", json.dumps(data, indent=2))
    return len(data["annotations"])


def _write_yolo(storage: Storage, docs) -> int:
    from ..export import yolo

    root = storage.exports_dir / "yolo"
    shutil.rmtree(root, ignore_errors=True)
    labels = yolo.build_yolo(docs, storage.get_classes())
    img_dir = root / "images"
    lbl_dir = root / "labels"
    img_dir.mkdir(parents=True, exist_ok=True)
    lbl_dir.mkdir(parents=True, exist_ok=True)
    for image_id, text in labels.items():
        _copy_tile(storage, image_id, img_dir)
        _atomic_write(lbl_dir / f"{image_id}.txt", text)
    _atomic_write(root / "classes.txt", "\n".join(c.name for c in storage.get_classes()))
    _atomic_write(root / "data.yaml", _yaml(storage))
    return len(labels)


def _copy_tile(storage: Storage, image_id: str, img_dir: Path) -> str | None:
    """Copy the original tile verbatim into img_dir; returns the copied name."""
    src = storage.file_path(image_id)
    if src is None:
        return None
    dest = img_dir / src.name
    shutil.copy2(src, dest)
    return src.name


def _atomic_write(path: Path, text: str) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text)
    tmp.replace(path)


def _yaml(storage: Storage) -> str:
    classes = storage.get_classes()
    names = ", ".join(f"'{c.name}'" for c in classes)
    split = storage.cfg.split
    return (
        f"path: {storage.exports_dir / 'yolo'}\n"
        f"train: images\n"
        f"val: images\n"
        f"nc: {len(classes)}\n"
        f"names: [{names}]\n"
        f"# split: train {split.get('train', 0.8)} / val {split.get('val', 0.2)}\n"
    )
