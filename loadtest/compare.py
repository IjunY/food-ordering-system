"""Two load-test runs side by side.

    uv run python -m loadtest.compare loadtest/results/<before> loadtest/results/<after>

For each request: requests per second, median / 95th / 99th percentile response
time (ms) and the share that failed, before -> after.
"""

import csv
import sys
from pathlib import Path


def load(folder: str) -> dict[str, dict[str, str]]:
    path = Path(folder) / "locust_stats.csv"
    with path.open(newline="") as f:
        return {
            f"{row['Type']} {row['Name']}".strip(): row for row in csv.DictReader(f)
        }


def fail_pct(row: dict[str, str]) -> float:
    count = int(row["Request Count"])
    return 100 * int(row["Failure Count"]) / count if count else 0.0


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    before, after = load(sys.argv[1]), load(sys.argv[2])
    names = sorted(
        set(before) | set(after), key=lambda n: (n.endswith("Aggregated"), n)
    )
    print(
        f"{'request':<58} {'req/s':>15} {'p50 ms':>13} {'p95 ms':>15} {'p99 ms':>15} {'failed %':>13}"
    )
    for name in names:
        b, a = before.get(name), after.get(name)

        def pair(column: str, b=b, a=a) -> str:
            return f"{b[column] if b else '-'}->{a[column] if a else '-'}"

        def fails(b=b, a=a) -> str:
            return f"{fail_pct(b) if b else 0:.1f}->{fail_pct(a) if a else 0:.1f}"

        rps = f"{float(b['Requests/s']) if b else 0:.1f}->{float(a['Requests/s']) if a else 0:.1f}"
        print(
            f"{name[:58]:<58} {rps:>15} {pair('50%'):>13} {pair('95%'):>15} {pair('99%'):>15} {fails():>13}"
        )


if __name__ == "__main__":
    main()
