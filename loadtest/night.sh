#!/bin/sh
# The whole load test, unattended: every number of students with every number of app
# copies, each run starting from a fresh app and exactly the same data.
#
#   sh loadtest/night.sh                      # about 75 minutes
#   USERS="100" COPIES="3" MINUTES=2 sh loadtest/night.sh     # a quick try
#
# Tests the code in this folder, in its own Docker project (meal-loadtest, ports 8100,
# 5434, 5437 and 5438), so the normal app and its data are not touched. The first time it also makes the
# test data, which takes a minute or two and is kept for the next time. To throw that
# away: docker compose -p meal-loadtest down -v
#
# Results: loadtest/results/<time>-night.txt, and a folder per run.
set -eu
cd "$(dirname "$0")/.."

# A Mac left alone goes to sleep, and the test with it
if [ -z "${LT_AWAKE:-}" ] && command -v caffeinate > /dev/null; then
    LT_AWAKE=1 exec caffeinate -i sh "$0" "$@"
fi

USERS=${USERS:-1500 2000 3000}
COPIES=${COPIES:-3 6}
MINUTES=${MINUTES:-10}
RAMP_SECONDS=150  # until everyone is there; the same for every number of students

# For the scripts on this computer; Compose reads the same file by itself
set -a
. loadtest/settings.env
set +a
export LT_HOST=http://localhost:8100 LT_PROJECT=meal-loadtest

compose() {
    docker compose --env-file loadtest/settings.env \
        -f docker-compose.yml -f loadtest/compose.yml --progress quiet "$@"
}
# On whichever database accepts changes
psql() {
    compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" db psql -q -v ON_ERROR_STOP=1 \
        "user=meal dbname=${db:-postgres} host=db,db2,db3 target_session_attrs=read-write" "$@"
}

mkdir -p loadtest/results
stamp=$(date +%Y%m%d-%H%M%S)
summary=loadtest/results/$stamp-night.txt
trap 'compose down; echo "Stopped. The test data is kept for the next time."' EXIT
trap 'exit 130' INT TERM

echo "Building this version of the app..."
uv sync -q --group loadtest
compose build -q
compose up -d db db2 db3
tries=0
until psql -c "SELECT 1" > /dev/null 2>&1; do
    tries=$((tries + 1))
    [ "$tries" -lt 120 ] || { echo "The database did not start: docker compose -p meal-loadtest logs db" >&2; exit 1; }
    sleep 1
done

if [ -z "$(psql -tAc "SELECT 1 FROM pg_database WHERE datname = 'meal_seeded'")" ]; then
    echo "Making the test data (only the first time)..."
    psql -c "DROP DATABASE IF EXISTS meal WITH (FORCE)" -c "CREATE DATABASE meal"
    compose run --rm migrate > /dev/null
    uv run python -m loadtest.seed
    psql -c "ALTER DATABASE meal RENAME TO meal_seeded"
fi

runs=""
for copies in $COPIES; do
    for users in $USERS; do
        echo
        echo "=== $users students, $copies copies of the app, $MINUTES min ($(date +%H:%M))"
        # Everything new except the seeded data: orders left over from the last run would
        # be extra work for the stalls in this one
        compose rm -sf proxy app migrate redis
        psql -c "DROP DATABASE IF EXISTS meal WITH (FORCE)" \
             -c "CREATE DATABASE meal TEMPLATE meal_seeded"
        # Data seeded before 2026-12-26 has no statistics, and without them Postgres reads
        # the whole order_items table for every order board
        db=meal psql -c "ANALYZE"
        APP_COPIES=$copies compose up -d proxy
        uv run python -m loadtest.seed --tokens-only  # they only last 24 h

        rate=$((users / RAMP_SECONDS))
        [ "$rate" -gt 0 ] || rate=1
        # One bad run should not cost the rest of the night
        sh loadtest/run.sh "${copies}copies-$users" "$users" "${MINUTES}m" "$rate" \
            > "loadtest/results/$stamp-last-run.log" 2>&1 \
            || echo "This run failed: see loadtest/results/$stamp-last-run.log"
        out=$(ls -dt loadtest/results/*-"${copies}copies-$users" | head -1)
        mv "loadtest/results/$stamp-last-run.log" "$out/run.log"
        runs="$runs $out"
        # Rewritten after every run, so there is something to read if the night is cut short
        # shellcheck disable=SC2086
        uv run python -m loadtest.summary $runs | tee "$summary"
    done
done
echo
echo "Saved in $summary"
