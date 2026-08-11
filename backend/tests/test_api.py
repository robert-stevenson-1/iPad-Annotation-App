import io

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.config import Config, load_config
from app.main import create_app

P = "/api/projects/default"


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


def _cfg(client):
    return client.app.state.cfg


def _default_root(client) -> str:
    return str(_cfg(client).data_dir / "projects" / "default")


def _create(client, name, slug=None):
    body = {"name": name}
    if slug:
        body["slug"] = slug
    return client.post("/api/projects", json=body).json()["slug"]


def _png_bytes() -> bytes:
    buf = io.BytesIO()
    rng = np.random.default_rng(1)
    Image.fromarray(rng.integers(0, 256, (64, 64, 3), dtype=np.uint8)).save(buf, format="PNG")
    return buf.getvalue()


def test_health_and_scan(client):
    assert client.get("/api/health").json()["ok"] is True
    assert client.post(f"{P}/images/scan").json()["total"] >= 1


def test_default_project_migrated(client):
    # Legacy data/tiles (with the fixture tile) becomes the "default" project.
    projects = client.get("/api/projects").json()
    slugs = [p["slug"] for p in projects]
    assert "default" in slugs
    assert len(client.get(f"{P}/images").json()) >= 1


def test_image_list_and_file(client):
    imgs = client.get(f"{P}/images").json()
    assert len(imgs) >= 1
    first = imgs[0]
    assert first["width"] > 0 and first["height"] > 0
    assert first["status"] == "pending"
    r = client.get(f"{P}/images/{first['image_id']}/file")
    assert r.status_code == 200
    assert r.headers["cache-control"] == "public, max-age=0, must-revalidate"
    assert r.headers["etag"]


def test_annotation_lifecycle(client):
    image_id = client.get(f"{P}/images").json()[0]["image_id"]
    assert client.get(f"{P}/annotations/{image_id}").status_code == 404

    doc = {
        "image_id": image_id,
        "annotator": "robert",
        "status": "annotated",
        "boxes": [{"id": "b1", "class_id": 0, "x": 10, "y": 20, "w": 80, "h": 95}],
        "masks": [],
    }
    r = client.put(f"{P}/annotations/{image_id}", json=doc)
    assert r.status_code == 200
    saved = r.json()
    assert saved["width"] > 0 and saved["updated"] is not None

    got = client.get(f"{P}/annotations/{image_id}").json()
    assert got["boxes"][0]["class_id"] == 0

    assert client.get(f"{P}/progress").json()["annotated"] >= 1

    assert client.delete(f"{P}/annotations/{image_id}").json()["ok"] is True
    assert client.get(f"{P}/annotations/{image_id}").status_code == 404
    assert client.get(f"{P}/progress").json()["pending"] >= 1


def test_validation_rejected(client):
    image_id = client.get(f"{P}/images").json()[0]["image_id"]
    bad = {
        "image_id": image_id,
        "boxes": [{"id": "b1", "class_id": 0, "x": 1, "y": 1, "w": -5, "h": 10}],
    }
    assert client.put(f"{P}/annotations/{image_id}", json=bad).status_code == 422

    mismatch = {"image_id": "nope", "boxes": []}
    assert client.put(f"{P}/annotations/{image_id}", json=mismatch).status_code == 422


def test_classes(client):
    classes = client.get(f"{P}/classes").json()
    assert [x["name"] for x in classes] == [c.name for c in _cfg(client).classes]


def test_classes_put_and_override(client):
    # rename + recolor + add a third class
    payload = [
        {"id": 0, "name": "cyst", "color": "#ff0000", "hotkey": "1"},
        {"id": 1, "name": "debris", "color": "#00ff00", "hotkey": "2"},
        {"id": 2, "name": "artifact", "color": "#0000ff", "hotkey": None},
    ]
    r = client.put(f"{P}/classes", json=payload)
    assert r.status_code == 200
    saved = r.json()
    assert [c["name"] for c in saved] == ["cyst", "debris", "artifact"]
    assert saved[2]["hotkey"] == "3"  # auto-assigned next free digit

    # override file persisted inside the project dir
    assert (_cfg(client).data_dir / "projects" / "default" / "classes.json").exists()
    # GET reflects the override
    assert [c["name"] for c in client.get(f"{P}/classes").json()] == ["cyst", "debris", "artifact"]

    # validation: empty list
    assert client.put(f"{P}/classes", json=[]).status_code == 422
    # validation: duplicate names
    assert client.put(f"{P}/classes", json=[{"id": 0, "name": "x", "color": "#ff0000", "hotkey": "1"},
                                            {"id": 1, "name": "x", "color": "#00ff00", "hotkey": "2"}]).status_code == 422
    # validation: bad color
    assert client.put(f"{P}/classes", json=[{"id": 0, "name": "x", "color": "red", "hotkey": "1"}]).status_code == 422


def test_classes_block_delete_in_use(client):
    image_id = client.get(f"{P}/images").json()[0]["image_id"]
    cfg = _cfg(client)
    doc = {
        "image_id": image_id,
        "status": "annotated",
        "boxes": [{"id": "b1", "class_id": cfg.classes[0].id, "x": 10, "y": 20, "w": 80, "h": 95}],
        "masks": [],
    }
    assert client.put(f"{P}/annotations/{image_id}", json=doc).status_code == 200

    # dropping class 0 while it has a box -> blocked with a clear message
    payload = [{"id": 1, "name": "debris", "color": "#34c759", "hotkey": "2"}]
    r = client.put(f"{P}/classes", json=payload)
    assert r.status_code == 422
    assert "used by 1 annotations" in r.json()["detail"]

    # dropping an unused class -> ok
    payload = [{"id": 0, "name": "cyst", "color": "#ff3b30", "hotkey": "1"},
               {"id": 1, "name": "debris", "color": "#34c759", "hotkey": "2"},
               {"id": 2, "name": "unused", "color": "#0000ff", "hotkey": None}]
    client.put(f"{P}/classes", json=payload)
    assert client.put(f"{P}/classes", json=payload[:2]).status_code == 200


def test_export_coco_and_yolo(client):
    image_id = client.get(f"{P}/images").json()[0]["image_id"]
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
    assert client.put(f"{P}/annotations/{image_id}", json=doc).status_code == 200

    r = client.post(f"{P}/export")
    assert r.status_code == 200
    summary = r.json()
    assert summary["images"] == 1
    assert summary["coco_annotations"] == 3
    assert summary["yolo_files"] == 1

    root = _default_root(client)
    # COCO structure
    import json
    from pathlib import Path

    coco = json.loads((Path(root) / "exports" / "coco" / "annotations.json").read_text())
    assert len(coco["images"]) == 1 and len(coco["annotations"]) == 3
    assert len(coco["categories"]) == len(cfg.classes)
    segs = [a["segmentation"] for a in coco["annotations"]]
    assert [] in segs                       # box has bbox only
    assert any(isinstance(s, dict) and "counts" in s for s in segs)       # brush -> RLE
    assert any(isinstance(s, list) and s and isinstance(s[0], list) for s in segs)  # polygon -> points

    # YOLO label file: one line per annotation, normalized coords in [0,1]
    lbl = (Path(root) / "exports" / "yolo" / "labels" / f"{image_id}.txt").read_text().strip().splitlines()
    assert len(lbl) == 3
    for line in lbl:
        nums = [float(x) for x in line.split()]
        assert len(nums) >= 5
        assert all(0 <= v <= 1 for v in nums[1:])
    assert (Path(root) / "exports" / "yolo" / "classes.txt").read_text().splitlines() == [c.name for c in cfg.classes]


def test_download_dataset_zip(client):
    import json
    import zipfile
    from pathlib import Path

    image_id = client.get(f"{P}/images").json()[0]["image_id"]
    cfg = _cfg(client)
    doc = {
        "image_id": image_id,
        "status": "annotated",
        "boxes": [{"id": "b1", "class_id": cfg.classes[0].id, "x": 10, "y": 20, "w": 80, "h": 95}],
    }
    assert client.put(f"{P}/annotations/{image_id}", json=doc).status_code == 200

    r = client.get(f"{P}/export/download")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/zip"

    z = zipfile.ZipFile(io.BytesIO(r.content))
    names = set(z.namelist())
    assert "coco/annotations.json" in names
    assert "coco/images/tile_000001.png" in names      # original tile, not converted
    assert "yolo/images/tile_000001.png" in names
    assert "yolo/labels/tile_000001.txt" in names
    assert "yolo/classes.txt" in names
    assert "yolo/data.yaml" in names

    coco = json.loads(z.read("coco/annotations.json"))
    assert coco["images"][0]["file_name"] == "tile_000001.png"

    # the zip also persists on disk next to the exports
    assert (Path(_default_root(client)) / "exports" / "default-dataset.zip").exists()

    # stale files from previous exports (e.g. old PNG-converted copies) must be
    # cleared on regeneration, not bundled into the next zip
    stale = Path(_default_root(client)) / "exports" / "coco" / "images" / "stale.png"
    stale.write_bytes(b"old artifact")
    r = client.get(f"{P}/export/download")
    assert r.status_code == 200
    assert "coco/images/stale.png" not in set(zipfile.ZipFile(io.BytesIO(r.content)).namelist())
    assert not stale.exists()


# ---- multi-project ----

def test_project_crud(client):
    slug = _create(client, "My Project")
    assert slug == "my-project"

    projects = client.get("/api/projects").json()
    slugs = [p["slug"] for p in projects]
    assert "default" in slugs and slug in slugs

    detail = client.get(f"/api/projects/{slug}").json()
    assert detail["name"] == "My Project" and detail["image_count"] == 0

    renamed = client.patch(f"/api/projects/{slug}", json={"name": "Renamed"}).json()
    assert renamed["name"] == "Renamed"

    # delete blocked until archived
    assert client.delete(f"/api/projects/{slug}").status_code == 409
    client.patch(f"/api/projects/{slug}", json={"archived": True})
    assert client.delete(f"/api/projects/{slug}").json()["ok"] is True
    assert slug not in [p["slug"] for p in client.get("/api/projects").json()]


def test_project_missing_404(client):
    assert client.get("/api/projects/nope").status_code == 404
    assert client.get("/api/projects/nope/images").status_code == 404
    assert client.get("/api/projects/nope/images/x/file").status_code == 404


def test_project_class_isolation(client):
    a = _create(client, "Project A")
    b = _create(client, "Project B")
    payload = [{"id": 0, "name": "custom", "color": "#ff0000", "hotkey": "1"}]
    assert client.put(f"/api/projects/{a}/classes", json=payload).status_code == 200
    assert [c["name"] for c in client.get(f"/api/projects/{a}/classes").json()] == ["custom"]
    assert [c["name"] for c in client.get(f"/api/projects/{b}/classes").json()] != ["custom"]


def test_project_upload(client):
    slug = _create(client, "Upload Test")
    r = client.post(f"/api/projects/{slug}/upload", files={"files": ("tile.png", _png_bytes(), "image/png")})
    assert r.status_code == 200
    assert r.json()["uploaded"] == 1
    imgs = client.get(f"/api/projects/{slug}/images").json()
    assert len(imgs) == 1
    assert imgs[0]["width"] == 64
    # annotations/progress/classes all work on the fresh project
    assert client.get(f"/api/projects/{slug}/progress").json()["total"] == 1


def test_upload_size_limit(client, monkeypatch):
    from app import storage as storage_mod

    slug = _create(client, "Big Upload")
    monkeypatch.setattr(storage_mod, "MAX_UPLOAD_BYTES", 10)  # tiny cap for the test
    r = client.post(f"/api/projects/{slug}/upload", files={"files": ("big.png", _png_bytes(), "image/png")})
    assert r.status_code == 413
    assert "upload limit" in r.json()["detail"]
    # nothing was persisted, no partial file left behind
    assert client.get(f"/api/projects/{slug}/images").json() == []
    assert not list(client.app.state.registry.data_dir.glob(f"projects/{slug}/tiles/*"))


def test_delete_images(client):
    from pathlib import Path

    slug = _create(client, "Delete Test")
    for name in ("a.png", "b.png"):
        r = client.post(f"/api/projects/{slug}/upload", files={"files": (name, _png_bytes(), "image/png")})
        assert r.status_code == 200 and r.json()["uploaded"] == 1
    imgs = client.get(f"/api/projects/{slug}/images").json()
    assert len(imgs) == 2
    a = next(i for i in imgs if i["filename"] == "a.png")
    b = next(i for i in imgs if i["filename"] == "b.png")

    # annotate b so we can verify its doc survives the delete of a
    doc = {"image_id": b["image_id"], "status": "annotated",
           "boxes": [{"id": "bx", "class_id": 0, "x": 1, "y": 1, "w": 5, "h": 5}]}
    assert client.put(f"/api/projects/{slug}/annotations/{b['image_id']}", json=doc).status_code == 200

    # unknown ids are skipped; a is removed, b stays
    r = client.post(f"/api/projects/{slug}/images/delete", json={"image_ids": [a["image_id"], "nope"]})
    assert r.status_code == 200 and r.json() == {"deleted": 1}
    assert [i["image_id"] for i in client.get(f"/api/projects/{slug}/images").json()] == [b["image_id"]]

    root = Path(_cfg(client).data_dir) / "projects" / slug
    assert not (root / "tiles" / "a.png").exists()
    assert (root / "tiles" / "b.png").exists()
    assert not (root / "annotations" / f"{a['image_id']}.json").exists()
    assert (root / "annotations" / f"{b['image_id']}.json").exists()

    # empty list is rejected; unknown project 404s
    assert client.post(f"/api/projects/{slug}/images/delete", json={"image_ids": []}).status_code == 422
    assert client.post("/api/projects/nope/images/delete", json={"image_ids": ["x"]}).status_code == 404


def test_folder_edits_picked_up_without_scan(client):
    """Files added/removed directly in the tiles dir (not via the UI) must
    appear/disappear on the next read — no Scan button, no restart."""
    from pathlib import Path

    slug = _create(client, "Folder Edit Test")
    r = client.post(f"/api/projects/{slug}/upload", files={"files": ("old.png", _png_bytes(), "image/png")})
    assert r.status_code == 200 and r.json()["uploaded"] == 1
    assert len(client.get(f"/api/projects/{slug}/images").json()) == 1

    tiles = Path(_cfg(client).data_dir) / "projects" / slug / "tiles"
    (tiles / "old.png").unlink()  # "deleted via the folder"
    Image.fromarray(np.zeros((32, 48, 3), dtype=np.uint8)).save(tiles / "new.png")  # "added via the folder"
    Image.fromarray(np.zeros((20, 20, 3), dtype=np.uint8)).save(tiles / "old.png")  # same-name re-upload

    imgs = client.get(f"/api/projects/{slug}/images").json()
    assert [i["filename"] for i in imgs] == ["new.png", "old.png"]
    by_name = {i["filename"]: i for i in imgs}
    assert (by_name["new.png"]["width"], by_name["new.png"]["height"]) == (48, 32)
    assert (by_name["old.png"]["width"], by_name["old.png"]["height"]) == (20, 20)

    # the same-name re-upload serves the NEW bytes (48x32, not the old 64x64)
    r = client.get(f"/api/projects/{slug}/images/{by_name['old.png']['image_id']}/file")
    assert r.status_code == 200
    with Image.open(io.BytesIO(r.content)) as im:
        assert im.size == (20, 20)


# ---- image sorting ----

def test_images_sort_by_modified(client):
    """sort_by=modified orders by file mtime; name stays the default; desc reverses."""
    import os
    from pathlib import Path

    slug = _create(client, "Sort Test")
    for name in ("a.png", "b.png", "c.png"):
        r = client.post(f"/api/projects/{slug}/upload", files={"files": (name, _png_bytes(), "image/png")})
        assert r.status_code == 200 and r.json()["uploaded"] == 1

    tiles = Path(_cfg(client).data_dir) / "projects" / slug / "tiles"
    mtimes = {
        "a.png": 1_000_000,
        "b.png": 3_000_000,
        "c.png": 2_000_000,
    }
    for name, ts in mtimes.items():
        os.utime(tiles / name, (ts, ts))
    assert client.post(f"/api/projects/{slug}/images/scan").status_code == 200

    names = lambda q: [i["filename"] for i in client.get(f"/api/projects/{slug}/images{q}").json()]

    assert names("") == ["a.png", "b.png", "c.png"]                      # default: name asc
    assert names("?sort_by=modified") == ["a.png", "c.png", "b.png"]     # mtime asc
    assert names("?sort_by=modified&sort_order=desc") == ["b.png", "c.png", "a.png"]
    assert names("?sort_order=desc") == ["c.png", "b.png", "a.png"]      # name desc


# ---- YOLO prediction ----

def test_yolo_url_roundtrip(client):
    slug = _create(client, "Yolo Test")
    p = client.patch(f"/api/projects/{slug}", json={"yolo_url": "http://10.0.0.5:8001"}).json()
    assert p["yolo_url"] == "http://10.0.0.5:8001"
    assert client.get(f"/api/projects/{slug}").json()["yolo_url"] == "http://10.0.0.5:8001"


def test_predict_requires_url(client):
    image_id = client.get(f"{P}/images").json()[0]["image_id"]
    r = client.post(f"{P}/predict/{image_id}")
    assert r.status_code == 409
    assert "no YOLO server" in r.json()["detail"]


def test_predict_maps_classes_and_unmapped(client, monkeypatch):
    from app.routers import predict as predict_mod

    image_id = client.get(f"{P}/images").json()[0]["image_id"]
    client.patch(f"{P}", json={"yolo_url": "http://yolo:8001"})

    monkeypatch.setattr(
        predict_mod,
        "_forward",
        lambda url, data, filename: {
            "width": 512,
            "height": 512,
            "boxes": [
                {"class_id": 0, "class_name": "cyst", "conf": 0.9, "x": 1.0, "y": 2.0, "w": 30.0, "h": 40.0},
                {"class_id": 1, "class_name": "person", "conf": 0.7, "x": 1.0, "y": 1.0, "w": 5.0, "h": 5.0},
            ],
            "masks": [
                {"class_id": 0, "class_name": "debris", "conf": 0.8,
                 "points": [[10.0, 10.0], [20.0, 10.0], [15.0, 25.0]]},
            ],
        },
    )
    r = client.post(f"{P}/predict/{image_id}")
    assert r.status_code == 200
    out = r.json()
    assert out["boxes"] == [
        {"class_id": 0, "conf": 0.9, "x": 1.0, "y": 2.0, "w": 30.0, "h": 40.0}
    ]
    assert out["masks"] == [
        {"class_id": 1, "conf": 0.8, "points": [[10.0, 10.0], [20.0, 10.0], [15.0, 25.0]]}
    ]
    assert out["unmapped"] == ["person"]


def test_predict_unreachable(client, monkeypatch):
    from app.routers import predict as predict_mod

    image_id = client.get(f"{P}/images").json()[0]["image_id"]
    client.patch(f"{P}", json={"yolo_url": "http://yolo:8001"})

    import urllib.error
    monkeypatch.setattr(predict_mod, "_forward", lambda *a: (_ for _ in ()).throw(urllib.error.URLError("refused")))
    r = client.post(f"{P}/predict/{image_id}")
    assert r.status_code == 502
    assert "unreachable" in r.json()["detail"]


# ---- SAM segmentation ----

def test_sam_url_roundtrip(client):
    slug = _create(client, "Sam Test")
    p = client.patch(f"/api/projects/{slug}", json={"sam_url": "http://10.0.0.5:8002"}).json()
    assert p["sam_url"] == "http://10.0.0.5:8002"
    assert client.get(f"/api/projects/{slug}").json()["sam_url"] == "http://10.0.0.5:8002"


def test_segment_requires_url(client):
    image_id = client.get(f"{P}/images").json()[0]["image_id"]
    r = client.post(f"{P}/segment/{image_id}", json={"class_id": 0, "box": [10, 10, 60, 60]})
    assert r.status_code == 409
    assert "no SAM server" in r.json()["detail"]


def test_segment_maps_masks(client, monkeypatch):
    from app.routers import segment as seg_mod

    image_id = client.get(f"{P}/images").json()[0]["image_id"]
    client.patch(f"{P}", json={"sam_url": "http://sam:8002"})

    captured = {}

    def fake_forward(url, data, filename, body):
        captured["body"] = body
        return {
            "width": 512,
            "height": 512,
            "masks": [
                {"score": 0.91, "points": [[10.0, 10.0], [20.0, 10.0], [15.0, 25.0]]},
                {"score": 0.5, "points": [[0.0, 0.0], [1.0, 0.0]]},  # dropped: <3 points
            ],
        }

    monkeypatch.setattr(seg_mod, "_forward", fake_forward)
    r = client.post(f"{P}/segment/{image_id}", json={"class_id": 1, "box": [10, 10, 60, 60]})
    assert r.status_code == 200
    out = r.json()
    assert out["masks"] == [
        {"class_id": 1, "conf": 0.91, "points": [[10.0, 10.0], [20.0, 10.0], [15.0, 25.0]]}
    ]
    assert out["unmapped"] == []
    assert captured["body"].box == [10, 10, 60, 60]


def test_segment_validates_prompts(client):
    image_id = client.get(f"{P}/images").json()[0]["image_id"]
    client.patch(f"{P}", json={"sam_url": "http://sam:8002"})

    r = client.post(f"{P}/segment/{image_id}", json={"class_id": 0})  # no prompt
    assert r.status_code == 422

    r = client.post(f"{P}/segment/{image_id}", json={"class_id": 0, "box": [10, 10, 500, 700]})
    assert r.status_code == 422  # outside image bounds

    r = client.post(f"{P}/segment/{image_id}", json={"class_id": 0, "box": [20, 20, 10, 10]})
    assert r.status_code == 422  # degenerate box

    r = client.post(f"{P}/segment/{image_id}", json={"class_id": 999, "box": [10, 10, 60, 60]})
    assert r.status_code == 422  # unknown class


def test_segment_unreachable(client, monkeypatch):
    from app.routers import segment as seg_mod

    image_id = client.get(f"{P}/images").json()[0]["image_id"]
    client.patch(f"{P}", json={"sam_url": "http://sam:8002"})

    import urllib.error
    monkeypatch.setattr(seg_mod, "_forward", lambda *a: (_ for _ in ()).throw(urllib.error.URLError("refused")))
    r = client.post(f"{P}/segment/{image_id}", json={"class_id": 0, "box": [10, 10, 60, 60]})
    assert r.status_code == 502
    assert "unreachable" in r.json()["detail"]


def test_sam_model_roundtrip(client):
    slug = _create(client, "Sam Model Test")
    p = client.patch(f"/api/projects/{slug}", json={"sam_model": "base-plus"}).json()
    assert p["sam_model"] == "base-plus"
    assert client.get(f"/api/projects/{slug}").json()["sam_model"] == "base-plus"


def test_segment_forwards_model(client, monkeypatch):
    from app.routers import segment as seg_mod

    image_id = client.get(f"{P}/images").json()[0]["image_id"]
    client.patch(f"{P}", json={"sam_url": "http://sam:8002", "sam_model": "small"})

    captured = {}

    def fake_forward(url, data, filename, body):
        captured["body"] = body
        return {"width": 512, "height": 512, "masks": []}

    monkeypatch.setattr(seg_mod, "_forward", fake_forward)
    r = client.post(f"{P}/segment/{image_id}", json={"class_id": 0, "box": [10, 10, 60, 60]})
    assert r.status_code == 200
    assert captured["body"].model == "small"


def test_segment_upstream_422_surfaces(client, monkeypatch):
    from app.routers import segment as seg_mod

    image_id = client.get(f"{P}/images").json()[0]["image_id"]
    client.patch(f"{P}", json={"sam_url": "http://sam:8002"})

    import urllib.error

    def bad_forward(*a):
        raise urllib.error.HTTPError(
            "http://sam:8002/segment", 422, "Unknown model", {}, io.BytesIO(b'{"detail":"unknown model"}')
        )

    monkeypatch.setattr(seg_mod, "_forward", bad_forward)
    r = client.post(f"{P}/segment/{image_id}", json={"class_id": 0, "box": [10, 10, 60, 60]})
    assert r.status_code == 422
    assert "unknown model" in r.json()["detail"]


def test_models_proxy(client, monkeypatch):
    from app.routers import segment as seg_mod

    client.patch(f"{P}", json={"sam_url": "http://sam:8002"})
    monkeypatch.setattr(
        seg_mod,
        "_get_json",
        lambda url, path: {"models": [{"key": "tiny", "id": "x"}], "active": {"key": "tiny", "id": "x"}},
    )
    r = client.get(f"{P}/segment/models")
    assert r.status_code == 200
    assert r.json()["active"]["key"] == "tiny"


def test_models_load_proxy(client, monkeypatch):
    from app.routers import segment as seg_mod

    client.patch(f"{P}", json={"sam_url": "http://sam:8002"})
    monkeypatch.setattr(
        seg_mod,
        "_post_json",
        lambda url, path, payload: {"ok": True, "active": {"key": payload["model"], "id": "x"}},
    )
    r = client.post(f"{P}/segment/models/load", json={"model": "small"})
    assert r.status_code == 200
    assert r.json()["active"]["key"] == "small"


def test_models_proxy_requires_url(client):
    r = client.get(f"{P}/segment/models")
    assert r.status_code == 409
    assert "no SAM server" in r.json()["detail"]
