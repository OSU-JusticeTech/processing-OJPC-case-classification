# Processing API (Python / FastAPI / SQLite).
# Build context is the repository root: see deploy/docker-compose.yml.

FROM python:3.12-slim

# The schema uses STRICT tables, which need SQLite 3.37+. Debian bookworm's
# bundled SQLite is well past that, so no extra install is needed here.

WORKDIR /app

# Dependencies first, so editing source does not reinstall them.
COPY processing/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY processing/src ./src

# The database lives on a volume, not in the image: see docker-compose.yml.
# Anything written inside the container is lost when it is replaced.
RUN mkdir -p /data
ENV PYTHONPATH=/app/src \
    OJPC_DB_PATH=/data/ojpc.sqlite

EXPOSE 8000

# Binding 0.0.0.0 is inside the container only. This port is never published
# to the host; only the web container reaches it, over the compose network.
#
# --no-access-log keeps real case numbers out of the logs. They travel in the
# query string on /cases/lookup and /eligibility, so access logging would
# record them in plain text.
CMD ["python", "-m", "uvicorn", "api.server:app", \
     "--app-dir", "/app/src", \
     "--host", "0.0.0.0", "--port", "8000", \
     "--workers", "1", \
     "--no-access-log"]

# One worker on purpose: the court document list and the gap between Clerk
# requests are kept in the process, so a second worker would not share them.
# Not a scaling setup, and not meant to be one.

HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=12 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/processing/health', timeout=3).status == 200 else 1)"
