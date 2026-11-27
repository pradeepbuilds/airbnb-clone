# 11 — Testing, CI/CD, Scripts, and Deployment

## Automated Test Suite

WanderLust uses **Node.js's built-in test runner** (`node --test`) across 8 test files (4 offline unit test files + 4 live integration test files).

### Offline Unit Tests (`npm test` → `node --test tests/*.test.js`)

Verified directly during this documentation check: **`28` tests, `28` passed, `0` failed** (`2333 ms`), requiring **no live Neon database or live Razorpay API call**.

| File | Coverage |
|---|---|
| `tests/app.test.js` | `MemoryCache` TTL set/get & `flushPrefix`; `listingSchema`, `reviewSchema`, and `bookingSchema` validation. |
| `tests/phase1.auth.test.js` | Role escalation denial in `signupSchema` & `profileUpdateSchema`; `hostVerificationSchema` & `resetPasswordSchema`; RBAC middlewares (`isSuperAdminUser`, `isHost`, `isAdmin`, `resolvePostLoginPath`); PNG/PDF/spoofed magic-byte checks. |
| `tests/phase3.avatar.test.js` | JPG/PNG/WebP magic-byte acceptance (`<= 5 MB`), PDF/SVG/oversized avatar rejection, and storage path-traversal protection (`../../etc/passwd`). |
| `tests/phase5.razorpay.test.js` | Blocks `rzp_live_*` keys, verifies timing-safe checkout & webhook HMAC signatures, and exercises 8 mocked Razorpay edge cases (happy path, invalid signature, failed payment, checkout cancel, duplicate callback, missing/live creds `503`, conflict at create/verify `409`, DB update error `500`, and webhook signature/duplicate idempotency). |

### Live Integration Tests (Require Running Neon DB + Test Keys)

> These integration files were present in `tests/` and inspected, though **not executed** during this read-only documentation pass.

| File | Scope | How to Run Manually |
|---|---|---|
| `tests/phase1.integration.js` | Full HTTP signup/login, host verification upload/approval flow against Neon DB | `node --test tests/phase1.integration.js` |
| `tests/phase2.integration.js` | Role-based layouts, cross-role isolation, shared travel background video rendering | `node --test tests/phase2.integration.js` |
| `tests/phase3.integration.js` | Avatar upload, replacement cleanup, deletion, private verification folder protection | `node --test tests/phase3.integration.js` |
| `tests/phase5.integration.js` | Full Razorpay payment lifecycle with test client + Neon trigger overlap test + `/api/geocode` `404` check | `node --test tests/phase5.integration.js` |

---

## GitHub Actions CI Pipeline (`.github/workflows/ci.yml`)

The repository includes an automated CI workflow running on pushes and pull requests to `main` / `master`:
- Spins up a `postgres:15` Docker service container (`wanderlust_test`).
- Runs matrix builds across **Node.js `18.x`, `20.x`, and `22.x`**.
- Executes `npm ci` and `npm test` with `NODE_ENV=test`.

---

## NPM Scripts (`package.json`)

| Script | Command Executed | Purpose |
|---|---|---|
| `npm start` | `node index.js` | Start HTTP server in standard/production mode |
| `npm run dev` | `node --watch index.js` | Start server with Node's native file watcher |
| `npm test` | `node --test tests/*.test.js` | Run all offline unit tests |
| `npm run migrate` | `node migrations/runner.js up` | Apply pending migrations tracked in `"wanderlust_migrations"` |
| `npm run migrate:down` | `node migrations/runner.js down` | Roll back the latest applied migration |
| `npm run backup` | `node scripts/backupTables.js` | Snapshot core WanderLust tables to `backups/wanderlust-backup-*.json` |
| `npm run admin:bootstrap` | `node scripts/bootstrapAdmin.js` | Provision/verify single `SUPER_ADMIN` user (`--set-password` for interactive prompt) |
| `npm run seed` | `node init/app.js` | Runs `migrateUp()` safely (demo account seeding disabled) |

---

## Environment Variables (Variable Names Only — Never Expose Values)

| Variable | Required | Used In | Purpose |
|---|---|---|---|
| `DB_URL` | ✅ Yes | `index.js`, `models/db.js`, `migrations/` | Neon PostgreSQL connection URI (`postgresql://...`) |
| `SESSION_SECRET` | ✅ Yes (`>= 32` chars in prod) | `index.js` | Express session signing secret |
| `SUPER_ADMIN_EMAIL` | ✅ Yes | `middleware.js`, `migrations/001`, `scripts/bootstrapAdmin.js`, `controllers/` | Designated email allowed `SUPER_ADMIN` privileges |
| `SUPER_ADMIN_INITIAL_PASSWORD` | Bootstrap optional | `scripts/bootstrapAdmin.js` | Optional password when creating Super Admin non-interactively |
| `RAZORPAY_KEY_ID` | ✅ For payments | `utils/razorpayClient.js` | Must begin with `rzp_test_` (live keys blocked) |
| `RAZORPAY_KEY_SECRET` | ✅ For payments | `utils/razorpayClient.js` | Used for SDK auth & checkout HMAC-SHA256 verification |
| `RAZORPAY_WEBHOOK_SECRET` | Recommended | `utils/razorpayClient.js`, `controllers/payments.js` | Verifies `x-razorpay-signature` on webhooks (`503` if unset) |
| `STORAGE_DRIVER` | Optional | `utils/objectStorage.js` | Defaults to `"local"` |
| `NODE_ENV` | Optional | `index.js`, `models/db.js` | `"development"`, `"production"` (forces HTTPS cookie & strict secret check), or `"test"` |
| `PORT` | Optional | `index.js` | HTTP server port (defaults to `8080`) |

> Note: `.env.example` also lists legacy placeholder keys (`CLOUD_NAME`, `CLOUD_API_KEY`, `CLOUD_API_SECRET`, `NOMINATIM_USER_AGENT`), which are not consumed by active application code (`LocalDiskStorageDriver` is used and geocoding was removed).

---

## Health Monitoring & Database Operations

- **Health Check:** `GET /health` tests `sequelize.authenticate()` and returns JSON: `{ status: "healthy", uptime, database, dialect: "postgresql", timestamp }`.
- **Graceful Shutdown:** `index.js` catches `SIGTERM` and `SIGINT`, closing the HTTP server and `sequelize.close()` cleanly.
- **Database Safety:** Never run `sequelize.sync({ force: true })`, `DROP TABLE`, or `TRUNCATE`; take a snapshot with `npm run backup` prior to schema changes and use `npm run migrate` / `npm run migrate:down`.
