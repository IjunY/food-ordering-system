#!/bin/bash
# Starts Patroni, which then starts and watches this container's Postgres.
set -euo pipefail

# What differs per container or is secret; everything else is in patroni.yml
export PATRONI_NAME="$DB_NAME"
export PATRONI_RESTAPI_CONNECT_ADDRESS="$DB_NAME:8008"
export PATRONI_POSTGRESQL_CONNECT_ADDRESS="$DB_NAME:5432"
# The same folder the official image uses, so a database made before there were standbys
# carries on as it is
export PATRONI_POSTGRESQL_DATA_DIR="$PGDATA"
export PATRONI_SUPERUSER_USERNAME="$POSTGRES_USER"
export PATRONI_SUPERUSER_PASSWORD="$POSTGRES_PASSWORD"
export PATRONI_REPLICATION_USERNAME="$POSTGRES_USER"
export PATRONI_REPLICATION_PASSWORD="$POSTGRES_PASSWORD"

mkdir -p "$(dirname "$PGDATA")"

# On the very first start only "db" may create the database. It may already hold one from
# before there were standbys, and an empty db2 that was faster would otherwise start a new,
# empty database for everyone to copy.
if [ "$DB_NAME" != db ] && [ ! -s "$PGDATA/PG_VERSION" ]; then
    until python3 /etc/meal-db/cluster_exists.py; do
        echo "Waiting for db to set up the database..."
        sleep 2
    done
fi

exec patroni "$PATRONICTL_CONFIG_FILE"
