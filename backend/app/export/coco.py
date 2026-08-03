from __future__ import annotations

from ..config import ClassDef
from ..schemas import AnnotationDocument
from . import raster

# Build a COCO-format annotations dict from a list of annotation documents.
# Boxes -> bbox; polygon masks -> polygon segmentation; brush masks -> RLE.
# file_names maps image_id -> the tile's original filename (default: {id}.png).
def build_coco(docs: list[AnnotationDocument], classes: list[ClassDef], file_names: dict[str, str] | None = None) -> dict:
    images = []
    annotations = []
    ann_id = 0

    for doc in docs:
        images.append({
            "id": doc.image_id,
            "width": doc.width,
            "height": doc.height,
            "file_name": (file_names or {}).get(doc.image_id, f"{doc.image_id}.png"),
        })
        for b in doc.boxes:
            ann_id += 1
            annotations.append({
                "id": ann_id,
                "image_id": doc.image_id,
                "category_id": b.class_id,
                "bbox": [round(b.x, 2), round(b.y, 2), round(b.w, 2), round(b.h, 2)],
                "area": round(b.w * b.h, 2),
                "iscrowd": 0,
                "segmentation": [],
            })
        for m in doc.masks:
            ann_id += 1
            ann = {
                "id": ann_id,
                "image_id": doc.image_id,
                "category_id": m.class_id,
                "iscrowd": 0,
            }
            if m.type == "polygon":
                seg = [round(v, 2) for p in m.points for v in p[:2]]
                ann["segmentation"] = [seg]
                ann["bbox"] = raster.bbox_of_points(m.points)
                ann["area"] = raster.polygon_area(m.points)
            else:
                rle = raster.rle_encode(raster.rasterize(m.model_dump(), doc.width, doc.height))
                ann["segmentation"] = rle
                ann["bbox"] = raster.bbox_of_rle(rle)
                ann["area"] = int(raster.rle_decode(rle).sum())
            annotations.append(ann)

    return {
        "info": {"description": "Image Annotator export"},
        "images": images,
        "annotations": annotations,
        "categories": [{"id": c.id, "name": c.name} for c in classes],
    }
