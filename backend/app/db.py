from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def _utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Database:
    """SQLite metadata layer: users, projects, memberships (stdlib only).

    ponytail: a single implicit 'local' user (id=1) stands in until real auth
    lands. Every project is owned by and members the local user, so queries are
    already user-scoped — adding sessions later is wiring, not a redesign.
    """

    def __init__(self, path: Path):
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _conn(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def _init_schema(self) -> None:
        with self._conn() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    created TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS projects (
                    id INTEGER PRIMARY KEY,
                    slug TEXT UNIQUE NOT NULL,
                    name TEXT NOT NULL,
                    owner_id INTEGER NOT NULL REFERENCES users(id),
                    created TEXT NOT NULL,
                    archived INTEGER NOT NULL DEFAULT 0,
                    yolo_url TEXT,
                    sam_url TEXT,
                    sam_model TEXT
                );
                CREATE TABLE IF NOT EXISTS project_members (
                    project_id INTEGER NOT NULL REFERENCES projects(id),
                    user_id INTEGER NOT NULL REFERENCES users(id),
                    role TEXT NOT NULL DEFAULT 'annotator',
                    PRIMARY KEY (project_id, user_id)
                );
                """
            )
        # Migration for DBs created before yolo_url existed.
        with self._conn() as conn:
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(projects)")}
            if "yolo_url" not in cols:
                conn.execute("ALTER TABLE projects ADD COLUMN yolo_url TEXT")
            if "sam_url" not in cols:
                conn.execute("ALTER TABLE projects ADD COLUMN sam_url TEXT")
            if "sam_model" not in cols:
                conn.execute("ALTER TABLE projects ADD COLUMN sam_model TEXT")

    def ensure_local_user(self) -> int:
        with self._conn() as conn:
            conn.execute(
                "INSERT OR IGNORE INTO users (id, name, created) VALUES (1, 'local', ?)",
                (_utcnow(),),
            )
        return 1

    def project_count(self) -> int:
        with self._conn() as conn:
            return conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0]

    def create_project(self, slug: str, name: str, owner_id: int) -> dict[str, Any]:
        with self._conn() as conn:
            cur = conn.execute(
                "INSERT INTO projects (slug, name, owner_id, created, archived) VALUES (?, ?, ?, ?, 0)",
                (slug, name, owner_id, _utcnow()),
            )
            pid = cur.lastrowid
            conn.execute(
                "INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'owner')",
                (pid, owner_id),
            )
        return self.get_project(pid)

    def get_project(self, project_id: int) -> dict[str, Any] | None:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
        return dict(row) if row else None

    def get_project_by_slug(self, slug: str) -> dict[str, Any] | None:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM projects WHERE slug = ?", (slug,)).fetchone()
        return dict(row) if row else None

    def list_projects(self, include_archived: bool = False) -> list[dict[str, Any]]:
        q = "SELECT * FROM projects"
        if not include_archived:
            q += " WHERE archived = 0"
        q += " ORDER BY name"
        with self._conn() as conn:
            return [dict(r) for r in conn.execute(q).fetchall()]

    def update_project(
        self,
        slug: str,
        name: str | None = None,
        archived: bool | None = None,
        yolo_url: str | None = None,
        sam_url: str | None = None,
        sam_model: str | None = None,
    ) -> dict[str, Any] | None:
        sets, args = [], []
        if name is not None:
            sets.append("name = ?")
            args.append(name)
        if archived is not None:
            sets.append("archived = ?")
            args.append(1 if archived else 0)
        if yolo_url is not None:
            sets.append("yolo_url = ?")
            args.append(yolo_url)
        if sam_url is not None:
            sets.append("sam_url = ?")
            args.append(sam_url)
        if sam_model is not None:
            sets.append("sam_model = ?")
            args.append(sam_model)
        if sets:
            args.append(slug)
            with self._conn() as conn:
                conn.execute(f"UPDATE projects SET {', '.join(sets)} WHERE slug = ?", args)
        return self.get_project_by_slug(slug)

    def delete_project(self, slug: str) -> None:
        with self._conn() as conn:
            row = conn.execute("SELECT id FROM projects WHERE slug = ?", (slug,)).fetchone()
            if row is None:
                return
            conn.execute("DELETE FROM project_members WHERE project_id = ?", (row["id"],))
            conn.execute("DELETE FROM projects WHERE id = ?", (row["id"],))
