from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

CFG_DIR = Path(__file__).resolve().parent.parent


@dataclass
class ClassDef:
    id: int
    name: str
    color: str
    hotkey: str | None = None


@dataclass
class Config:
    classes: list[ClassDef]
    tiles_dir: Path
    annotations_dir: Path
    exports_dir: Path
    extensions: list[str]
    annotator: str
    split: dict[str, float]
    yolo_variant: str
    classes_file: Path

    @property
    def tiles(self) -> Path:
        return self.tiles_dir

    @property
    def data_dir(self) -> Path:
        # Parent of the legacy tiles dir; hosts app.db + projects/.
        return self.tiles_dir.parent


def _resolve(p: Path) -> Path:
    return p if p.is_absolute() else (CFG_DIR / p).resolve()


def load_config(path: Path | None = None) -> Config:
    path = path or (CFG_DIR / "config.yaml")
    if not path.exists():
        example = CFG_DIR / "config.example.yaml"
        if example.exists():
            path.write_text(example.read_text())
    raw: dict[str, Any] = yaml.safe_load(path.read_text())

    classes_raw = raw["classes"]
    classes = [
        ClassDef(id=int(c["id"]), name=c["name"], color=c["color"], hotkey=c.get("hotkey"))
        for c in classes_raw
    ]

    ds = raw["dataset"]
    split = raw.get("export", {}).get("split", {"train": 0.8, "val": 0.2, "seed": 42})
    yolo_variant = raw.get("export", {}).get("yolo", {}).get("variant", "v8")
    return Config(
        classes=classes,
        tiles_dir=_resolve(Path(ds["tiles_dir"])),
        annotations_dir=_resolve(Path(ds["annotations_dir"])),
        exports_dir=_resolve(Path(ds["exports_dir"])),
        extensions=[e.lower() for e in ds.get("extensions", [".png", ".jpg", ".jpeg", ".tif", ".tiff"])],
        annotator=raw.get("annotator", "robert"),
        split={"train": float(split.get("train", 0.8)), "val": float(split.get("val", 0.2)), "seed": int(split.get("seed", 42))},
        yolo_variant=yolo_variant,
        classes_file=_resolve(Path(raw.get("dataset", {}).get("classes_file", "../data/classes.json"))),
    )
