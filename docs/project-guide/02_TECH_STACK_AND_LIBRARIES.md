# 02 — Technology Stack and Libraries

## Core Runtime & Web Framework

### Node.js (CommonJS)
- **Role:** Server-side JavaScript runtime (`"type": "commonjs"` in `package.json`).
- **Why selected:** Non-blocking I/O handles concurrent browsing, booking, and webhook requests cleanly while sharing JavaScript syntax with client scripts (`public/js/`). GitHub Actions CI (`.github/workflows/ci.yml`) tests Node.js `18.x`, `20.x`, and `22.x`.

### Express `^5.2.1`
- **Role:** Core HTTP server, routing, middleware pipeline, and static file delivery (`index.js`).
- **Why selected:** Minimal, mature Node.js framework with Express 5 support, paired with `utils/wrapAsync.js` to forward rejected async controller promises to the universal error handler.

### EJS `^4.0.1` + `ejs-mate` `^4.0.0`
- **Role:** Server-side HTML templating (`app.engine("ejs", ejsMate)`).
- **Why selected:** Renders complete pages directly from Express controllers without a separate frontend SPA build step, while `ejs-mate` provides `<% layout(...) %>` wrappers for the 4 role layouts (`boilerplate.ejs`, `auth.ejs`, `host.ejs`, `admin.ejs`).

### Bootstrap `5.3.3` & Font Awesome `6.6.0` (CDN)
- **Role:** Responsive grid, cards, forms, offcanvas drawers, and icons loaded in layout `<head>`/`<body>`, enhanced by custom design rules in `public/css/styles.css` and `Plus Jakarta Sans` from Google Fonts.

---

## Database & Persistence

| Package | Version | Actual Purpose in WanderLust |
|---|---|---|
| `pg` | `^8.23.1` | PostgreSQL wire driver powering Sequelize and `connect-pg-simple`. |
| `sequelize` | `^6.37.8` | ORM defining all 11 models, UUID keys, JSONB columns, transactions, and associations in `models/db.js`. |
| `connect-pg-simple` | `^10.0.0` | Stores Express sessions persistently in the PostgreSQL `"session"` table (`createTableIfMissing: true`). |

### Database: Neon PostgreSQL
- **Configuration:** Connected via `process.env.DB_URL` with SSL (`require: true, rejectUnauthorized: false`) when `NODE_ENV === "production"` or when `DB_URL` contains `neon.tech` / `sslmode=require`.
- **Shared Database Safety:** Because the Neon `public` schema is shared with unrelated application tables, WanderLust uses explicit custom SQL migrations in `migrations/` executed via `migrations/runner.js` and tracked in `"wanderlust_migrations"`.

---

## Active Backend Libraries (`package.json`)

| Library | Version | Purpose in Actual Source Code |
|---|---|---|
| `passport` | `^0.7.0` | Session serialization (`user.id`) & deserialization (`deserializeUser` excludes password/reset hashes and checks `accountStatus === "ACTIVE"`). |
| `passport-local` | `^1.0.0` | Email-first local strategy (`usernameField: "email"`, `passwordField: "password"`) calling `user.validPassword()`. |
| `bcryptjs` | `^3.0.3` | Password hashing at 12 salt rounds (`User.register`, password reset, `bootstrapAdmin.js`) and timing-safe comparison. |
| `express-session` | `^1.19.0` | Manages `wanderlust_sid` session cookie (`httpOnly`, `sameSite: "lax"`, `secure: isProduction`, 7-day `maxAge`). |
| `connect-flash` | `^0.1.1` | Stores one-time `success` and `error` banners (`req.flash()`) read into `res.locals` in `index.js`. |
| `helmet` | `^8.3.0` | Security headers & Content Security Policy allowlisting CDN assets, Google Fonts, Unsplash/Cloudinary image hosts, and Razorpay scripts/frames/endpoints. |
| `express-rate-limit` | `^8.7.1` | Caps `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/payments/razorpay/create-order`, and `/payments/razorpay/verify` at `60` requests per 15 minutes. |
| `joi` | `^18.1.1` | Server-side schema validation (`schema.js`) for listings, reviews, bookings, Razorpay orders/verification, signup, profile updates, host verification, and password resets. |
| `razorpay` | `^2.9.8` | Official Node SDK instantiated in `utils/razorpayClient.js` for `orders.create` and `payments.fetch`. |
| `multer` | `^2.4.0` | `multer.memoryStorage()` parses uploads in `routes/user.js` (single `avatar`, 5 MB) and `routes/host.js` (up to 4 `documents`, 10 MB each). |
| `method-override` | `^3.0.0` | Reads `_method` query/body override so HTML `<form>` submissions can invoke `PUT` and `DELETE` routes (e.g., listings, review deletion, avatar deletion). |
| `dotenv` | `^18.0.7` | Loads `.env` in non-production environments (`index.js`, `migrations/runner.js`, `scripts/*`). |

---

## Installed Legacy / Unused Dependencies (`package.json`)

> The packages below exist in `package.json` from an earlier MongoDB / Stripe stage of the repository. Searching the active codebase shows they are **not used** by any runtime route, controller, or model:

| Package | Version | Actual Status |
|---|---|---|
| `mongoose` | `^9.3.3` | Unused legacy MongoDB ODM (replaced by Sequelize + Neon PostgreSQL). |
| `connect-mongo` | `^6.0.0` | Unused MongoDB session store (replaced by `connect-pg-simple`). |
| `passport-local-mongoose` | `^9.0.1` | Unused Mongoose Passport plugin (replaced by `User.register` / `validPassword` in `models/db.js`). |
| `stripe` | `^23.0.0` | Unused payment SDK (replaced by `razorpay` Test Mode). |
| `flash` | `^1.1.0` | Unused duplicate flash package (`connect-flash` is what `index.js` requires). |

---

## End-to-End Request-Response Lifecycle (Booking & Payment Example)

1. **Guest selects stay & dates (`views/listings/show.ejs`):** Submitting the reservation card triggers `GET /bookings/listings/:id/checkout?checkIn=...&checkOut=...&guestCount=...` with cookie `wanderlust_sid`.
2. **Express Session & Passport (`index.js`):** `express-session` loads session data from PostgreSQL `"session"`; `passport.deserializeUser` populates `req.user`; global middleware injects `res.locals.currUser`, `isSuperAdmin`, `isApprovedHost`, and `unreadCount`.
3. **Checkout page controller (`controllers/bookings.js -> renderCheckout`):** Middleware `isLoggedIn` runs first. `renderCheckout` verifies the listing is `APPROVED`, validates dates and `maxGuests`, checks for overlapping `CONFIRMED` bookings, computes pricing breakdown, and renders `views/bookings/checkout.ejs`. (No `Booking` or `Payment` row is created yet.)
4. **Order creation (`public/js/checkout.js` → `POST /payments/razorpay/create-order`):** When the user clicks Pay, `checkout.js` sends JSON via `fetch()`. `paymentLimiter`, `isLoggedIn`, and `razorpayOrderSchema` run. `createRazorpayOrder` re-checks `CONFIRMED` overlaps, calls `rzp.orders.create()` in paise (`INR`), opens a Sequelize transaction creating a `Booking` (`status: "PENDING"`, `expiresAt: +30 min`) and `Payment` (`status: "CREATED"`), and returns `{ bookingId, orderId, amountPaise, keyId, prefill }`.
5. **Razorpay modal & verification (`POST /payments/razorpay/verify`):** On payment success, `checkout.js` posts `bookingId`, `razorpay_order_id`, `razorpay_payment_id`, and `razorpay_signature`. `verifyRazorpayPayment` verifies HMAC-SHA256 (`timingSafeHexEquals`), fetches the payment from Razorpay to verify `order_id`, `currency === "INR"`, captured/authorized state, and amount, then runs `confirmBookingAndPayment()` inside a locked transaction (`Transaction.LOCK.UPDATE`) to mark Booking `CONFIRMED`/`PAID`, Payment `CAPTURED`, and notify the host.
6. **Confirmation & Invoice:** Browser navigates to `/bookings/:id/confirmation` and can open `/payments/invoices/:id`.
