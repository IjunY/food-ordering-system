#!/bin/sh
# Runs one load test and keeps everything needed to compare it with another run.
#
#   sh loadtest/run.sh <label> [users] [duration] [spawn rate per second]
#   sh loadtest/run.sh before 500 10m
#
# The app must already be running (LT_HOST, default http://localhost:8000), with
# the data from `uv run python -m loadtest.seed`. Results go to
# loadtest/results/<time>-<label>/: report.html (open it in a browser),
# locust_stats.csv (what loadtest/compare.py reads), db.txt (slowest queries and
# full-table scans) and run.txt (settings and the commit tested).
set -eu
cd "$(dirname "$0")/.."

label=${1:?usage: sh loadtest/run.sh <label> [users] [duration] [spawn rate]}
users=${2:-500}
duration=${3:-5m}
rate=${4:-10}
host=${LT_HOST:-http://localhost:8000}
out="loadtest/results/$(date +%Y%m%d-%H%M%S)-$label"
mkdir -p "$out"

{
    echo "label:    $label"
    echo "users:    $users (spawned $rate/s), duration $duration, host $host"
    echo "commit:   $(git rev-parse --short HEAD)$(git diff --quiet HEAD -- app || echo ' + uncommitted changes in app/')"
    env | grep '^LT_' || true
} > "$out/run.txt"

if ! curl -fsS -m 5 "$host/api/health" > /dev/null; then
    echo "The app at $host does not answer /api/health. Start (or restart) it first." >&2
    exit 1
fi

uv run python -m loadtest.dbstats reset
LT_OUT="$out" uv run --group loadtest locust -f loadtest/locustfile.py --headless \
    -u "$users" -r "$rate" -t "$duration" --host "$host" \
    --csv "$out/locust" --html "$out/report.html" --only-summary \
    > "$out/locust.log" 2>&1 || true   # locust exits 1 when any request failed
sed -n '/Response time percentiles/,$p' "$out/locust.log"
uv run python -m loadtest.dbstats report > "$out/db.txt"
cat "$out/db.txt"
echo
# After an overload the app can stay stuck with no load at all (see the README):
# say so, or the next run would be measuring a broken server
if ! curl -fsS -m 10 "$host/api/health" > /dev/null; then
    echo "WARNING: the app no longer answers /api/health. Restart it before the next run." | tee -a "$out/run.txt"
fi
echo
echo "Saved in $out"
