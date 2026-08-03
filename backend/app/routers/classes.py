from fastapi import APIRouter, Depends, HTTPException, Request

from ..config import ClassDef
from ..schemas import ClassDefOut
from ..storage import Storage

router = APIRouter(prefix="/api/classes", tags=["classes"])

HEX_COLOR = set("0123456789abcdefABCDEF#")
NEW_COLORS = ["#5856d6", "#ff9500", "#ff2d55", "#af52de", "#5ac8fa", "#8e8e93", "#ffcc00", "#30b0c7"]


def get_storage(request: Request) -> Storage:
    return request.app.state.storage


def _validate(classes: list[ClassDef]) -> None:
    if not classes:
        raise HTTPException(422, "at least one class is required")
    names = [c.name for c in classes]
    if any(not n or not n.strip() for n in names):
        raise HTTPException(422, "class names cannot be empty")
    if len(names) != len(set(names)):
        raise HTTPException(422, "class names must be unique")
    ids = [c.id for c in classes]
    if any(i is None or i < 0 for i in ids):
        raise HTTPException(422, "class ids must be non-negative integers")
    if len(ids) != len(set(ids)):
        raise HTTPException(422, "class ids must be unique")
    for c in classes:
        if not (len(c.color) == 7 and c.color.startswith("#") and all(ch in HEX_COLOR for ch in c.color)):
            raise HTTPException(422, f"invalid color '{c.color}' for class '{c.name}'")


def _usage(storage: Storage) -> dict[int, int]:
    """class_id -> number of annotations across all images."""
    counts: dict[int, int] = {}
    for d in storage.all_documents():
        for b in d.boxes:
            counts[b.class_id] = counts.get(b.class_id, 0) + 1
        for m in d.masks:
            counts[m.class_id] = counts.get(m.class_id, 0) + 1
    return counts


@router.get("", response_model=list[ClassDefOut])
def list_classes(storage: Storage = Depends(get_storage)):
    return storage.get_classes()


@router.put("", response_model=list[ClassDefOut])
def put_classes(classes: list[ClassDefOut], storage: Storage = Depends(get_storage)):
    new = [ClassDef(id=c.id, name=c.name, color=c.color, hotkey=c.hotkey) for c in classes]
    _validate(new)

    old_ids = {c.id for c in storage.get_classes()}
    removed = old_ids - {c.id for c in new}
    if removed:
        usage = _usage(storage)
        for cid in sorted(removed):
            if usage.get(cid, 0) > 0:
                name = next((c.name for c in storage.get_classes() if c.id == cid), str(cid))
                raise HTTPException(422, f"class '{name}' is used by {usage[cid]} annotations — delete or re-class them first")

    # Keep existing hotkeys; assign the next free digit to new classes.
    used_hotkeys = {c.hotkey for c in new if c.hotkey}
    for c in new:
        if c.hotkey is None:
            for digit in "123456789":
                if digit not in used_hotkeys:
                    c.hotkey = digit
                    used_hotkeys.add(digit)
                    break
    return storage.save_classes(new)
