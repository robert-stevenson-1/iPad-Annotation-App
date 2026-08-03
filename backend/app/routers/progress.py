from fastapi import APIRouter, Depends

from ..deps import get_storage
from ..schemas import ProgressReport
from ..storage import Storage

router = APIRouter(prefix="/api/projects/{slug}/progress", tags=["progress"])


@router.get("", response_model=ProgressReport)
def progress(slug: str, storage: Storage = Depends(get_storage)):
    return storage.progress()
