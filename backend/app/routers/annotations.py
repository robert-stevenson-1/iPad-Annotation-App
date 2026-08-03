from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from ..deps import get_storage
from ..schemas import AnnotationDocument
from ..storage import Storage

router = APIRouter(prefix="/api/projects/{slug}/annotations", tags=["annotations"])


@router.get("/{image_id}", response_model=AnnotationDocument)
def get_annotation(slug: str, image_id: str, storage: Storage = Depends(get_storage)):
    doc = storage.get_document(image_id)
    if doc is None:
        return JSONResponse({"detail": "no annotations yet"}, status_code=404)
    return doc


@router.put("/{image_id}", response_model=AnnotationDocument)
def put_annotation(
    slug: str, image_id: str, doc: AnnotationDocument, storage: Storage = Depends(get_storage)
):
    if storage.get_image(image_id) is None:
        return JSONResponse({"detail": "image not found"}, status_code=404)
    if doc.image_id != image_id:
        return JSONResponse({"detail": "image_id mismatch"}, status_code=422)
    return storage.save_document(doc)


@router.delete("/{image_id}")
def delete_annotation(slug: str, image_id: str, storage: Storage = Depends(get_storage)):
    if storage.get_image(image_id) is None:
        return JSONResponse({"detail": "image not found"}, status_code=404)
    storage.delete_document(image_id)
    return {"ok": True}
