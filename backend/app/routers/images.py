from fastapi import APIRouter, Depends, Query
from fastapi.responses import FileResponse, JSONResponse

from ..deps import get_storage
from ..schemas import ImageDeleteRequest, ImageRecord
from ..storage import Storage

router = APIRouter(prefix="/api/projects/{slug}/images", tags=["images"])


@router.get("", response_model=list[ImageRecord])
def list_images(
    slug: str,
    status: str | None = Query(default=None, pattern="^(pending|annotated|skipped)$"),
    sort_by: str = Query(default="name", pattern="^(name|modified)$"),
    sort_order: str = Query(default="asc", pattern="^(asc|desc)$"),
    offset: int = 0,
    limit: int | None = Query(default=None, ge=1, le=500),
    storage: Storage = Depends(get_storage),
):
    return storage.list_images(status, offset, limit or storage.total_images(), sort_by, sort_order)


@router.post("/scan")
def rescan(slug: str, storage: Storage = Depends(get_storage)):
    total = storage.scan()
    return {"total": total}


@router.post("/delete")
def delete_images(slug: str, body: ImageDeleteRequest, storage: Storage = Depends(get_storage)):
    return {"deleted": storage.delete_images(body.image_ids)}


@router.get("/{image_id}/file")
def image_file(slug: str, image_id: str, storage: Storage = Depends(get_storage)):
    rec = storage.get_image(image_id)
    if rec is None:
        return JSONResponse({"detail": "image not found"}, status_code=404)
    path = storage.file_path(image_id)
    if not storage.is_browser_decodable(image_id):
        path = storage.preview_path(image_id)
    if path is None or not path.exists():
        return JSONResponse({"detail": "file unavailable"}, status_code=404)
    return FileResponse(
        path,
        media_type="image/png" if path.suffix.lower() == ".png" else "application/octet-stream",
        # Revalidation (no immutable): same-name re-uploads must not serve
        # stale bytes from a long-lived cache.
        headers={
            "Cache-Control": "public, max-age=0, must-revalidate",
            "ETag": f'"{path.stat().st_mtime_ns}"',
        },
    )
