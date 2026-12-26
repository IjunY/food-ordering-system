# NTHU Food Ordering System

Order from the food stalls at NTHU ahead of time, and walk over when the food is ready.
Final project for I2PI at National Tsing Hua University, by Group 23: Ray, Ijun and Frank.

<p>
  <img src="docs/readme/home.png" width="32%" alt="Home page: a panda, a search box, and the stalls with how many orders are ahead and the wait in minutes">
  <img src="docs/readme/assistant.png" width="32%" alt="The assistant filled in a chicken leg bento and asks before it sends the order">
  <img src="docs/readme/panda.png" width="32%" alt="A grown panda with a rice ball on its head, and the food bag that feeds it">
</p>

Contents: [Why](#why) · [What it does](#what-it-does) · [How it works](#how-it-works) ·
[Tech stack](#tech-stack) · [What was hard](#what-was-hard) · [How we used AI](#how-we-used-ai) ·
[Running](#running) · [Tests](#tests) · [Payments](#payments)

## Why

Classes end at the same time, so everyone reaches Fengyun Hall, Shuimu Center and the Snack
Bar together. When the next class starts at 1:20 PM and the line is long, there are about 20
minutes left to eat, and nobody knows how long the wait is until they are standing in it.
Ordering ahead removes the first line, and turns the second one into free time.

The stalls are the second group of users. They take orders and cook at the busiest moment of
the day, so they get one board with every paid order on it.

## What it does

**For students**

- Browse 34 real campus stalls and more than 900 dishes. Search, filter, and see the queue
  and the estimated wait.
- One cart for several stalls, and a pickup time that fits the timetable.
- Pay with LINE Pay or Apple Pay, both in test mode: no real money moves.
- Follow an order from paid to ready, and order an old one again with one tap.
- Ask the assistant by typing or talking. It can order, pay, cancel and track, and always
  asks before it sends or pays for anything.
- Order as a group of up to 12 people. The app shows who still owes the host.
- Raise a panda: every meal that is picked up feeds it. It takes about a semester to grow up.

**For stalls and the admin**

- An order board with three columns: paid, preparing and ready.
- Edit dishes, photos, opening hours and pickup hours, mark a dish as sold out, or pause new
  orders.
- Reports with sales, busy hours and best-selling dishes.
- The admin sees all stalls and today's orders, and can open a new stall with its own login.

<img src="docs/readme/board.png" width="760" alt="The order board of a stall, with paid, preparing and ready orders">

The screenshots show the real app with made-up accounts and orders.

**Not built, or not shown yet**

- We have no stall as a partner. The menus come from public photos, so some prices may be old.
- The admin cannot suspend a stall or approve new ones.
- There is no login with NTHU CCXP, and nothing checks who picks up an order.
- We aimed for 10,000 users online. Our load test passed with 1,500.

## How it works

```
browser -> nginx -> app copy 1 to 6 -> PostgreSQL (1 primary, 2 standbys)
                                    -> Redis (menu copy, limits)
                                    -> LINE Pay, Stripe, AI model, email
           worker, once a minute    -> cancels orders unpaid for 20 minutes
```

1. nginx passes every request to the least busy of six identical copies of the app. The copies
   share no memory: everything they must agree on is in PostgreSQL.
2. Redis keeps the menu for up to 60 seconds, so most students see it without a database read.
3. The server works out every price again at checkout. Only a paid order reaches the stall's
   board.
4. Screens ask for news every few seconds, so the student sees the order change to ready.

More about each part: [several copies](#several-copies-of-the-app),
[the database and its standbys](#the-database-and-its-standbys), [payments](#payments),
[the assistant](#the-ordering-assistant), [the panda](#the-panda).

## Tech stack

| Part | Tools | Why |
|---|---|---|
| Backend | Python 3.12, FastAPI, SQLAlchemy, Pydantic, Alembic | Type hints check the input, and every change to the tables is saved in Git |
| Pages | HTML, CSS and JavaScript, in Chinese and English | Small enough without a framework, and no build step |
| Data | PostgreSQL 18, Redis | Orders and payments need transactions. Redis saves the database from repeated questions |
| Running it | Docker Compose, nginx, Patroni, etcd | One command starts everything, and one stopped copy or database does not stop the app |
| Payments | LINE Pay sandbox, Stripe test mode (Apple Pay) | Free to test with, and card numbers never reach our server |
| Assistant | Claude or Gemini API, speech recognition in the browser | Understands free text in several languages |
| Quality | GitHub Actions, uv, Ruff, mypy, pytest, Locust, Prometheus, Grafana | A broken change is found before it is merged |

## What was hard

**The app froze at lunch-rush load.** With 1,000 simulated students, 30% of the requests failed
until we restarted it. Requests held a database connection while they waited for a free thread.
Now they take turns at the database, busy queries have indexes, and several copies share the
work. With three copies and 1,500 students, no request failed and 95% were answered within
250 ms ([results](loadtest/README.md#results-so-far)).

**A lost answer could cost a student money.** Tapping again could make a second order, and a paid
order could look unpaid. Every order now carries a random key, so a second try returns the first
order. Before the app cancels an unpaid order, it asks Stripe whether the money arrived.

**A language model can be fooled.** Text in a menu or a note could make it claim that the student
had agreed. So the model only proposes: our own code decides what counts as a yes, and the server
checks every dish and order.

## How we used AI

- **Claude Code** wrote and reviewed a large part of the code and tests, and drafted documents,
  including this page. Commits made with it name Claude as co-author. Changes go in through
  pull requests, where the checks below run, and we click through the app ourselves.
- **Claude or Gemini inside the app** powers the ordering assistant.
  [A script](scripts/assistant_eval.py) asks the real model about 100 questions and checks the
  answers.

## Running

With Docker (six copies of the app, nginx in front, three copies of the database, and
Redis), one command:

```bash
docker compose up --build
```

Then open http://localhost:8000. Before the app starts, the `migrate` container
brings the database up to date (`alembic upgrade head`) and exits. On the very
first start, if `DEMO_PASSWORD` is set in `.env`, it also loads the NTHU stalls and
menus and the demo accounts (see below) with that password. Later starts leave the
data alone, so whatever was changed in the app survives a restart. If a step fails,
the app does not start and `docker compose logs migrate` says why.

It needs a `.env` (Compose will not start even the database without
`POSTGRES_PASSWORD`, `JWT_SECRET` and `PAYMENT_WEBHOOK_SECRET`). On a fresh
clone, create one from the template and fill in the values:

```bash
cp -n .env.example .env   # -n: never overwrites an existing .env
```

`.env` holds your own secrets and is never committed; `.env.example` only lists
the settings with placeholder values.

### Several copies of the app

```
browser -> proxy (nginx, port 8000) -> app copy 1 to 6 -> db, db2, db3 (Postgres)
                                                       -> redis (menu cache)
                                                       -> uploads (shared volume)
           worker (once a minute)                      -> db, db2, db3
```

- `APP_COPIES` in `.env` sets how many copies run (default 6, at most 7: each can
  open 12 of Postgres's 100 connections). To change it while everything is running:
  `APP_COPIES=7 docker compose up -d --no-recreate`. nginx notices within seconds.
- The copies share no memory. Anything they must agree on belongs in Postgres or in
  the `uploads` volume, not in a Python variable.
- The vendor list and the menu are cached in Redis (`app/menu/cache.py`). Endpoints
  that change them clear the cache; put new ones on `edit_router` in
  `app/menu/router.py`. After changing the menu directly in the database, wait a
  minute for it to show. If Redis is down, the app reads from the database instead.
- The `worker` container (`app/worker.py`) does what nobody asks for by opening a page.
  Every minute it cancels the orders that nobody has paid, or tried to pay, for 20
  minutes (`UNPAID_FOR` in `app/orders/unpaid.py`). It asks Stripe first, in case its
  answer to a payment got lost. There is one, however many copies of the app run. What it did: `docker compose logs worker`.
- The shared volume works because all copies run on one machine. Copies on several
  machines would need shared photo storage (e.g. S3) instead.
- `docker compose logs app` shows every copy, with its number in front of each line.
- nginx sends text compressed (gzip): the full menu is about 35 KB on the way instead of
  654 KB. The assistant's answers are not, so that they keep arriving word by word.
- `nginx.conf` is the load balancer's configuration. After changing it:
  `docker compose restart proxy`.

### The database and its standbys

The database runs three times. One accepts changes (the primary); the other two (the
standbys) copy every change within milliseconds and do nothing else. Patroni (`db/`) runs in
all three containers. They agree on who is the primary through etcd (`etcd1` to `etcd3`),
where every decision needs a majority, so there are never two primaries.

- **When the primary is gone** for 30 seconds, the most up-to-date standby takes over. Until
  then the app answers 503 ("busy") to whatever needs the database, and screens try again by
  themselves. The old primary joins as a standby when it is back.
- **Nothing needs redirecting:** `DATABASE_URL` lists all three, and the driver connects to
  the one that accepts changes. The app never reads from a standby, so nobody sees old data.
- **Payments and new passwords** are only confirmed once a standby has them too
  (`SafeSession` in `app/auth/dependencies.py`). Of other changes, a failover can lose the
  last moments.
- **This is not a backup.** A mistaken `DELETE` reaches the standbys at once, and all three
  run on one computer: if that breaks, the site is down. Real use also needs copies of the
  database kept somewhere else.

```bash
docker compose exec db patronictl list                  # who is the primary?
docker kill meal-ordering-app-db-1                      # try it: kill the primary...
docker compose exec db2 patronictl list                 # ...30 s later there is a new one
docker compose up -d                                    # and the old one comes back
docker compose exec db patronictl switchover meal       # change the primary by choice
docker compose exec db patronictl reinit meal db3       # copy a broken standby again
```

Every long-running container has `restart: unless-stopped`: Docker starts it again after a
crash or a reboot, but not after you stopped it yourself.

### Monitoring

To see how the app is doing (response times, errors, waiting for the database, CPU of
each copy, how often the cache helps), start Prometheus and Grafana next to it:

```bash
docker compose --profile monitoring up -d
```

Then open http://localhost:3000. No sign-in; only this computer can open it.

- Every copy counts for itself and shows its numbers at `/metrics`
  (`app/core/metrics.py`). Prometheus reads them every 5 seconds and keeps 15 days;
  nginx does not let visitors open that page.
- The dashboard is `monitoring/grafana/dashboards/app.json`. Change the file and
  Grafana shows it within seconds.
- To stop only these two: `docker compose --profile monitoring stop prometheus grafana`.

### Without Docker

Needs `DATABASE_URL` set, e.g. in `.env`:

```bash
uv run uvicorn app.main:create_app --factory --reload
```

`app/main.py` exposes an app factory (`create_app`), not a module-level `app`,
so point uvicorn at `app.main:create_app` (not `app.main:app`) and pass
`--factory` to say so explicitly. `tests/test_container_entrypoint.py` checks
that the Dockerfile's `CMD` stays in sync with this.

### On the internet, for a demo (Tailscale Funnel)

[Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel) gives the app
running on your computer a public https address. It works as long as the computer is on, awake and connected.

1. Install [Tailscale](https://tailscale.com/download) and sign in.
2. In `.env`:

   ```
   APP_ENV=prod
   APP_BIND=127.0.0.1
   APP_URL=https://<computer>.<tailnet>.ts.net
   PAYMENT_PROVIDER=linepay,stripe
   ```

   `APP_URL` is the address Funnel shows in step 4; reset links in emails use it. With
   the LINE Pay sandbox and Stripe's test keys nobody is really charged, in `prod` either.
   `MAIL_SMTP_HOST` and `MAIL_SMTP_PASSWORD` must be filled in: in `prod` a sign-up code
   that could not be emailed is not shown anywhere else. `DEMO_PASSWORD` protects the admin
   account from the whole internet, so make it a good one. It only counts for accounts that
   the first start creates; change the password of existing ones in the app.
3. `docker compose up --build -d`
4. `tailscale funnel --bg 8001`. The first time it prints a link where you allow Funnel.
   Use 8001, not 8000: only there does the app learn each visitor's own address, and
   without it everybody shares one limit on wrong passwords. To stop:
   `tailscale funnel reset`.
5. For Apple Pay: in the Stripe dashboard's test mode, add the address (without `https://`) under
   Settings, Payment method domains. The other ways to pay work without this.

## Database and data

With Docker this happens by itself (see Running). Without Docker, apply the
migrations, then load the NTHU campus vendors and menus plus the demo accounts
(`staff` for 炭烤小姐, and `admin`). There is no demo student account: students
sign up in the app.

```bash
uv run alembic upgrade head
uv run python -m scripts.seed_demo --password <password for the demo accounts>
```

The seed can also be run by hand in the container, e.g. to load the demo data
into a database that already has other vendors:
`docker compose exec app python -m scripts.seed_demo --password <password>`.

- The migrations also upgrade a database that already has menu items and
  orders: no need to wipe it (`docker compose down -v`) first.
- The vendors and menus are in `scripts/nthu_menu.json` (real stalls in Fengyun
  Hall, Shuimu Center and the Snack Bar; its `_comment` says where the data came
  from). Groups of options that many dishes share are listed once in
  `option_sets`, and the dishes name them. Running the seed again updates existing vendors and items to match the
  file. Add `--close-others` to stop older vendors that are not in the file
  (such as the earlier sample vendors) from taking orders; nothing is deleted.
- Staff accounts belong to one vendor (`users.vendor_id`) and only see and change
  that vendor's orders, menu and "accepting orders" switch
  (`PATCH /api/vendors/{id}`). Platform admins can see every vendor's orders but
  not change them. The seed links the demo `staff` account to 炭烤小姐
  (`DEMO_STAFF_VENDOR` in `scripts/seed_demo.py`).
- A vendor that is not accepting orders (`is_accepting_orders = false`) cannot
  receive new orders (409).
- The app shows vendors, menus, add-ons and orders from the database only.
  `frontend/js/mock/data.json` is a separate copy used for the first-login
  tutorial (practice orders never reach the database) and for opening the
  frontend without a backend.
- Each vendor has an `area` (`fengyun`, `shuimu`, `snack` or `other`; the home
  page tabs) and a `cover_image_url`. Each menu item has a description,
  `prep_minutes` and `option_groups` (add-ons such as rice amount or toppings).
  Orders keep the add-ons and note the customer picked, and the price includes
  the add-ons.
- Menu items also have `dietary_tags`, set by the vendor in the menu editor:
  `vegan`, `vegetarian`, `spicy`, and the allergens `peanut`, `tree_nut`,
  `milk`, `egg`, `gluten`, `soy`, `fish`, `shellfish`, `sesame`. The API
  rejects a vegan item that contains milk, egg, fish or shellfish, and a
  vegetarian item that contains fish or shellfish. Customers see the tags on
  the menu and can filter a vendor's menu by them. An empty list means nothing
  is marked, not that the item is free of allergens. Re-running the seed keeps
  the tags.
- Group orders (`/api/groups`, `frontend/js/pages/group.js`): a student starts a
  group at a stall and shares its 6-character code or link; friends join with it
  and each add their own food. The host checks out once, which places one ordinary
  order in the host's name with every line marked with the member it is for
  (`order_items.for_name`, shown on the vendor's board). The group page then shows
  what each member owes the host, and the host can tick who has paid back. Paying
  each other back happens outside the app. Up to 12 people per group.
- The vendor's report (`GET /api/vendors/me/report`, `app/reports`) is added up by
  Postgres. Days and half hours are in Taiwan time. Orders whose customer left without
  paying count neither as sales nor as cancelled.
- "Reorder" on a past order adds its items to the cart again with today's
  prices and options and the original notes; items that are sold out or gone
  are skipped and the customer is told which ones.
- Photos uploaded in the app (`POST /api/uploads`, staff and admins) are saved
  in `uploads/` (a Docker volume) and served at `/uploads/...`. The student pages
  show only uploaded photos; a dish without one has an empty frame (the drawings in
  `frontend/img/` count as "no photo yet").

## The panda

Every student raises a panda with the meals they pick up (`app/pet`,
`frontend/js/pages/pet.js`). All its rules are at the top of `app/pet/service.py`:

- Every picked-up dish leaves food in the bag: rice, noodles or tea, one portion per
  NT$50 (rounded, at least one). The kind is worked out from the dish's name and
  category (`app/menu/food.py`), so vendors have nothing to set. In a group order
  everyone gets the food of their own dishes.
- 256 portions raise a panda: 8 meals a week, 2 portions each, for 16 weeks. It eats at
  most 16 portions a week, so a semester cannot be skipped; what is left in the bag
  stays there.
- It becomes a cub at 20%, a teenager at 50% and an adult at 80%, and then takes the form
  of what it ate most. At 100% it moves to the garden and a new one can start.
- Feeding is dragging: hold a food and drop it on the panda, or flick it towards the
  panda. Tapping a food feeds it too, so it also works with a keyboard. The panda reacts
  when it is tapped (head, belly, feet) or stroked. That is only for fun: nothing is
  stored and it does not grow from it (`frontend/js/petplay.js`).
- To change the pace, edit `WEEKS`, `MEALS_A_WEEK` and `PORTIONS_A_MEAL` in
  `app/pet/service.py`; the app gets the goal from the API. The price rule
  (`portions`) is also in `frontend/js/pet.js`, because the page of a dish shows what it
  gives before it is ordered.

| | |
|---|---|
| `GET /api/pet` | the panda, the food bag, the garden |
| `POST /api/pet` | adopt one, or start the next when the current one is grown up |
| `PATCH /api/pet` | rename it |
| `POST /api/pet/feed` | give it one portion of `rice`, `noodle` or `tea` |

Only the pandas are stored (table `pets`). The food bag has no table: it is everything
the student's picked-up orders gave, minus what their pandas ate, so it can never drift
away from the orders.

## Demo: opening a new vendor

1. Sign in as `admin` → 餐廳管理 → 新增店家. Enter the store (names, area,
   location) and a **temporary** login (login ID and password), plus the
   vendor's own email and phone. The email is where "forgot password" links go.
2. Sign out, sign in with the temporary login. The vendor first picks its own
   login ID and password ("Set up your account"), then lands on its order
   board (with a short tutorial that uses practice orders). The temporary login
   ID stops working; the chosen one can never be changed.
3. 菜單管理 → 新增品項: names, category, price, prep time, description and
   photo, in Chinese and English. The item appears on the customer side right
   away; 店家設定 changes the store details and photos, and has a "Change
   password" button.

## Signing up

Customers sign up in two steps, so the email address is known to be theirs:

1. `POST /api/auth/register/send-code` with `{"email": ...}` emails a 6-digit
   code ("感謝您註冊 NTHU 點餐系統，以下是您的驗證碼：" with the code large and
   bold). 409 if the address already has an account, 429 if a code went out to
   it less than a minute ago.
2. `POST /api/auth/register` with the account details plus `email_code`. The
   code works once, for 10 minutes, and stops working after 5 wrong tries (then
   send a new one). Sending a new code makes the older one stop working.

The email is sent the same way as the password reset links below (without
`MAIL_SMTP_HOST`, development prints it in the server log). Vendor staff
accounts made by an admin, and the seed script's demo accounts, skip this.

## Passwords

- **Wrong passwords are limited** (`app/auth/limits.py`): 10 tries at one account
  within 5 minutes, and 300 wrong passwords in total, both per network address. After
  that signing in answers 429 until the 5 minutes are over; the link from "forgot
  password" still works. Counted in Redis, so while Redis is down there is no limit.
- **Checking a password** is slow on purpose. Signing in does it without holding one of
  the database's turns, at most 2 at a time per copy of the app (`PASSWORD_CHECKS` in
  `app/auth/security.py`), so a rush of sign-ins does not hold up orders.
- **Staying signed in:** a student's login lasts 7 days and is renewed whenever they use
  the app, so only someone away for a week signs in again. The answer to a request then
  carries a new token in `X-Renewed-Token`, at most once a day. Staff and admins sign in
  again every 24 hours. Both are settings in `app/core/config.py`.
- **Change password** (signed in): customers on their profile page, vendors
  under 店家設定, admins at the top of the page. Every other device is signed
  out.
- **Forgot password** (on the sign-in page, for every account): enter the login
  ID or email, and a link is emailed to the account's email. It works once,
  for 30 minutes; using it signs the user in and out
  everywhere else. The page answers the same whether or not the account exists,
  and sends at most one email per account per minute.
- Sending email: emails go out from the project's Gmail account,
  `nthu.mealorder@gmail.com` (the `MAIL_*` lines in `.env.example`). Put that
  account's [app password](https://myaccount.google.com/apppasswords) in
  `MAIL_SMTP_PASSWORD` in your `.env` (ask the team; never commit it).
  Without it, in development the email is printed in the server log instead:
  `docker compose logs app | grep -A 20 "Email not sent"`, then open the link.
- Links in the email point at `APP_URL` (default `http://localhost:8000`). For a
  demo over the local network, set it to the address the other computers open,
  e.g. `APP_URL=http://192.168.1.23:8000`.

## The ordering assistant

The "AI" tab (`app/assistant`) needs a key. Paste one in `ASSISTANT_API_KEY` in `.env` and
start the app again (`docker compose up -d --build`). It works in Docker and on a server.
The key can be from either of these; the app finds out which:

- **Gemini**: from https://aistudio.google.com. Free without billing, but then Google may
  use what people write to improve its products and people may read it, and only so many
  questions a minute are allowed. So use a free key only for a demo with made-up accounts.
  Google's terms also do not allow apps that people under 18 are likely to use.
- **Claude**: from https://platform.claude.com. Every message costs the key's owner money.

Never commit the key, and set a spending limit where it comes from. One account can send
60 messages an hour (`ASSISTANT_HOURLY_LIMIT`; counted in Redis, so there is no limit
without it).

Without a key the tab says that it is not connected yet, and `ASSISTANT_PROVIDER=off` turns
it off even with one. When a key is wrong or used up, the assistant says it cannot answer,
and `docker compose logs app | grep -i assistant` says why. Without a key and without
Docker, `ASSISTANT_PROVIDER=claude_cli` uses the `claude` command signed in on your own
computer, for trying it yourself.

`uv run python -m scripts.assistant_eval --provider auto` asks the real model about 100
questions, checks the answers and shows the tokens used (with the key, so it can cost money).
The instructions in `app/assistant/prompt.py` were written with Claude; run this before
relying on another model.

## Payments

The pay button goes through the backend's payments module (`app/payments`).
`PAYMENT_PROVIDER` in `.env` picks the provider:

- `mock` (default): the backend's own checkout page with "success / fail"
  buttons. No account needed. Anyone can press "success", so with `APP_ENV=prod` the app
  does not start with it, unless `PAYMENT_MOCK_IN_PROD=true` (only for a demo).
- `linepay`: the LINE Pay **sandbox** (no real money).
  1. Create a sandbox channel at
     https://pay.line.me/tw/developers/techsupport/sandbox/creation; LINE Pay
     emails a Channel ID and Channel Secret.
  2. In `.env`: `PAYMENT_PROVIDER=linepay`, `PAYMENT_LINEPAY_CHANNEL_ID=...`,
     `PAYMENT_LINEPAY_CHANNEL_SECRET=...`, then restart the app
     (`docker compose up --build`).
  3. Pay with "LINE Pay": the browser goes to LINE Pay's sandbox page, and
     after approving it comes back to `/api/payments/linepay/confirm`, where
     the server asks LINE Pay to confirm the charge and then shows the pickup
     pass. Works on localhost: LINE Pay only redirects the browser, it does not
     call our server.

- `stripe`: Stripe's **test environment**: Apple Pay on our own page, without leaving the site
  (`app/payments/stripe.py`, `frontend/js/pages/card.js`). No real money.
  1. In `.env`: `PAYMENT_PROVIDER=linepay,stripe`, plus `PAYMENT_STRIPE_PUBLISHABLE_KEY` and
     `PAYMENT_STRIPE_SECRET_KEY` from the Stripe dashboard's test mode, then restart the
     app. It refuses to start with live keys.
  2. Apple Pay is listed in Safari and in browsers on iPhone and iPad, when the site has a
     public https address that is registered in the dashboard (Payment method domains) and
     the device has a card in Wallet. It cannot be tested on localhost. Everybody else pays
     with LINE Pay, so keep `linepay` on too.
  3. The app gets a one-time token from Stripe, reserves the money, checks that the order is
     still waiting, and only then charges, so a cancelled or expired order is never charged.
  4. Stripe takes at least US$0.50, so orders under about NT$17 cannot be paid this way.
  5. Typing in a card number is no longer offered. Older orders paid that way still show and
     can still be refunded.

Several can be on together: `PAYMENT_PROVIDER=linepay,stripe`. Each payment
remembers how it was made (`payments.method`), so refunds go to the right provider. Keep
a provider's keys in `.env` after turning it off, or its old orders cannot be refunded.

Every order is paid online; there is no paying at pickup. The vendor's board has three
columns: paid (not accepted yet), accepted (preparing) and ready. Unpaid orders stay off
the board, and accepting one is refused (409). An order of only free items is refused
too (400), because it could never be paid.

Older orders may have been paid at pickup or through ECPay, which the app used to have.
They still show up in the history and the reports. One paid through ECPay can no longer be
cancelled, because the app cannot refund it.

An order can book a pickup time: send `pickup_time` (with a timezone) in
`POST /api/orders`; leave it out for "as soon as possible". It must be on a
15-minute mark, at least 30 minutes from now and at most 24 hours ahead
(`app/orders/pickup.py`). Orders return `pickup_time` (null = as soon as
possible), so the vendor's board shows it.

An order that is not paid within 20 minutes is cancelled by the worker (see
"Several copies of the app").

`POST /api/orders` takes an optional `Idempotency-Key` header (16-64 random
letters and digits). When the answer gets lost and the customer taps "place
order" again, the app sends the same key, and the backend returns the order the
first try made instead of making a second one. The key is new once the cart or
pickup time changes, after paying, or after 10 minutes (`cart.orderKey` in
`frontend/js/store.js`). A cancelled order's key can be used again.

## Tests

GitHub runs these on every pull request (`.github/workflows/ci.yml`):

```bash
uv run ruff check .
uv run mypy .
uv run alembic upgrade head && uv run alembic check
uv run pytest -q
```

They need a PostgreSQL database in `DATABASE_URL`. For the lunch-rush test, see
[loadtest/README.md](loadtest/README.md).

## Looking at the database

The database runs in the `db`, `db2` and `db3` containers (Postgres, user/database from
`.env`), all with the same data. Only the primary, normally `db`, accepts changes:
`docker compose exec db patronictl list` shows which one it is.

- From the terminal:
  `docker compose exec db psql -U meal -d meal`, then e.g. `\dt` (tables),
  `select id, name_zh, area from vendors;`, `\q` to quit.
- With a GUI (TablePlus, DBeaver, pgAdmin, or the VS Code PostgreSQL
  extension): host `localhost`, port `5433` (`5435` for `db2`, `5436` for `db3`), user and database `meal`, and the
  `POSTGRES_PASSWORD` from `.env`.
- Through the API: http://127.0.0.1:8000/docs lists every endpoint and can
  call them.
