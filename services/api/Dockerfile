# RepoMind API. `--target api` runs anywhere; the last stage, `hosted`, is the one Vercel builds.
FROM python:3.12-slim AS api

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    REPOMIND_DATA_DIR=/data \
    HF_HOME=/data/hf
WORKDIR /app

COPY requirements.txt .
# mlx-lm is skipped automatically off Apple Silicon; pgserver is only used when no database URL is set
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
RUN useradd --create-home repomind && mkdir -p /data && chown repomind /data
USER repomind
VOLUME ["/data"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health')"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

# The same API for a host with no lasting disk: the embedding model is part of the image, so a cold start doesn't download it.
FROM api AS hosted
USER root
ENV FASTEMBED_CACHE_PATH=/models
RUN mkdir -p /models && python -c "from fastembed import TextEmbedding; TextEmbedding('BAAI/bge-small-en-v1.5')" && chown -R repomind /models
ENV HF_HUB_OFFLINE=1
USER repomind
# The host gives a plain postgres:// address; SQLAlchemy needs the driver named in it.
CMD ["sh", "-c", "url=\"${DATABASE_URL_UNPOOLED:-$DATABASE_URL}\"; export REPOMIND_DATABASE_URL=\"postgresql+psycopg://${url#*://}\"; exec uvicorn app.main:app --host 0.0.0.0 --port \"${PORT:-80}\""]
