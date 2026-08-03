from fastapi import HTTPException, Request

from .projects import Project, ProjectRegistry
from .storage import Storage


def get_registry(request: Request) -> ProjectRegistry:
    return request.app.state.registry


def get_project(request: Request, slug: str) -> Project:
    project = get_registry(request).get_by_slug(slug)
    if project is None:
        raise HTTPException(404, "project not found")
    return project


def get_storage(request: Request, slug: str) -> Storage:
    return get_registry(request).storage(get_project(request, slug))
