from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, model_validator


class Box(BaseModel):
    id: str
    class_id: int
    x: float
    y: float
    w: float
    h: float


class Mask(BaseModel):
    id: str
    class_id: int
    type: Literal["brush", "polygon"]
    # [x, y] or [x, y, pressure]; polygon points are closed vertex lists
    points: list[list[float]] = Field(min_length=1)


class AnnotationDocument(BaseModel):
    image_id: str
    width: int = 0
    height: int = 0
    annotator: str = "robert"
    status: Literal["pending", "annotated", "skipped"] = "annotated"
    updated: datetime | None = None
    boxes: list[Box] = []
    masks: list[Mask] = []

    @model_validator(mode="after")
    def _boxes_positive(self):
        for b in self.boxes:
            if b.w <= 0 or b.h <= 0:
                raise ValueError(f"box {b.id} must have positive w/h")
        return self


class ImageDeleteRequest(BaseModel):
    image_ids: list[str] = Field(min_length=1)


class ImageRecord(BaseModel):
    image_id: str
    filename: Path
    width: int
    height: int
    status: Literal["pending", "annotated", "skipped"]
    annotator: str
    updated: datetime | None = None
    modified: datetime | None = None
    box_count: int = 0
    mask_count: int = 0


class ProgressReport(BaseModel):
    total: int
    pending: int
    annotated: int
    skipped: int
    per_class: dict[int, int]


class ClassDefOut(BaseModel):
    id: int
    name: str
    color: str
    hotkey: str | None = None


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    slug: str | None = Field(default=None, max_length=64, pattern=r"^[a-z0-9-]+$")


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    archived: bool | None = None
    yolo_url: str | None = Field(default=None, max_length=500)
    sam_url: str | None = Field(default=None, max_length=500)
    sam_model: str | None = Field(default=None, max_length=100)


class ProjectOut(BaseModel):
    id: int
    slug: str
    name: str
    owner: str
    role: str
    created: str
    archived: bool
    yolo_url: str | None = None
    sam_url: str | None = None
    sam_model: str | None = None
    image_count: int = 0
    annotated_count: int = 0
