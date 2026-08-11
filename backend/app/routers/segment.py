from __future__ import annotations

import json
import urllib.error
import urllib.request
import uuid
from urllib.parse import urljoin

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from ..deps import get_project, get_storage
from ..projects import Project
from ..storage import Storage

router = APIRouter(prefix="/api/projects/{slug}/segment", tags=["segment"])

SEGMENT_TIMEOUT = 180  # first SAM2 model load on the server side can be slow


class SegmentRequest(BaseModel):
    class_id: int
    box: list[float] | None = None
    points: list[list[float]] | None = None
    point_labels: list[int] | None = None
    model: str | None = None  # SAM2 model key on the connected server


class ModelLoadRequest(BaseModel):
    model: str


@router.post("/{image_id}")
def segment(
    slug: str,
    image_id: str,
    body: SegmentRequest,
    project: Project = Depends(get_project),
    storage: Storage = Depends(get_storage),
):
    if not project.sam_url:
        raise HTTPException(
            409, "no SAM server configured for this project — set the URL in the Predict dialog"
        )
    if body.box is None and body.points is None:
        raise HTTPException(422, "provide a box and/or points prompt")
    if not any(c.id == body.class_id for c in storage.get_classes()):
        raise HTTPException(422, f"unknown class_id {body.class_id}")
    rec = storage.get_image(image_id)
    if rec is None:
        raise HTTPException(404, "image not found")
    path = storage.file_path(image_id)
    if path is None or not path.exists():
        raise HTTPException(404, "image file unavailable")
    _validate_prompts(body, rec.width, rec.height)

    url = _sam_server_url(project)
    # per-project model: client-provided wins, otherwise the saved project model
    if body.model is None:
        body.model = project.sam_model
    try:
        result = _forward(url, path.read_bytes(), path.name, body)
    except (urllib.error.URLError, TimeoutError) as e:
        _raise_upstream(e)
    if not isinstance(result, dict):
        raise HTTPException(502, "malformed response from SAM server")

    masks = []
    for m in result.get("masks", []):
        pts = m.get("points")
        if not isinstance(pts, list) or len(pts) < 3:
            continue
        masks.append(
            {
                "class_id": body.class_id,
                "conf": round(float(m.get("score", 0)), 3),
                "points": [[round(x, 1), round(y, 1)] for x, y in pts],
            }
        )
    return {"masks": masks, "unmapped": []}


@router.get("/models")
def list_models(project: Project = Depends(get_project)):
    url = _sam_server_url(project)
    try:
        return _get_json(url, "models")
    except (urllib.error.URLError, TimeoutError) as e:
        _raise_upstream(e)


@router.post("/models/load")
def load_model(body: ModelLoadRequest, project: Project = Depends(get_project)):
    url = _sam_server_url(project)
    try:
        return _post_json(url, "models/load", {"model": body.model})
    except (urllib.error.URLError, TimeoutError) as e:
        _raise_upstream(e)


def _sam_server_url(project: Project) -> str:
    if not project.sam_url:
        raise HTTPException(
            409, "no SAM server configured for this project — set the URL in the Predict dialog"
        )
    url = project.sam_url
    if not url.startswith(("http://", "https://")):
        url = f"http://{url}"
    return url


def _raise_upstream(e: Exception) -> None:
    if isinstance(e, urllib.error.HTTPError):
        try:
            detail = json.loads(e.read().decode()).get("detail", str(e))
        except Exception:
            detail = str(e)
        raise HTTPException(e.code, f"SAM server: {detail}") from e
    raise HTTPException(502, f"SAM server unreachable: {e}") from e


def _get_json(url: str, path: str) -> dict:
    req = urllib.request.Request(urljoin(url.rstrip("/") + "/", path), method="GET")
    with urllib.request.urlopen(req, timeout=SEGMENT_TIMEOUT) as resp:
        return json.loads(resp.read().decode())


def _post_json(url: str, path: str, payload: dict) -> dict:
    req = urllib.request.Request(
        urljoin(url.rstrip("/") + "/", path),
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=SEGMENT_TIMEOUT) as resp:
        return json.loads(resp.read().decode())


def _validate_prompts(body: SegmentRequest, W: int, H: int):
    def in_bounds(v: float, size: int) -> bool:
        return -1 <= v <= size + 1  # tiny slack for rounding

    if body.box is not None:
        x1, y1, x2, y2 = body.box
        if not (in_bounds(x1, W) and in_bounds(x2, W) and in_bounds(y1, H) and in_bounds(y2, H)):
            raise HTTPException(422, "box outside image bounds")
        if x2 <= x1 or y2 <= y1:
            raise HTTPException(422, "box must have positive width/height")
    if body.points is not None:
        if not body.points:
            raise HTTPException(422, "points must not be empty")
        for p in body.points:
            if len(p) != 2 or not in_bounds(p[0], W) or not in_bounds(p[1], H):
                raise HTTPException(422, "point outside image bounds")
        if body.point_labels is not None:
            if len(body.point_labels) != len(body.points):
                raise HTTPException(422, "point_labels must match points length")
            if not all(l in (0, 1) for l in body.point_labels):
                raise HTTPException(422, "point_labels entries must be 0 or 1")


def _forward(url: str, data: bytes, filename: str, body: SegmentRequest) -> dict:
    boundary = uuid.uuid4().hex
    parts = [
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
        "Content-Type: application/octet-stream\r\n\r\n".encode()
        + data
    ]
    for name, value in (("box", body.box), ("points", body.points), ("point_labels", body.point_labels)):
        if value is not None:
            parts.append(
                f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n'
                "Content-Type: application/json\r\n\r\n".encode()
                + json.dumps(value).encode()
            )
    if body.model:
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n'.encode()
            + body.model.encode()
        )
    body_bytes = b"\r\n".join(parts) + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(
        urljoin(url.rstrip("/") + "/", "segment"),
        data=body_bytes,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=SEGMENT_TIMEOUT) as resp:
        return json.loads(resp.read().decode())
