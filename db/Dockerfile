# Postgres plus Patroni, which runs it (see "The database and its standbys" in README.md).
# Both come from the same package source as the official image.
FROM postgres:18
RUN apt-get update \
    && apt-get install -y --no-install-recommends "patroni=5.0.*" python3-psycopg2 \
    && rm -rf /var/lib/apt/lists/*
COPY patroni.yml start.sh cluster_exists.py create-database.sh /etc/meal-db/
ENV PATRONICTL_CONFIG_FILE=/etc/meal-db/patroni.yml
USER postgres
ENTRYPOINT ["bash", "/etc/meal-db/start.sh"]
