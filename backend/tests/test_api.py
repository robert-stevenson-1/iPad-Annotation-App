import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.config import Config, load_config
from app.main import create_app


@pytest.fixture
def client(tmp_path):
    # Isolated data dir per test run — never touches the real data/.
    cfg = load_config()
    tiles = tmp_path / "tiles"
    annotations = tmp_path / "annotations"
    exports = tmp_path / "exports"
    for d in (tiles, annotations, exports, annotations / "previews"):
        d.mkdir(parents=True)
    rng = np.random.default_rng(0)
    Image.fromarray(rng.integers(0, 256, (512, 512, 3), dtype=np.uint8)).save(tiles / "tile_000001.png")
    cfg = Config(
        classes=cfg.classes,
        tiles_dir=tiles,
        annotations_dir=annotations,
        exports_dir=exports,
        extensions=cfg.extensions,
        annotator=cfg.annotator,
        split=cfg.split,
        yolo_variant=cfg.yolo_variant,
        classes_file=tmp_path / "classes.json",
    )
    with TestClient(create_app(cfg)) as c:
        yield c


def _cfg():
    from app.config import load_config
    return load_config()


def test_health_and_scan(client):
    assert client.get("/api/health").json()["ok"] is True
    assert client.post("/api/images/scan").json()["total"] >= 1


def test_image_list_and_file(client):
    imgs = client.get("/api/images").json()
    assert len(imgs) >= 1
    first = imgs[0]
    assert first["width"] > 0 and first["height"] > 0
    assert first["status"] == "pending"
    r = client.get(f"/api/images/{first['image_id']}/file")
    assert r.status_code == 200
    assert r.headers["cache-control"] == "public, max-age=31536000, immutable"


def test_annotation_lifecycle(client):
    image_id = client.get("/api/images").json()[0]["image_id"]
    assert client.get(f"/api/annotations/{image_id}").status_code == 404

    doc = {
        "image_id": image_id,
        "annotator": "robert",
        "status": "annotated",
        "boxes": [{"id": "b1", "class_id": 0, "x": 10, "y": 20, "w": 80, "h": 95}],
        "masks": [],
    }
    r = client.put(f"/api/annotations/{image_id}", json=doc)
    assert r.status_code == 200
    saved = r.json()
    assert saved["width"] > 0 and saved["updated"] is not None

    got = client.get(f"/api/annotations/{image_id}").json()
    assert got["boxes"][0]["class_id"] == 0

    assert client.get("/api/progress").json()["annotated"] >= 1

    assert client.delete(f"/api/annotations/{image_id}").json()["ok"] is True
    assert client.get(f"/api/annotations/{image_id}").status_code == 404
    assert client.get("/api/progress").json()["pending"] >= 1


def test_validation_rejected(client):
    image_id = client.get("/api/images").json()[0]["image_id"]
    bad = {
        "image_id": image_id,
        "boxes": [{"id": "b1", "class_id": 0, "x": 1, "y": 1, "w": -5, "h": 10}],
    }
    assert client.put(f"/api/annotations/{image_id}", json=bad).status_code == 422

    mismatch = {"image_id": "nope", "boxes": []}
    assert client.put(f"/api/annotations/{image_id}", json=mismatch).status_code == 422


def test_classes(client):
    classes = client.get("/api/classes").json()
    assert [x["name"] for x in classes] == [c.name for c in _cfg(client).classes]


def test_classes_put_and_override(client):
    cfg = _cfg(client)
    # rename + recolor + add a third class
    payload = [
        {"id": 0, "name": "cyst", "color": "#ff0000", "hotkey": "1"},
        {"id": 1, "name": "debris", "color": "#00ff00", "hotkey": "2"},
        {"id": 2, "name": "artifact", "color": "#0000ff", "hotkey": None},
    ]
    r = client.put("/api/classes", json=payload)
    assert r.status_code == 200
    saved = r.json()
    assert [c["name"] for c in saved] == ["cyst", "debris", "artifact"]
    assert saved[2]["hotkey"] == "3"  # auto-assigned next free digit

    # override file persisted
    assert cfg.classes_file.exists()
    # GET reflects the override
    assert [c["name"] for c in client.get("/api/classes").json()] == ["cyst", "debris", "artifact"]

    # validation: empty list
    assert client.put("/api/classes", json=[]).status_code == 422
    # validation: duplicate names
    assert client.put("/api/classes", json=[{"id": 0, "name": "x", "color": "#ff0000", "hotkey": "1"},
                                            {"id": 1, "name": "x", "color": "#00ff00", "hotkey": "2"}]).status_code == 422
    # validation: bad color
    assert client.put("/api/classes", json=[{"id": 0, "name": "x", "color": "red", "hotkey": "1"}]).status_code == 422


def test_classes_block_delete_in_use(client):
    image_id = client.get("/api/images").json()[0]["image_id"]
    cfg = _cfg(client)
    doc = {
        "image_id": image_id,
        "status": "annotated",
        "boxes": [{"id": "b1", "class_id": cfg.classes[0].id, "x": 10, "y": 20, "w": 80, "h": 95}],
        "masks": [],
    }
    assert client.put(f"/api/annotations/{image_id}", json=doc).status_code == 200

    # dropping class 0 while it has a box -> blocked with a clear message
    payload = [{"id": 1, "name": "debris", "color": "#34c759", "hotkey": "2"}]
    r = client.put("/api/classes", json=payload)
    assert r.status_code == 422
    assert "used by 1 annotations" in r.json()["detail"]

    # dropping an unused class -> ok
    payload = [{"id": 0, "name": "cyst", "color": "#ff3b30", "hotkey": "1"},
               {"id": 1, "name": "debris", "color": "#34c759", "hotkey": "2"},
               {"id": 2, "name": "unused", "color": "#0000ff", "hotkey": None}]
    client.put("/api/classes", json=payload)
    assert client.put("/api/classes", json=payload[:2]).status_code == 200


def _cfg(client):
    return client.app.state.cfg


def test_export_coco_and_yolo(client):
    image_id = client.get("/api/images").json()[0]["image_id"]
    cfg = _cfg(client)
    doc = {
        "image_id": image_id,
        "status": "annotated",
        "boxes": [{"id": "b1", "class_id": cfg.classes[0].id, "x": 10, "y": 20, "w": 80, "h": 95}],
        "masks": [
            {"id": "m1", "class_id": cfg.classes[1].id, "type": "polygon", "points": [[100, 100], [150, 100], [150, 150], [100, 150]]},
            {"id": "m2", "class_id": cfg.classes[-1].id, "type": "brush", "points": [[200, 200, 0.5], [220, 220, 0.8], [240, 200, 0.6]]},
        ],
    }
    assert client.put(f"/api/annotations/{image_id}", json=doc).status_code == 200

    r = client.post("/api/export")
    assert r.status_code == 200
    summary = r.json()
    assert summary["images"] == 1
    assert summary["coco_annotations"] == 3
    assert summary["yolo_files"] == 1

    # COCO structure
    import json
    from pathlib import Path
    coco = json.loads((cfg.exports_dir / "coco" / "annotations.json").read_text())
    assert len(coco["images"]) == 1 and len(coco["annotations"]) == 3
    assert len(coco["categories"]) == len(cfg.classes)
    segs = [a["segmentation"] for a in coco["annotations"]]
    assert [] in segs                       # box has bbox only
    assert any(isinstance(s, dict) and "counts" in s for s in segs)       # brush -> RLE
    assert any(isinstance(s, list) and s and isinstance(s[0], list) for s in segs)  # polygon -> points

    # YOLO label file: one line per annotation, normalized coords in [0,1]
    lbl = (cfg.exports_dir / "yolo" / "labels" / f"{image_id}.txt").read_text().strip().splitlines()
    assert len(lbl) == 3
    for line in lbl:
        nums = [float(x) for x in line.split()]
        assert len(nums) >= 5
        assert all(0 <= v <= 1 for v in nums[1:])
    assert (cfg.exports_dir / "yolo" / "classes.txt").read_text().splitlines() == [c.name for c in cfg.classes]
