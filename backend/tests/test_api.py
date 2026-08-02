import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture
def client():
    with TestClient(create_app()) as c:
        yield c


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
    assert [x["name"] for x in classes] == ["cyst", "egg", "debris"]
