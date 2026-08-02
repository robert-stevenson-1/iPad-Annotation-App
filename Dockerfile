# Build the frontend, then run backend serving it.
FROM node:22-alpine AS fe
WORKDIR /fe
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm install
COPY frontend/ .
RUN npm run build

FROM python:3.12-slim
WORKDIR /srv
COPY backend/ backend/
COPY --from=fe /fe/dist /srv/frontend/dist
RUN pip install --no-cache-dir uv && cd backend && uv sync --no-dev
EXPOSE 8000
CMD ["sh", "-c", "cd backend && uv run uvicorn app.main:app --host 0.0.0.0 --port 8000"]
