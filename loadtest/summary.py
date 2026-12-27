"""Any number of load-test runs in one table, one line each.

    uv run python -m loadtest.summary loadtest/results/<run> [<run> ...]

"holds" is the README's rule: (almost) no failures, 95% of the requests within 500 ms,
and orders seen as ready about when the kitchen has them ready.
"""

import re
import sys
from collections import defaultdict
from pathlib import Path

from loadtest.compare import fail_pct, load

MAX_FAILED_PCT = 0.1
MAX_P95_MS = 500
MAX_LATE_SECONDS = 20


def cpu_cores(folder: Path) -> dict[str, float]:
    """Average cores used per service (all copies together), once everyone was there."""
    path = folder / "cpu.txt"
    if not path.exists():
        return {}
    samples = path.read_text().split("---\n")[1:]
    samples = samples[len(samples) // 2 :]  # the first part is still filling up
    totals: dict[str, float] = defaultdict(float)
    for line in "".join(samples).splitlines():
        name, percent, *_ = line.split()
        service = re.sub(r"^.*?-(\w+)-\d+$", r"\1", name)
        totals[service] += float(percent.rstrip("%")) / 100
    return {service: total / len(samples) for service, total in totals.items()}


def row(folder: Path) -> list[str]:
    name = re.sub(r"^\d{8}-\d{6}-", "", folder.name)
    if not (folder / "locust_stats.csv").exists():
        return [name, "no results: see run.log"]
    total = next(r for n, r in load(str(folder)).items() if n.endswith("Aggregated"))
    failed = fail_pct(total)

    flows = folder / "flows.txt"
    text = flows.read_text() if flows.exists() else ""
    seen = re.search(r"median (\d+)s, p95 (\d+)s", text)
    kitchen = re.search(r"LT_PREP_SECONDS=(\d+)s", text)
    late = int(seen[1]) - int(kitchen[1]) if seen and kitchen else None

    holds = (
        failed <= MAX_FAILED_PCT
        and float(total["95%"]) <= MAX_P95_MS
        and late is not None
        and late <= MAX_LATE_SECONDS
    )
    cpu = cpu_cores(folder)
    log = folder / "locust.log"
    # Then the test itself was too slow, and the app is better than it looks
    if log.exists() and "CPU usage" in log.read_text():
        name += " (!)"
    return [
        name,
        "yes" if holds else "NO",
        f"{float(total['Requests/s']):.0f}",
        total["50%"],
        total["95%"],
        total["99%"],
        f"{failed:.2f}",
        f"+{late} s" if late is not None else "never",
        *(f"{cpu[s]:.1f}" if s in cpu else "-" for s in ("app", "db", "proxy")),
    ]


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    header = ["run", "holds", "req/s", "p50 ms", "p95 ms", "p99 ms", "failed %"]
    header += ["ready seen", "app cores", "db cores", "nginx cores"]
    rows = [header, *(row(Path(folder)) for folder in sys.argv[1:])]
    widths = [max(len(r[i]) for r in rows if i < len(r)) for i in range(len(header))]
    for r in rows:
        print("  ".join(cell.ljust(width) for cell, width in zip(r, widths)).rstrip())
    if any("(!)" in r[0] for r in rows):
        print("(!) Locust itself ran out of CPU, so these times are too high")


if __name__ == "__main__":
    main()
