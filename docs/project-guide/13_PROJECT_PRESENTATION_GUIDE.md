# 13 — Project Presentation & Interview Guide

## 1. The 30-Second Elevator Pitch

> "WanderLust is a full-stack property rental and booking platform built with Node.js, Express 5, EJS, and Neon PostgreSQL using Sequelize. Guests search verified stays, reserve dates with two-layer double-booking prevention, and pay in INR through Razorpay Checkout in Test Mode with server-side HMAC-SHA256 verification. Hosts register separately, submit government ID documents stored in private server storage, and can list properties only after Super Admin approval."

---

## 2. The 2-Minute Demo Walkthrough (College / Viva)

> "WanderLust connects property owners, guests, and a platform administrator with strict backend isolation.
>
> On the backend, Express 5 handles routing and security middleware — Helmet Content Security Policy, `express-rate-limit` on authentication and payment endpoints, and `express-session` persisted in Neon PostgreSQL via `connect-pg-simple`. Authentication uses Passport LocalStrategy over lowercase email with `bcryptjs` (12 salt rounds), plus `req.session.regenerate()` on login and signup to prevent session fixation.
>
> There are three enforced roles: **Guests** browse approved listings, manage wishlists, message hosts, leave reviews, and book stays; **Hosts** submit identity documents verified by magic bytes (`JPG`, `PNG`, `WebP`, `PDF`) and saved in private `storage/verifications/`, where only the owner or Super Admin can stream them; and one designated **Super Admin** account provisioned via a CLI script (`scripts/bootstrapAdmin.js`) manages host approvals, roles, and moderation inside an isolated `/admin` console.
>
> For payments, direct unpaid bookings (`POST /bookings`) are disabled. Instead, checkout runs through `POST /payments/razorpay/create-order`, opens the Razorpay modal, verifies the returned `HMAC-SHA256` signature with `crypto.timingSafeEqual` and fetches the payment from Razorpay to verify amount and currency, then updates both `Booking` and `Payment` inside a locked Sequelize transaction guarded by a PostgreSQL overlap trigger."

---

## 3. The 5-Minute Architecture Deep Dive (Technical Interviews)

- **MVC + Middleware Pipeline (`index.js`, `routes/`, `middleware.js`, `controllers/`):** `index.js` configures security, session storage, Passport, media allowlisting (`/media/avatars` & `/media/listings` only), and mounts 8 thin routers. Every controller async handler is wrapped in `wrapAsync` so rejections flow cleanly to the universal JSON/EJS error handler.
- **Database Safety on Shared Neon PostgreSQL (`models/db.js`, `migrations/`):** Because Neon `public` shares space with unrelated application tables, WanderLust uses 6 numbered reversible SQL migrations (`migrations/runner.js`) tracked in `"wanderlust_migrations"`, UUID primary keys across all 11 models, and PostgreSQL triggers (`trg_enforce_approved_host_for_listings` and `trg_prevent_overlapping_confirmed_bookings`).
- **Checkout Concurrency & Edge Cases (`controllers/payments.js`):** Pending checkouts carry a 30-minute `expiresAt` without locking dates prematurely; availability checks check `CONFIRMED` reservations (`checkIn < endDate AND checkOut > startDate`) both before order creation and inside `confirmBookingAndPayment()` under `Transaction.LOCK.UPDATE`, backed by the PostgreSQL trigger and an idempotent `"PaymentWebhookEvents"` log (`eventId` UNIQUE).

---

## 4. Concrete Walkthroughs (Verified Against Code)

### Guest Booking Flow (Rahul Books a Stay)
1. Rahul clicks **Reserve** on `/listings/:id` (`views/listings/show.ejs`), sending `GET /bookings/listings/:id/checkout?checkIn=...&checkOut=...&guestCount=...`.
2. If unauthenticated, `isLoggedIn` saves `req.session.redirectUrl` and redirects to `/login`. Once authenticated, `bookings.renderCheckout` validates dates, guest capacity, and `CONFIRMED` overlaps, then renders `checkout.ejs` alongside `public/js/checkout.js`.
3. Rahul enters his name, phone, and email and clicks Pay. `checkout.js` calls `POST /payments/razorpay/create-order`. Server calculates nights × price + fees in paise, calls Razorpay `orders.create`, creates a `PENDING` Booking + `CREATED` Payment, and returns `orderId` and `keyId` (`rzp_test_*`).
4. Rahul completes Test Mode payment in Razorpay modal. `checkout.js` sends `razorpay_order_id`, `razorpay_payment_id`, and `razorpay_signature` to `POST /payments/razorpay/verify`.
5. Server validates HMAC with `timingSafeEqual`, fetches payment via Razorpay API to check INR + amount, atomically commits Booking (`CONFIRMED`/`PAID`) and Payment (`CAPTURED`), notifies the host in-app, and redirects Rahul to `/bookings/:id/confirmation` (with a link to `/payments/invoices/:id`).

### Host Onboarding Flow (Priya Verifies & Lists)
1. Priya signs up at `POST /signup` choosing `HOST`. `User.register()` hashes her password (12 rounds), sets `role: "HOST"`, `hostStatus: "PENDING"`, regenerates the session, and redirects her to `/host/verification`.
2. Priya submits her legal details, ID number (only `idNumberLast4` is kept), and scans via `POST /host/verification`. Multer holds up to 4 files (10 MB max) in memory, `validateUploadedFile` verifies actual magic bytes, `storageDriver` stores them in private `storage/verifications/`, and an in-app notification is dispatched to `SUPER_ADMIN_EMAIL`.
3. Super Admin logs into `/admin`, inspects Priya's documents via authenticated stream `/host/verification/documents/:verificationId/:docIndex`, and clicks Approve (`POST /admin/hosts/:userId/approve`).
4. Inside one transaction, Priya becomes `hostStatus: "APPROVED"`, `HostVerification` updates, `AdminAuditLog` records `HOST_APPROVED`, and Priya gets a notification. She can now enter `/host/dashboard` and publish listings via `POST /listings`.

---

## 5. Technical Interview Q&A (25+ Grounded Questions & Answers)

### Architecture & Design
1. **Why MVC with EJS instead of a React SPA?**  
   Server-side EJS + `ejs-mate` layouts keep authentication cookies, RBAC redirects, and SEO-friendly HTML rendering unified in one Express 5 process without duplicating validation/routing across a separate frontend build.
2. **How are the 4 roles' UIs separated?**  
   `views/layouts/` defines `boilerplate.ejs` (public/guest), `auth.ejs` (login/signup/verification without main navbar), `host.ejs` (approved host sidebar + mobile offcanvas), and `admin.ejs` (Super Admin sidebar + mobile offcanvas).
3. **Why does `package.json` still list `mongoose` and `stripe`?**  
   They are legacy dependencies from an earlier MongoDB/Stripe phase; active runtime routes use Sequelize + Neon PostgreSQL (`connect-pg-simple`) and `razorpay` Test Mode exclusively.
4. **How does the shared travel background video stay performant on mobile?**  
   `views/includes/travel-video-bg.ejs` loads `preload="metadata"` with `travel-map-poster.jpg`, and `public/js/script.js` pauses the video and enables static `.travel-video-fallback` when `max-width: 767.98px`, `prefers-reduced-motion: reduce`, `saveData`, or a load error occurs.

### Authentication & RBAC
5. **How do you hash passwords and prevent timing attacks during login?**  
   `bcryptjs` with cost factor `12` (`User.register`, `handleResetPassword`, `bootstrapAdmin.js`), verified via `bcrypt.compare` in `User.prototype.validPassword`.
6. **What is session fixation and where is it stopped?**  
   Fixing a pre-login session cookie ID so a victim logs into the attacker's session. Both `routes/user.js` (`POST /login`) and `controllers/users.js` (`POST /signup`) call `req.session.regenerate(...)` before `req.login(...)`.
7. **How is Super Admin protected from privilege escalation?**  
   `signupSchema` and `users.js` forbid admin signup (`403`), `updateProfile` explicitly blocks role/status fields (`403`), `isSuperAdminUser()` checks `role === "SUPER_ADMIN"`, `accountStatus === "ACTIVE"`, AND `email === process.env.SUPER_ADMIN_EMAIL`, and `scripts/bootstrapAdmin.js` demotes any unauthorized `SUPER_ADMIN` rows.
8. **What is the difference between `isHost` and `isHostAccount`?**  
   `isHost` requires an `APPROVED` active host (or Super Admin) and protects `/host/dashboard`, `/listings/new`, etc. `isHostAccount` only requires `role === "HOST"` (or Super Admin) so unapproved `PENDING`/`REJECTED` hosts can reach `/host/verification*`.
9. **How do you implement password reset securely, and what is its current limitation?**  
   `handleForgotPassword` hashes a 32-byte random token with SHA-256 and sets a `30`-minute expiry (`passwordResetTokenHash`, `passwordResetExpiresAt`). Limitation: there is no SMTP mailer library yet, so no email is dispatched automatically.

### Database & Migrations
10. **Why Neon PostgreSQL + Sequelize instead of MongoDB?**  
    Bookings, Payments, HostVerifications, and Listings rely on foreign-key integrity, ACID transactions (`sequelize.transaction` + `LOCK.UPDATE`), partial unique indexes, and PL/pgSQL triggers.
11. **Why never use `sequelize.sync({ force: true })` or `alter: true`?**  
    The Neon `public` schema hosts unrelated tables from another application (`_prisma_migrations`, `institutes`, etc.). `migrations/runner.js` executes additive, reversible SQL migrations tracked in `"wanderlust_migrations"`.
12. **How do the two PostgreSQL triggers reinforce application code?**  
    `trg_enforce_approved_host_for_listings` blocks unapproved owners at DB insert/update time, and `trg_prevent_overlapping_confirmed_bookings` prevents concurrent double-confirmed reservations even if app checks race.

### Payments & Booking Integrity
13. **Why block `POST /bookings` directly?**  
    Because unpaid direct bookings would bypass Razorpay verification (`controllers/bookings.js -> createBooking` rejects with HTTP `400`).
14. **Why verify payment both via HMAC signature AND `rzp.payments.fetch()`?**  
    HMAC-SHA256 proves `orderId|paymentId` wasn't forged client-side, while `rzp.payments.fetch(paymentId)` confirms with Razorpay's API that currency is `INR`, status is `captured`/`authorized`, and paid paise equals `booking.totalPrice * 100`.
15. **Why `crypto.timingSafeEqual` in `razorpayClient.js`?**  
    Standard string comparison (`===`) short-circuits on the first mismatched byte, leaking timing side-channel information; `timingSafeHexEquals` compares equal-length UTF-8 buffers in constant time.
16. **How are Razorpay webhooks authenticated and kept idempotent?**  
    `index.js` preserves `req.rawBody` on `/payments/razorpay/webhook`, `verifyWebhookSignature` checks `x-razorpay-signature` against `RAZORPAY_WEBHOOK_SECRET`, and `PaymentWebhookEvents.eventId` (`UNIQUE`) drops duplicates (`{ received: true, duplicate: true }`).
17. **What happens if two guests try to pay for overlapping dates at the same millisecond?**  
    Even if both create `PENDING` bookings, `confirmBookingAndPayment` acquires `Transaction.LOCK.UPDATE`, re-checks `hasConfirmedOverlap`, and PostgreSQL `trg_prevent_overlapping_confirmed_bookings` raises an exception (`P0001`), marking the second booking `FAILED` (flagged for refund) with HTTP `409`.
18. **Are cancellation refunds automatic?**  
    No. `bookings.cancelBooking` enforces pre-check-in validation and sets `paymentStatus: "REFUNDED"` and `Payment.status: "REFUNDED"` in the database, but no Razorpay Refund API call is made.

### Storage, Caching & Testing
19. **How do you stop malicious `.exe`/`.svg`/`.php` uploads renamed as `.jpg`?**  
    `validateUploadedFile()` inspects magic bytes (`FF D8 FF`, `89 50 4E 47`, `RIFF...WEBP`, `%PDF`) directly from Multer's in-memory `Buffer` and rejects mismatched types.
20. **How are host verification documents kept private?**  
    They save to `storage/verifications/` with `isPublic: false`; `/media/:folder/:filename` strictly whitelists only `"avatars"` and `"listings"`, so verification files are accessible only via `/host/verification/documents/:verificationId/:docIndex` after verifying ownership or Super Admin identity.
21. **How does `MemoryCache` work and avoid stale listings?**  
    `utils/cache.js` caches filtered `GET /listings` results for `60` seconds (`listings_${JSON.stringify(where)}`), and `createListing`, `updateListing`, and `destroyListing` call `cache.flushPrefix("listings_")`.
22. **How are maps handled in the current app?**  
    Interactive map views and geocoding (`/api/geocode/*`, Leaflet) were removed intentionally; legacy coordinate columns stay dormant in `Listings` without breaking migrations.
23. **How is the project tested?**  
    `npm test` executes 28 offline unit tests across cache, Joi schemas, RBAC escalation guards, avatar validation, and all 8 mocked Razorpay edge cases; `.github/workflows/ci.yml` runs this suite across Node 18/20/22 + Postgres 15, complemented by 4 live Neon integration suites (`tests/phase*.integration.js`).
