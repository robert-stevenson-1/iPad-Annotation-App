from fastapi import APIRouter, Depends, Request

from ..schemas import ClassDefOut
from ..storage import Storage

router = APIRouter(prefix="/api/classes", tags=["classes"])


def get_storage(request: Request) -> Storage:
    return request.app.state.storage


@router.get("", response_model=list[ClassDefOut])
def list_classes(storage: Storage = Depends(get_storage)):
    return storage.cfg.classes
