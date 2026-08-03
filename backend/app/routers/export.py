from __future__ import annotations

import shutil
from pathlib import Path

from fastapi import APIRouter, Depends, Request

from ..storage import Storage
from ..config import Config
from ..export import coco, yolo

router = APIRouter(prefix="/api/export", tags=["export"])


def get_storage(request: Request) -> Storage:
    return request.app.state.storage


def get_config(request: Request) -> Config:
    return request.app.state.cfg


@router.post("")
def export(storage: Storage = Depends(get_storage), cfg: Config = Depends(get_config)):
    docs = [d for d in storage.all_documents() if d.boxes or d.masks]
    n_coco, n_yolo = 0, 0
    if docs:
        n_coco = _write_coco(storage, docs, cfg)
        n_yolo = _write_yolo(storage, docs, cfg)
    return {"images": len(docs), "coco_annotations": n_coco, "yolo_files": n_yolo}


def _write_coco(storage: Storage, docs, cfg: Config) -> int:
    out_dir = cfg.exports_dir / "coco"
    (out_dir / "images").mkdir(parents=True, exist_ok=True)
    for d in docs:
        _copy_tile(storage, d.image_id, out_dir / "images" / f"{d.image_id}.png")
    data = coco.build_coco(docs, storage.get_classes())
    _atomic_write(out_dir / "annotations.json", __import__("json").dumps(data, indent=2))
    return len(data["annotations"])


def _write_yolo(storage: Storage, docs, cfg: Config) -> int:
    root = cfg.exports_dir / "yolo"
    labels = yolo.build_yolo(docs, storage.get_classes())
    img_dir = root / "images"
    lbl_dir = root / "labels"
    img_dir.mkdir(parents=True, exist_ok=True)
    lbl_dir.mkdir(parents=True, exist_ok=True)
    for image_id, text in labels.items():
        _copy_tile(storage, image_id, img_dir / f"{image_id}.png")
        _atomic_write(lbl_dir / f"{image_id}.txt", text)
    _atomic_write(root / "classes.txt", "\n".join(c.name for c in storage.get_classes()))
    _atomic_write(root / "data.yaml", _yaml(cfg, storage.get_classes()))
    return len(labels)


def _copy_tile(storage: Storage, image_id: str, dest: Path) -> None:
    src = storage.file_path(image_id)
    if src is None:
        return
    if src.suffix.lower() != dest.suffix.lower():
        from PIL import Image
        with Image.open(src) as im:
            im.convert("RGB").save(dest, format="PNG")
    else:
        shutil.copy2(src, dest)


def _atomic_write(path: Path, text: str) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text)
    tmp.replace(path)


def _yaml(cfg: Config, classes) -> str:
    names = ", ".join(f"'{c.name}'" for c in classes)
    split = cfg.split
    return (
        f"path: {cfg.exports_dir / 'yolo'}\n"
        f"train: images\n"
        f"val: images\n"
        f"nc: {len(classes)}\n"
        f"names: [{names}]\n"
        f"# split: train {split.get('train', 0.8)} / val {split.get('val', 0.2)}\n"
    )
