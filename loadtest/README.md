# Load testing

A repeatable lunch-rush test, so a change can be measured before and after
instead of guessed at. It uses [Locust](https://locust.io) and copies what the
real frontend does, at the rate it does it: most of the load at lunch is
screens checking for updates (the order page every 3 s, the home page every
5 s, each stall's order board every 4 s), not people placing orders.

| File | What it is |
|---|---|
| `seed.py` | Adds 20,000 students, a staff account per stall and 300,000 past orders, and writes login tokens for them |
| `locustfile.py` | The simulated students and stall staff (the top of the file explains each step) |
| `run.sh` | Runs one test and saves everything in `results/<time>-<label>/` |
| `compare.py` | Two runs side by side |
| `dbstats.py` | The database side: slowest queries and full-table scans |
| `compose.yml` | Load-test settings for `docker compose` |

## Running it

### With Docker

Not tried in the environment these numbers were measured in (it had no Docker
daemon); the steps below are the plain-Python ones adapted to Compose.

```bash
docker compose -f docker-compose.yml -f loadtest/compose.yml up --build -d
```

`DEMO_PASSWORD` has to be set in `.env` the first time, so the stalls and menus
are loaded. Then, from the repository folder on your computer:

```bash
uv sync --group loadtest
```

```bash
APP_ENV=loadtest uv run python -m loadtest.seed
```

```bash
APP_ENV=loadtest sh loadtest/run.sh before-150 150 4m
```

`seed.py` and `dbstats.py` connect with `DATABASE_URL` from `.env`
(`localhost:5433` is the Compose database) and refuse to run unless
`APP_ENV=loadtest`, so they cannot fill a real database with fake accounts.
The login tokens are signed with `JWT_SECRET` from `.env`, the same one the
app container gets.

### Without Docker

Postgres with `shared_preload_libraries=pg_stat_statements`, then:

```bash
uv sync --group loadtest
```

```bash
uv run alembic upgrade head && uv run python -m scripts.seed_demo --if-empty
```

```bash
APP_ENV=loadtest uv run python -m loadtest.seed
```

```bash
APP_ENV=loadtest uv run uvicorn app.main:create_app --factory --port 8000 --no-access-log
```

and in another terminal:

```bash
APP_ENV=loadtest sh loadtest/run.sh before-150 150 4m
```

### Watching it live

Without `run.sh`, Locust has a web page with live charts (users, requests per
second, response times) at http://localhost:8089:

```bash
uv run --group loadtest locust -f loadtest/locustfile.py --host http://localhost:8000
```

## Comparing before and after

The rules that make the comparison mean something:

1. **Restart the app before every run.** After an overload this app stays stuck
   with no load at all (see below), so a run right after a failed one measures
   a broken server. `run.sh` warns when the app no longer answers at the end.
2. **Same machine, same data, same settings.** Re-seed with `--reset` if a
   change touched the data. Close heavy programs; the load generator, the app
   and Postgres share the same CPU.
3. **One change at a time,** committed, so `run.txt` records which commit was
   tested.
4. **Compare capacity, not one number.** Run a few user counts (100, 150, 200,
   300...) and note the highest one that holds: no failures, p95 under about
   500 ms, and "order placed -> ready seen" close to the kitchen time. That
   number before and after is the result to report.

```bash
uv run python -m loadtest.compare loadtest/results/<before> loadtest/results/<after>
```

What is in each results folder:

- `report.html`: Locust's report with charts; open it in a browser.
- `flows.txt`: what the students saw, meaning how long from ordering until the
  screen showed "ready", and how many gave up waiting.
- `db.txt`: the queries that took the most database time, and how often each
  table was read in full ("seq scans"). A big table with many seq scans and no
  index scans usually means a missing index.
- `locust_stats.csv`: what `compare.py` reads.

## Baseline (before any change)

Measured on `dev` at `081d190`: a 4-CPU Linux container with Locust, one
uvicorn process (as the Dockerfile runs it) and Postgres 16 on the same
machine, 4 minutes per run. Your computer will give different numbers. Measure
your own "before" there, and compare with that.

| Simulated users | Requests/s | p50 | p95 | p99 | Failed | Order ready seen after | App afterwards |
|---|---|---|---|---|---|---|---|
| 100 | 58 | 42 ms | 240 ms | 310 ms | 0% | 192 s (kitchen: 180 s) | fine |
| 150 | 83 | 85 ms | 320 ms | 420 ms | 0% | 190 s | fine |
| 200 | 32 | 250 ms | 60 s (timeout) | 60 s | 6% | no order ever shown as ready | **stuck until restarted** |

What it showed:

- **It falls off a cliff, it does not slow down.** Between 150 and 200 users,
  throughput drops from 83 requests/s to 32 and the app stops answering.
- **The cause is a deadlock between two pools, not slow queries.** Sync
  endpoints and dependencies run in a pool of 40 threads, and SQLAlchemy has
  15 connections. A thread dump at that point (`py-spy dump`) showed all 40
  threads in `get_signed_in_user` (`app/auth/dependencies.py:32`) waiting for a
  connection. In Postgres, all 15 connections were `idle in transaction`,
  held by requests that had done their login lookup and were waiting for a free
  thread to run the endpoint. Nothing was using the database; the app was stuck
  until each wait timed out after 30 s.
- **It does not recover on its own.** With the load stopped, even
  `/api/health` timed out minutes later: the backlog of requests from clients
  that had already given up kept the pools blocked. In production this means a
  restart.
- **The database works much harder than it has to.** At 100 users, Postgres read
  about 4 billion rows in full-table scans in 4 minutes. `order_items` was
  scanned in full 14,207 times with zero index use (loading an order's items
  filters on `order_items.order_id`, which has no index; Postgres does not
  index foreign keys by itself). `orders` has no index on `vendor_id` or
  `status`, which the queue counts and the stall boards filter on. These slow
  queries hold connections longer, which brings the deadlock on sooner.
- **The stall board is the most expensive screen.** Every 4 s it pages through
  all of today's orders, 200 at a time, only to show "orders today".

## What it does not cover

- **Online payment.** Students choose pay-at-pickup. Never point a load test
  at LINE Pay's sandbox. To test the payment code, add a mock-provider flow.
- **Sign-up and login.** The test uses tokens made by `seed.py`, so it measures
  ordering and polling, not argon2. Logging in is deliberately expensive
  (about 64 MiB of memory per password check), so a login rush, such as
  everyone's 24-hour token expiring at lunch, needs its own scenario.
- **Photo uploads and the static frontend files.**
- **More than one app process.** It measures the app exactly as the Dockerfile
  runs it today.
- **Impatient people.** The test checks again only after each answer, then
  waits the interval, and stops checking after a failed request until the
  person "reloads" 10-30 s later. That is what the frontend's code does
  (`router.js` restarts a page's timer only once the page has loaded). Real
  people under a slow app also tap refresh, which this does not model.
