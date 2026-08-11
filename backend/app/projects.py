from __future__ import annotations

import json
import re
import shutil
from dataclasses import dataclass
from pathlib import Path

from .config import Config
from .db import Database
from .schemas import ProjectOut
from .storage import Storage

RESERVED_SLUGS = {"api", "projects", "assets"}


def slugify(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    s = s[:64] or "project"
    if s in RESERVED_SLUGS:
        s += "-1"
    return s


@dataclass
class Project:
    id: int
    slug: str
    name: str
    owner_id: int
    archived: bool
    created: str
    root: Path
    yolo_url: str | None = None
    sam_url: str | None = None
    sam_model: str | None = None


class ProjectRegistry:
    """Owns the project list (SQLite) and a cached Storage per project."""

    def __init__(self, cfg: Config, db: Database):
        self.cfg = cfg
        self.db = db
        self._storages: dict[int, Storage] = {}

    @property
    def data_dir(self) -> Path:
        return self.cfg.data_dir

    # ---- lifecycle ----
    def bootstrap(self) -> None:
        """One-time migration of the pre-project data/ layout, then a default project."""
        self.db.ensure_local_user()
        if self.db.project_count() > 0:
            return
        if self._legacy_data_exists():
            self._migrate_legacy()
        else:
            self.create_project(name="Default", slug="default")

    def _legacy_data_exists(self) -> bool:
        return self.cfg.tiles_dir.is_dir() and any(self.cfg.tiles_dir.iterdir())

    def _migrate_legacy(self) -> None:
        """Move the old flat data/{tiles,annotations,exports,classes.json} into projects/default.

        Tiles/exports are recoverable originals (rename is atomic on one fs);
        annotations + classes.json are irreplaceable, so they get a backup copy.
        """
        row = self.db.create_project("default", "Default", owner_id=1)
        p = self._project_from_row(row)
        root = p.root
        root.mkdir(parents=True, exist_ok=True)
        bak = self.data_dir / ".migration-backup"
        if self.cfg.annotations_dir.exists():
            shutil.copytree(self.cfg.annotations_dir, bak / "annotations", dirs_exist_ok=True)
        if self.cfg.classes_file.exists():
            bak.mkdir(parents=True, exist_ok=True)
            shutil.copy2(self.cfg.classes_file, bak / "classes.json")
        for src, dst in (
            (self.cfg.tiles_dir, root / "tiles"),
            (self.cfg.annotations_dir, root / "annotations"),
            (self.cfg.exports_dir, root / "exports"),
        ):
            if src.exists():
                shutil.move(str(src), str(dst))
        if self.cfg.classes_file.exists():
            shutil.move(str(self.cfg.classes_file), str(root / "classes.json"))
        (root / "annotations" / "previews").mkdir(parents=True, exist_ok=True)
        self.storage(p).scan()

    def create_project(self, name: str, slug: str | None = None) -> Project:
        slug = slugify(slug) if slug else slugify(name)
        slug = self._unique_slug(slug)
        name = name.strip() or slug
        row = self.db.create_project(slug, name, owner_id=1)
        p = self._project_from_row(row)
        for d in ("tiles", "annotations", "exports", "annotations/previews"):
            (p.root / d).mkdir(parents=True, exist_ok=True)
        self.storage(p).scan()
        return p

    def _unique_slug(self, slug: str) -> str:
        i = 2
        while self.db.get_project_by_slug(slug) is not None:
            slug = f"{slug}-{i}"
            i += 1
        return slug

    def _project_from_row(self, row: dict) -> Project:
        return Project(
            id=row["id"],
            slug=row["slug"],
            name=row["name"],
            owner_id=row["owner_id"],
            archived=bool(row["archived"]),
            created=row["created"],
            root=self.data_dir / "projects" / row["slug"],
            yolo_url=row.get("yolo_url"),
            sam_url=row.get("sam_url"),
            sam_model=row.get("sam_model"),
        )

    def list_projects(self, include_archived: bool = False) -> list[ProjectOut]:
        return [self._out(self._project_from_row(r)) for r in self.db.list_projects(include_archived)]

    def get_by_slug(self, slug: str) -> Project | None:
        row = self.db.get_project_by_slug(slug)
        return self._project_from_row(row) if row else None

    def get_out(self, slug: str) -> ProjectOut | None:
        p = self.get_by_slug(slug)
        return self._out(p) if p else None

    def update_project(
        self,
        slug: str,
        name: str | None = None,
        archived: bool | None = None,
        yolo_url: str | None = None,
        sam_url: str | None = None,
        sam_model: str | None = None,
    ) -> ProjectOut | None:
        if name is not None and not name.strip():
            name = None
        row = self.db.update_project(
            slug,
            name=name,
            archived=archived,
            yolo_url=yolo_url,
            sam_url=sam_url,
            sam_model=sam_model,
        )
        return self._out(self._project_from_row(row)) if row else None

    def delete_project(self, slug: str) -> bool:
        p = self.get_by_slug(slug)
        if p is None or not p.archived:
            return False
        self._storages.pop(p.id, None)
        self.db.delete_project(slug)
        shutil.rmtree(p.root, ignore_errors=True)
        return True

    def storage(self, project: Project) -> Storage:
        if project.id not in self._storages:
            self._storages[project.id] = Storage(self.cfg, project.root, project)
        return self._storages[project.id]

    def _out(self, p: Project) -> ProjectOut:
        counts = self._disk_counts(p)
        return ProjectOut(
            id=p.id,
            slug=p.slug,
            name=p.name,
            owner="local",
            role="owner",
            created=p.created,
            archived=p.archived,
            yolo_url=p.yolo_url,
            sam_url=p.sam_url,
            sam_model=p.sam_model,
            image_count=counts["total"],
            annotated_count=counts["annotated"],
        )

    def _disk_counts(self, p: Project) -> dict[str, int]:
        ext = tuple(self.cfg.extensions)
        tiles = p.root / "tiles"
        total = (
            sum(1 for f in tiles.iterdir() if f.is_file() and f.suffix.lower() in ext)
            if tiles.is_dir()
            else 0
        )
        annotated = 0
        ann = p.root / "annotations"
        if ann.is_dir():
            for f in ann.iterdir():
                if f.suffix.lower() != ".json":
                    continue
                try:
                    doc = json.loads(f.read_text())
                except Exception:
                    continue
                if doc.get("boxes") or doc.get("masks"):
                    annotated += 1
        return {"total": total, "annotated": annotated}
