# Build the frontend, then run the backend serving it.
FROM node:22-alpine AS fe
WORKDIR /fe
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci
COPY frontend/ .
RUN npm run build

FROM python:3.12-slim
WORKDIR /srv
# Cache the backend deps layer: uv sync only depends on pyproject.toml + uv.lock,
# so source changes don't reinstall packages.
COPY backend/pyproject.toml backend/uv.lock /srv/backend/
RUN pip install --no-cache-dir uv && cd /srv/backend && uv sync --no-dev --frozen
COPY backend/ /srv/backend/
COPY --from=fe /fe/dist /srv/frontend/dist

# Run as a non-root user (uid 1000 = the host user's uid, so the ./data bind
# mount is writable without root-owned files on the host).
RUN useradd --create-home --uid 1000 app && mkdir -p /srv/data && chown -R app:app /srv/data
USER app

# Use the venv's uvicorn directly (no `uv run` at runtime — it can try to
# re-sync/write the root-owned .venv as uid 1000).
ENV PATH="/srv/backend/.venv/bin:$PATH"
WORKDIR /srv/backend
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
