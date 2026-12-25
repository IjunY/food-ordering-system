#!/bin/bash
# Patroni runs this once, on a brand-new database only
set -euo pipefail
if [ "$POSTGRES_DB" != postgres ]; then
    createdb -h /var/run/postgresql -U "$POSTGRES_USER" --maintenance-db=postgres "$POSTGRES_DB"
fi
