# Load testing

A repeatable lunch-rush test, so a change can be measured before and after instead of
guessed at. It uses [Locust](https://locust.io) and copies what the real frontend does,
at the rate it does it: most of the load at lunch is screens checking for updates (the
order page every 6 s, the home page every 10 s, each stall's order board every 4 s), not
people placing orders.

| File | What it is |
|---|---|
| `night.sh` | The whole test, unattended: several numbers of students and app copies, one table at the end |
| `locustfile.py` | The simulated students and stall staff (the top of the file explains each step) |
| `seed.py` | Adds 20,000 students, 24 stalls with staff and 300,000 past orders, and writes login tokens |
| `run.sh` | One test; saves everything in `results/<time>-<label>/` |
| `summary.py` | Any number of runs in one table |
| `compare.py` | Two runs side by side, request by request |
| `dbstats.py` | The database side: slowest queries and full-table scans |
| `compose.yml`, `settings.env` | The test's own Docker project, separate from the normal app |

## Running it

Needs Docker, and nothing else that is heavy running at the same time: the simulated
students, the app and Postgres share this computer's CPU. Keep a laptop plugged in with
the lid open.

```bash
sh loadtest/night.sh
```

That is 1,500, 2,000 and 3,000 students, with 3 and with 6 copies of the app, 10 minutes
each: about 75 minutes. To choose yourself:

```bash
USERS="500 1000" COPIES="1 3" MINUTES=6 sh loadtest/night.sh
```

It tests the code in the folder it is in. To keep working while it runs, give it a folder
of its own (a git worktree) and start it there:

```bash
git worktree add ../loadtest-tonight feat/loadtest
```

It has its own containers, ports (8100, 5434, 5437 and 5438) and databases, so the normal app keeps
running and its data is not touched. The test data is made the first time and kept.
`docker compose -p meal-loadtest down -v` throws it away; do that after changing
`seed.py`.

## Reading the results

`results/<time>-night.txt` has one line per run. **holds** is "yes" when at most 0.1% of the
requests failed, 95% were answered within 500 ms, and students saw "ready" within 20 s of
the kitchen finishing. The highest number of students that holds is the result to report.

- **app cores / db cores / nginx cores**: how much CPU each used on average, all copies
  together. One copy of the app can use about 1 core. App cores close to the number of
  copies: the app is the limit, and more copies help. Db cores high instead: look at
  `db.txt`.
- **(!)** after a run's name: Locust itself ran out of CPU, so its times are too high.

In each run's own folder:

- `report.html`: Locust's report with charts; open it in a browser.
- `flows.txt`: how long from ordering until the student's screen showed "ready", and how
  many gave up waiting.
- `db.txt`: the queries that took the most database time, and how often each table was
  read in full ("seq scans"). A big table with many seq scans and no index scans usually
  means a missing index.
- `cpu.txt`: CPU and memory of every container, every 10 seconds or so.

To compare two versions, run the same thing on both (same computer, one change at a
time, committed: `run.txt` records the commit), then:

```bash
uv run python -m loadtest.compare loadtest/results/<before> loadtest/results/<after>
```

Look at response times, not requests per second: a version that asks for less has fewer
requests per second and is better for it.

## Results so far

All on the same Mac (15 cores), 6 minutes per run, on 2026-12-15:

| Version | Students | 95% within | Failed | Holds |
|---|---|---|---|---|
| One copy, before any change | 500 | 110 ms | 0% | yes |
| One copy, before any change | 1,000 | 60 s (timeout) | 30% | no: frozen until restarted |
| One copy, database turns and indexes | 1,000 | 760 ms | 0% | no |
| One copy, database turns and indexes | 1,500 | 2.4 s | 0% | no |
| Three copies | 1,500 | 250 ms | 0% | yes |

These are only roughly comparable with newer runs. The test data had no statistics then
(`seed.py` made them but did not save them), so Postgres read the whole `order_items` table
for every order board, which a real database would not do. On 2026-12-25 the simulation was
brought up to date with the frontend (slower checking, the menu reused for a minute, the
cart and payment pages, the board reloading after every button) and the number of stalls
went from 6 to 24.

## What it does not cover

- **Waiting for LINE Pay or Stripe.** Students pay on the backend's own mock page. Never
  point a load test at a real provider's sandbox. (Results from before 2026-12-26 are from
  when students could pay at pickup: one request less per order.)
- **Sign-up and login.** The test uses tokens made by `seed.py`, so it measures ordering
  and polling, not argon2. Logging in is deliberately expensive (about 64 MiB of memory
  per password check), so a login rush, such as everyone opening the app
  for the first time at lunch, needs its own scenario.
- **Photos and the static frontend files.**
- **A stall with more than 200 unfinished orders.** The board only loads the newest 200.
- **Impatient people.** Real people under a slow app also tap refresh, which this does
  not model.
