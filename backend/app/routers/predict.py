from __future__ import annotations

import json
import urllib.error
import urllib.request
import uuid
from urllib.parse import urljoin

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse

from ..deps import get_project, get_storage
from ..projects import Project
from ..storage import Storage

router = APIRouter(prefix="/api/projects/{slug}/predict", tags=["predict"])

PREDICT_TIMEOUT = 60  # first model load on the YOLO side can be slow


@router.post("/{image_id}")
def predict(
    slug: str,
    image_id: str,
    project: Project = Depends(get_project),
    storage: Storage = Depends(get_storage),
):
    if not project.yolo_url:
        raise HTTPException(
            409, "no YOLO server configured for this project — set the URL in the Predict dialog"
        )
    url = project.yolo_url
    if not url.startswith(("http://", "https://")):
        url = f"http://{url}"
    rec = storage.get_image(image_id)
    if rec is None:
        raise HTTPException(404, "image not found")
    path = storage.file_path(image_id)
    if path is None or not path.exists():
        raise HTTPException(404, "image file unavailable")

    try:
        result = _forward(url, path.read_bytes(), path.name)
    except (urllib.error.URLError, TimeoutError) as e:
        raise HTTPException(502, f"YOLO server unreachable: {e}")
    if not isinstance(result, dict):
        raise HTTPException(502, "malformed response from YOLO server")

    classes = storage.get_classes()
    by_name = {c.name.lower(): c.id for c in classes}
    unmapped: list[str] = []

    boxes = []
    for b in result.get("boxes", []):
        cid = by_name.get(str(b.get("class_name", "")).lower())
        if cid is None:
            if b.get("class_name") not in unmapped:
                unmapped.append(b["class_name"])
            continue
        boxes.append(
            {
                "class_id": cid,
                "conf": b.get("conf", 0),
                "x": round(b["x"], 1),
                "y": round(b["y"], 1),
                "w": round(b["w"], 1),
                "h": round(b["h"], 1),
            }
        )

    masks = []
    for m in result.get("masks", []):
        cid = by_name.get(str(m.get("class_name", "")).lower())
        if cid is None:
            if m.get("class_name") not in unmapped:
                unmapped.append(m["class_name"])
            continue
        masks.append(
            {
                "class_id": cid,
                "conf": m.get("conf", 0),
                "points": [[round(x, 1), round(y, 1)] for x, y in m["points"]],
            }
        )

    return {"boxes": boxes, "masks": masks, "unmapped": unmapped}


def _forward(url: str, data: bytes, filename: str) -> dict:
    boundary = uuid.uuid4().hex
    body = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'
        "Content-Type: application/octet-stream\r\n\r\n"
    ).encode() + data + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(
        urljoin(url.rstrip("/") + "/", "predict"),
        data=body,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=PREDICT_TIMEOUT) as resp:
        return json.loads(resp.read().decode())
