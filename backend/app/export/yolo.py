from __future__ import annotations

from ..config import ClassDef
from ..schemas import AnnotationDocument
from . import raster

# YOLOv8-seg label lines: `class_id x1 y1 x2 y2 ...` with normalized coords.
# Boxes become 4-corner polygons; masks become their outline / vertices.
def build_yolo(docs: list[AnnotationDocument], classes: list[ClassDef]) -> dict[str, str]:
    out: dict[str, str] = {}
    for doc in docs:
        lines: list[str] = []
        for b in doc.boxes:
            poly = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]
            lines.append(_segment_line(b.class_id, poly, doc.width, doc.height))
        for m in doc.masks:
            if m.type == "polygon":
                poly = [p[:2] for p in m.points]
            else:
                poly = raster.ribbon_outline(m.points)
            lines.append(_segment_line(m.class_id, poly, doc.width, doc.height))
        out[doc.image_id] = "\n".join(lines)
    return out


def _segment_line(class_id: int, poly: list[list[float]], w: int, h: int) -> str:
    parts = [str(class_id)]
    for x, y in poly:
        parts.append(f"{min(max(x / w, 0), 1):.6f}")
        parts.append(f"{min(max(y / h, 0), 1):.6f}")
    return " ".join(parts)
