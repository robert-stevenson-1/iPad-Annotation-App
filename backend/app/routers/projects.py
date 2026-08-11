from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from ..deps import get_registry, get_storage
from ..schemas import ProjectCreate, ProjectOut, ProjectUpdate
from ..projects import ProjectRegistry
from ..storage import Storage, UploadTooLarge

router = APIRouter(prefix="/api/projects", tags=["projects"])


@router.get("", response_model=list[ProjectOut])
def list_projects(
    include_archived: bool = False,
    registry: ProjectRegistry = Depends(get_registry),
):
    return registry.list_projects(include_archived)


@router.post("", response_model=ProjectOut, status_code=201)
def create_project(body: ProjectCreate, registry: ProjectRegistry = Depends(get_registry)):
    p = registry.create_project(body.name, body.slug)
    return registry.get_out(p.slug)


@router.get("/{slug}", response_model=ProjectOut)
def get_project(slug: str, registry: ProjectRegistry = Depends(get_registry)):
    out = registry.get_out(slug)
    if out is None:
        raise HTTPException(404, "project not found")
    return out


@router.patch("/{slug}", response_model=ProjectOut)
def update_project(
    slug: str, body: ProjectUpdate, registry: ProjectRegistry = Depends(get_registry)
):
    out = registry.update_project(
        slug,
        name=body.name,
        archived=body.archived,
        yolo_url=body.yolo_url,
        sam_url=body.sam_url,
        sam_model=body.sam_model,
    )
    if out is None:
        raise HTTPException(404, "project not found")
    return out


@router.delete("/{slug}")
def delete_project(slug: str, registry: ProjectRegistry = Depends(get_registry)):
    project = registry.get_by_slug(slug)
    if project is None:
        raise HTTPException(404, "project not found")
    if not project.archived:
        raise HTTPException(409, "project must be archived before deletion")
    registry.delete_project(slug)
    return {"ok": True}


@router.post("/{slug}/upload")
async def upload_images(
    slug: str,
    files: list[UploadFile] = File(...),
    storage: Storage = Depends(get_storage),
):
    try:
        saved = storage.ingest_uploads(files)
    except UploadTooLarge as e:
        raise HTTPException(413, str(e))
    return {"uploaded": len(saved)}
