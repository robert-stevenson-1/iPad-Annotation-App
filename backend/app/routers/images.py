from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import FileResponse, JSONResponse

from ..schemas import ImageRecord
from ..storage import Storage

router = APIRouter(prefix="/api/images", tags=["images"])


def get_storage(request: Request) -> Storage:
    return request.app.state.storage


@router.get("", response_model=list[ImageRecord])
def list_images(
    status: str | None = Query(default=None, pattern="^(pending|annotated|skipped)$"),
    offset: int = 0,
    limit: int | None = Query(default=None, ge=1, le=500),
    storage: Storage = Depends(get_storage),
):
    return storage.list_images(status, offset, limit or storage.total_images())


@router.post("/scan")
def rescan(storage: Storage = Depends(get_storage)):
    total = storage.scan()
    return {"total": total}


@router.get("/{image_id}/file")
def image_file(image_id: str, storage: Storage = Depends(get_storage)):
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
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )
