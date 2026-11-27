# WanderLust — Project Documentation Hub

> **WanderLust** is a full-stack property rental and booking platform built with Node.js, Express 5, EJS, Neon PostgreSQL, Sequelize, Passport.js, and Razorpay (Test Mode). It enables guests to explore approved stays and book reservations, verified hosts to publish and manage accommodations, and a designated Super Admin to govern hosts, users, and listings.

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Copy and configure environment variables
cp .env.example .env
# Fill in DB_URL, SESSION_SECRET, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, SUPER_ADMIN_EMAIL

# 3. Apply safe, reversible PostgreSQL migrations (migrations/runner.js)
npm run migrate

# 4. Provision the designated Super Admin account
npm run admin:bootstrap

# 5. Start development server
npm run dev
# → http://localhost:8080
```

---

## Technology Badges

| Layer | Technology (Actual `package.json` & Source) |
|---|---|
| Runtime | Node.js (CommonJS, CI tested on 18.x / 20.x / 22.x) |
| Framework | Express `^5.2.1` |
| Templating | EJS `^4.0.1` + `ejs-mate` `^4.0.0` |
| Styling & Icons | Bootstrap `5.3.3` (CDN) + Font Awesome `6.6.0` (CDN) + Custom CSS (`public/css/styles.css`) |
| Database | Neon PostgreSQL (serverless cloud PostgreSQL) via `pg` `^8.23.1` |
| ORM | Sequelize `^6.37.8` |
| Authentication | `passport` `^0.7.0` + `passport-local` `^1.0.0` + `bcryptjs` `^3.0.3` |
| Sessions | `express-session` `^1.19.0` + `connect-pg-simple` `^10.0.0` |
| Security & Validation | `helmet` `^8.3.0`, `express-rate-limit` `^8.7.1`, `joi` `^18.1.1` |
| Payments | `razorpay` `^2.9.8` (enforced Test Mode `rzp_test_*`, INR) |
| Uploads & Storage | `multer` `^2.4.0` + local disk driver (`utils/objectStorage.js`) |

---

## Documentation Index

| # | File | Contents |
|---|---|---|
| — | **README.md** | This file — quick start and index |
| 01 | [01_PROJECT_OVERVIEW.md](./01_PROJECT_OVERVIEW.md) | Problem, solution, objectives, implemented vs unimplemented scope |
| 02 | [02_TECH_STACK_AND_LIBRARIES.md](./02_TECH_STACK_AND_LIBRARIES.md) | Every active and legacy dependency explained accurately |
| 03 | [03_ARCHITECTURE.md](./03_ARCHITECTURE.md) | System architecture, 4 layouts, and request flow diagrams |
| 04 | [04_USER_ROLES_AND_PERMISSIONS.md](./04_USER_ROLES_AND_PERMISSIONS.md) | Actual RBAC permission matrix and middleware gates |
| 05 | [05_APPLICATION_WORKFLOWS.md](./05_APPLICATION_WORKFLOWS.md) | 7 end-to-end workflows mapped directly to routes & controllers |
| 06 | [06_DATABASE_DESIGN.md](./06_DATABASE_DESIGN.md) | Tables, columns, triggers, ER diagram, and migrations |
| 07 | [07_FOLDER_AND_FILE_STRUCTURE.md](./07_FOLDER_AND_FILE_STRUCTURE.md) | Complete actual directory tree + file purposes |
| 08 | [08_API_AND_ROUTES.md](./08_API_AND_ROUTES.md) | Every HTTP endpoint verified against `routes/*.js` |
| 09 | [09_CODE_EXPLANATION.md](./09_CODE_EXPLANATION.md) | 19 verbatim code snippets from the codebase explained |
| 10 | [10_SECURITY_ARCHITECTURE.md](./10_SECURITY_ARCHITECTURE.md) | Security layers, DB triggers, and documented gaps |
| 11 | [11_TESTING_AND_DEPLOYMENT.md](./11_TESTING_AND_DEPLOYMENT.md) | Unit & integration tests, CI workflow, scripts, and env variables |
| 12 | [12_PROJECT_LIMITATIONS_AND_FUTURE_SCOPE.md](./12_PROJECT_LIMITATIONS_AND_FUTURE_SCOPE.md) | Verified implemented vs partial vs missing features |
| 13 | [13_PROJECT_PRESENTATION_GUIDE.md](./13_PROJECT_PRESENTATION_GUIDE.md) | Elevator pitches, accurate walkthroughs, and 25+ interview Q&A |

---

## Current Status Summary

- **Implemented:** Email/password auth with session regeneration, role-based access (`GUEST`, `HOST`, `SUPER_ADMIN`), 4 dedicated layouts, host document verification (`storage/verifications/` private streaming), profile avatar uploads (`storage/avatars/`), property listing CRUD, Razorpay Test Mode order/verify/webhook/invoice flow, PostgreSQL overlap & listing-ownership triggers, reviews with host replies, wishlists, messages, in-app notifications, and shared travel background video (`public/videos/travel-map-bg.mp4`).
- **Partially Implemented:** Password reset generates/stores SHA-256 reset tokens (`30`-minute expiry) but has **no email sending integration**; host-created listings default to `PENDING` and admin can delete listings (`POST /admin/listings/:listingId/delete`), but there is **no dedicated admin approve-listing route**; Razorpay cancellation updates booking/payment status to `REFUNDED`/`CANCELLED` without calling a Razorpay refund API; `utils/objectStorage.js` is modular (`STORAGE_DRIVER`) but only implements `LocalDiskStorageDriver`.
- **Not Implemented / Intentionally Removed:** Interactive maps & geocoding (intentionally removed; routes do not exist), SMTP email service, `csurf`/CSRF token middleware, and Multer file upload on property listings (listings use URL strings or default photo fallback).

> **Database Safety Note:** WanderLust shares its Neon PostgreSQL `public` schema with unrelated tables from another application. Never run `sequelize.sync({ force: true })`, `DROP TABLE`, or `TRUNCATE`. Always manage schema via `npm run migrate` (`migrations/runner.js`).
