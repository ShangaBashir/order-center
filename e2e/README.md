# Order Center end-to-end tests

A repeatable browser test suite that uses the website the way the admin and the customers do,
to run on merged fixes **before deploying**. It uses [Playwright](https://playwright.dev) with the
installed Google Chrome.

## Run it

```bash
e2e/run.sh                      # test the checkout this e2e folder lives in
e2e/run.sh /path/to/checkout    # test another checkout, e.g. the integration worktree
e2e/run.sh /path/to/checkout -g "Customer"   # extra args go to `playwright test`
```

One command does everything:

1. Copies `backend/` and `frontend/` of the checkout to a temporary work folder (without
   `node_modules`, `dist`, `.env` files and the dev demo `backend/data`, like the Docker images)
   and builds them there: backend with `tsc`, frontend with `VITE_API_URL=/api vite build`.
   **Nothing is built or written inside the checkout.**
2. Starts a throwaway **in-memory MongoDB** (mongodb-memory-server). It is deleted when the run ends.
3. Starts the backend production-like: `NODE_ENV=production`, `JWT_SECRET=test-secret-123`,
   `ADMIN_EMAIL=admin@test.local`, `ADMIN_PASSWORD=AdminPass123`, a random free port, and all
   SMTP settings removed (no real emails are sent).
4. Serves `frontend/dist` with `/api` proxied the way `frontend/nginx.conf` does it
   (20 MB body limit, server-sent events unbuffered, single-page-app fallback).
5. Runs the tests (one worker, one headless Chrome), then stops every process it started, also on
   failure or Ctrl-C.

Settings (environment variables): `E2E_WORK_DIR` (work folder, default a new temp folder),
`E2E_KEEP_WORK=1` (keep the build copy), `CHROME_PATH` (Chrome binary). The first run installs the
e2e dependencies (`npm install` in `e2e/`).

Results: the `list` output in the terminal, plus `<work dir>/report/results.json`, an HTML report in
`<work dir>/report/html` (`npx playwright show-report <dir>`), and traces and screenshots of failed
tests in `<work dir>/report/artifacts`. The work dir is printed at the start and the end.

## Safety

- The tests only ever use the in-memory database of the run. Data is created through the API with
  the admin token of the test backend.
- `playwright.config.ts` and `run.sh` refuse to run against any URL containing `ordercenteriq.com`,
  and every browser context blocks requests to that domain.
- Each test sends its own fake client IP (`CF-Connecting-IP`) so the backend's per-IP rate limits
  (logins, sign-ups, Customer ID links) do not block later tests.

## What is covered

Every test also fails on unexpected browser console errors, uncaught page errors, failed
same-origin requests and 5xx answers (`tests/support/fixtures.ts`). Tests that expect a refusal
allow only the specific 4xx they expect.

| Area | Test |
| --- | --- |
| Admin | login with the right password; login with a wrong password |
| Admin | create a customer (short phone refused, Customer ID assigned, stored once) |
| Admin | create an order with a photo link; with an uploaded 5 MB JPEG |
| Admin | order list after reload, order stored exactly once (checked through the API) |
| Admin | edit an order: every field, reload, still changed (screen and API) |
| Admin | attach an order to a customer by Customer ID in Edit Order |
| Admin | status Purchased > Received in Warehouse > Dispatched from Warehouse > Arrived > Done, and Canceled, with history entries |
| Admin | edit a customer's phone, reload, still changed |
| Admin | delete an order (two confirmations), gone after reload |
| Admin | website content save shows on the public page; reset restores defaults |
| Admin | backup download contains the new order and customer |
| Admin | logout |
| Customer | sign up; login and logout |
| Customer | link a Customer ID (a stranger's ID refused, own ID accepted; if the flow becomes an admin-approval request the test is marked `fixme`) |
| Customer | My Orders shows only own orders (screen and API) |
| Customer | progress stepper shows the right step for each status |
| Customer | no IQD on customer views of USD orders |
| Customer | track own order |
| Customer | tracking another customer's order refused on screen and by `/api/orders`, `/api/orders/:id`, `/api/tracking/:id` |
| Customer | add an order by Order ID |
| Customer | edit own name and phone in My Account, reload, still saved |
| Customer | forgot password shows a clear message |
| Customer | language switch en / ckb / ar sets RTL for ckb and ar |
| Customer | at 390x844 every main page has no horizontal overflow (English and Kurdish) |
| Fixes | Edit Order with a failing photo load: Save blocked with Retry, the uploaded photo is never erased (screen and API, `removePhoto` only clears it) |
| Fixes | an unattached order with the customer's phone counts for the customer (orders, total spent without Canceled) and blocks deleting it |
| Fixes | orders search by Customer ID; expired customer session stays on the homepage, asks to sign in on My Account |
| Fixes | dashboard: a slow full-order load does not reopen details or reset typed Edit input; a link without https:// opens |
| Security | every admin route: 401 without a token, 403 with a standard-user and a verified-customer token, nothing changed |
| Security | the demo token `demo_admin_jwt_token`, a token signed with the dev default secret, and an unsigned token are refused |
| Security | sign-up with a reserved admin email is refused (API and form) |
| Skeletons | with an API answer held back, each loading screen shows its skeleton (`data-skeleton`) and no "0 orders" / empty text; after the answer the skeleton is gone and the content is there: admin orders, dashboard, settings, website content editor, order details / edit order photo; My Account, tracking, Home, Services, Offers, Products |
| Skeletons | screenshot tour (only with `E2E_SKELETON_SHOTS=<folder>`): every loading screen in its loading state and loaded, 390 and 1440 px, English and Kurdish |

## Layout

```
e2e/
  run.sh                 one-command runner
  playwright.config.ts   Chrome, one worker, production URL guard
  scripts/mongo.mjs      in-memory MongoDB
  scripts/serve.mjs      static site + /api proxy (nginx.conf behaviour)
  scripts/free-port.mjs  free port helper
  tests/support/         fixtures (console/network guard), API helper, UI helpers
  tests/admin.spec.ts
  tests/customer.spec.ts
  tests/security.spec.ts
  tests/fixes.spec.ts
  tests/skeletons.spec.ts
```

Locators prefer roles, visible text, placeholders and ids. Forms without `htmlFor` labels are
reached with `field(scope, 'Label text')`, which picks the first control after the label.
