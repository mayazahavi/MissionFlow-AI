FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
# Render runtime secret files are readable by group 1000.
RUN groupadd --gid 1000 missionflow && useradd --system --gid missionflow missionflow
COPY pyproject.toml alembic.ini ./
COPY app ./app
COPY alembic ./alembic
RUN python -m pip install --no-cache-dir "pip>=26.2,<27" \
    && python -m pip install --no-cache-dir . \
    && mkdir -p /app/data \
    && chown missionflow:missionflow /app/data
COPY start.sh ./start.sh
USER missionflow
EXPOSE 8000
CMD ["sh", "/app/start.sh"]
