# WanderLust — Property Rental & Booking Platform

WanderLust is a full-stack property rental and booking platform built with **Node.js, Express 5, EJS (`ejs-mate`), Bootstrap 5.3, Neon PostgreSQL (Sequelize 6), Passport.js, and Razorpay (Test Mode, INR)**.

> Full technical documentation lives in [docs/project-guide/README.md](./docs/project-guide/README.md).

---

## Key Features

- **Role-Based Access Control (RBAC):**
  - **Guest (`GUEST`):** Browse and search approved stays, reserve dates, complete Razorpay Test Mode checkout, download/print tax invoices, cancel pre-check-in reservations, write reviews, manage wishlists, and message hosts.
  - **Host (`HOST`):** Submit identity verification documents stored in private authenticated disk storage (`storage/verifications/`), and once approved by Super Admin, create and manage property listings, track bookings, and reply to reviews.
  - **Super Admin (`SUPER_ADMIN`):** Provisioned strictly via backend CLI (`npm run admin:bootstrap` / `npm run admin:set-password`) matching `SUPER_ADMIN_EMAIL`. Moderates host verifications (`AdminAuditLogs`), manages user roles (`GUEST` ↔ `HOST`), and moderates catalog listings.
- **Security Hardening:** `bcryptjs` (12 salt rounds), PostgreSQL-backed sessions (`connect-pg-simple`), session regeneration on login/signup, Helmet CSP & COOP (`same-origin-allow-popups`), auth/payment rate limiting, Joi schema validation, magic-byte upload checks, and PostgreSQL triggers preventing unapproved listing inserts and overlapping confirmed bookings.
- **Razorpay Test Mode Integration:** Enforces `rzp_test_*` keys only, computes totals server-side in INR paise, verifies checkout signatures with `crypto.timingSafeEqual` + `payments.fetch()`, and supports idempotent HMAC-verified webhooks.

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env
# Set DB_URL, SESSION_SECRET (32+ chars), SUPER_ADMIN_EMAIL, RAZORPAY_KEY_ID (rzp_test_*), RAZORPAY_KEY_SECRET

# 3. Run reversible database migrations
npm run migrate

# 4. Provision & set Super Admin password interactively
npm run admin:set-password

# 5. Start development or production server
npm run dev
# or: npm start
```

---

## Deployment Checklist

Set these environment variables on your cloud host (Render, Railway, etc.):

- `NODE_ENV=production`
- `DB_URL=<your Neon PostgreSQL connection string>`
- `SESSION_SECRET=<cryptographically strong 32+ char secret>`
- `SUPER_ADMIN_EMAIL=<your designated admin email>`
- `RAZORPAY_KEY_ID=<rzp_test_...>`
- `RAZORPAY_KEY_SECRET=<matching test secret>`
- `RAZORPAY_WEBHOOK_SECRET=<optional webhook signing secret>`
- `STORAGE_DRIVER=local`

Run `npm run migrate` once against your database before starting `npm start`.

---

## Automated Tests

```bash
# Run offline unit tests
npm test

# Run live Neon integration suites (requires DB_URL & Test Mode Razorpay keys)
node --test tests/phase1.integration.js
node --test tests/phase1.admin_login.integration.js
node --test tests/phase2.integration.js
node --test tests/phase3.integration.js
node --test tests/phase5.integration.js
```

---

## License

ISC License © 2026 Pradeep Sanap.
