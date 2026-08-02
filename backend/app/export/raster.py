from __future__ import annotations

import numpy as np
from PIL import Image, ImageDraw

# Defaults mirror the frontend BrushTool.
BASE_RADIUS = 3
PRESSURE_SCALE = 6


def ribbon_outline(points: list[list[float]]) -> list[list[float]]:
    """Replicate PressureRibbon._sceneFunc: left/right edges with per-point radius.

    Returns a closed polygon outline (left edge forward, right edge backward).
    """
    if len(points) == 1:
        return [points[0][:2]]

    n = len(points)
    left: list[list[float]] = []
    right: list[list[float]] = []

    for i, (x, y, pressure) in enumerate(points):
        r = pressure * PRESSURE_SCALE + BASE_RADIUS
        if i == 0:
            dx = points[1][0] - x
            dy = points[1][1] - y
        elif i == n - 1:
            dx = x - points[i - 1][0]
            dy = y - points[i - 1][1]
        else:
            dx = points[i + 1][0] - points[i - 1][0]
            dy = points[i + 1][1] - points[i - 1][1]
        length = np.hypot(dx, dy) or 1
        nx, ny = -dy / length, dx / length
        left.append([x + nx * r, y + ny * r])
        right.append([x - nx * r, y - ny * r])

    return left + list(reversed(right))


def rasterize(mask: dict, width: int, height: int) -> np.ndarray:
    """Render a mask to a binary (0/255) image-sized array."""
    img = Image.new("1", (width, height), 0)
    draw = ImageDraw.Draw(img)
    pts = [p[:2] for p in mask["points"]]
    if len(pts) == 1:
        draw.ellipse([pts[0][0] - BASE_RADIUS, pts[0][1] - BASE_RADIUS,
                      pts[0][0] + BASE_RADIUS, pts[0][1] + BASE_RADIUS], fill=1)
    else:
        draw.polygon(ribbon_outline(mask["points"]), fill=1)
    return np.asarray(img, dtype=np.uint8) * 255


def rle_encode(mask_arr: np.ndarray) -> dict:
    """Uncompressed COCO RLE: size [h, w] + flat run-length counts."""
    flat = mask_arr.flatten()
    counts: list[int] = []
    prev = 0
    run = 0
    for v in flat:
        if v == prev:
            run += 1
        else:
            counts.append(run)
            prev, run = v, 1
    counts.append(run)
    return {"size": [mask_arr.shape[0], mask_arr.shape[1]], "counts": counts}


def bbox_of_points(points: list[list[float]]) -> list[float]:
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    x, y, w, h = min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)
    return [round(x, 2), round(y, 2), round(w, 2), round(h, 2)]


def polygon_area(points: list[list[float]]) -> float:
    """Shoelace area of a simple polygon (not the ribbon outline)."""
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    n = len(points)
    s = 0.0
    for i in range(n):
        j = (i + 1) % n
        s += xs[i] * ys[j] - xs[j] * ys[i]
    return round(abs(s) / 2, 2)


def bbox_of_rle(rle: dict) -> list[float]:
    """RLE (uncompressed, starting with a 0-run) -> [x, y, w, h]."""
    h, w = rle["size"]
    mask = rle_decode(rle)
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return [0, 0, 0, 0]
    return [int(xs.min()), int(ys.min()), int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1)]


def rle_decode(rle: dict) -> np.ndarray:
    h, w = rle["size"]
    flat = []
    val = 0
    for c in rle["counts"]:
        flat.extend([val] * c)
        val = 1 - val
    return np.asarray(flat, dtype=np.uint8).reshape(h, w)
