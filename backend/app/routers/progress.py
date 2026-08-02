from fastapi import APIRouter, Depends, Request

from ..schemas import ProgressReport
from ..storage import Storage

router = APIRouter(prefix="/api/progress", tags=["progress"])


def get_storage(request: Request) -> Storage:
    return request.app.state.storage


@router.get("", response_model=ProgressReport)
def progress(storage: Storage = Depends(get_storage)):
    return storage.progress()
