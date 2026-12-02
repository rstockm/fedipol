# Fedipol - Cloudron Custom App (Service App)
# Multi-Stage: uv-Builder + schlanke Runtime.
# Basis-Images per Digest gepinnt (Framework-Pflicht); Digest bei Release erneuern.

FROM node:22.23.2-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9 AS frontend
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY scripts/frontend-assets.mjs ./scripts/
COPY dashboard ./dashboard
RUN npm run build:assets -- dashboard

FROM python:3.13-slim@sha256:9d2e5553305c7c7b0097999bb17187c69b921ccd6bc9d40e4bb5ebe652c00285 AS builder

ENV UV_PROJECT_ENVIRONMENT=/app/.venv \
    UV_COMPILE_BYTECODE=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app/code

RUN python -m pip install --no-cache-dir "uv==0.8.22"

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY src ./src
COPY config ./config
COPY --from=frontend /build/dashboard ./dashboard
COPY deploy ./deploy
COPY manage.py ./
RUN uv sync --frozen --no-dev

# ---------------------------------------------------------------- Runtime

FROM python:3.13-slim@sha256:9d2e5553305c7c7b0097999bb17187c69b921ccd6bc9d40e4bb5ebe652c00285 AS runtime

# sqlite3: Cloudron sichert deklarierte SQLite-Pfade ueber das sqlite3-Kommando.
# util-linux: setpriv fuer den unprivilegierten App-Prozess im Startskript.
RUN apt-get update \
    && apt-get install -y --no-install-recommends sqlite3 util-linux \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --uid 1000 --user-group --shell /usr/sbin/nologin fedipol

COPY --from=builder /app/code /app/code
COPY --from=builder /app/.venv /app/.venv

ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    DJANGO_SETTINGS_MODULE=fedipol.settings \
    FEDIPOL_DATA_DIR=/app/data

EXPOSE 8000

CMD ["/app/code/deploy/start.sh"]

FROM docker.io/anchore/syft:v1.43.0@sha256:0bf6a5b15e854c53bd8b09abe5d1ff12c07bdb06c6edc9b2df99643049233d28 AS inventory
ENV SYFT_CHECK_FOR_APP_UPDATE=false
COPY --from=runtime / /target
RUN ["/syft", "scan", "dir:/target", "--source-name", "fedipol-cloudron", "-o", "cyclonedx-json=/image.cdx.json"]

FROM frontend AS inventory-check
COPY --from=inventory /image.cdx.json ./
RUN node scripts/frontend-assets.mjs --validate-sbom image.cdx.json

FROM runtime
ARG RELEASE_COMMIT=unknown
LABEL org.opencontainers.image.revision=$RELEASE_COMMIT
COPY --from=inventory-check /build/image.cdx.json /app/sbom/image.cdx.json
COPY --from=frontend /build/dashboard/vendor/frontend.cdx.json /app/sbom/frontend.cdx.json
