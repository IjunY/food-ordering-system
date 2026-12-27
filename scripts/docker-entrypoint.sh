#!/bin/sh
# The Dockerfile's ENTRYPOINT: runs before the container's own command. In
# docker-compose.yml only the "migrate" container uses it, once, before the copies of the
# app start (they skip it, or they would all migrate at the same time):
# 1. Waits until one of the databases accepts changes.
# 2. Brings the database up to date with the migrations (does nothing when it already is).
# 3. If DEMO_PASSWORD is set: on the first start only, loads the NTHU stalls, menus and
#    the demo accounts. Later starts leave the data alone, so whatever was changed in the
#    app (prices, sold-out items, new stalls) survives a restart.
# 4. Starts the container's command: the Dockerfile's CMD (uvicorn) when the image is run
#    by itself, nothing ("true") in "migrate".
# If a step fails the container stops; `docker compose logs migrate` shows why.
set -eu

echo "Waiting for a database that accepts changes..."
python -m scripts.wait_for_db

echo "Applying database migrations..."
alembic upgrade head

if [ -n "${DEMO_PASSWORD:-}" ]; then
    python -m scripts.seed_demo --if-empty
else
    echo "DEMO_PASSWORD is not set: not loading the demo stalls and accounts."
fi

exec "$@"
