# 07 — Folder and File Structure

## Complete Project Tree (Actual Files Observed)

```
AIRBNBProject/
├── .github/
│   └── workflows/
│       └── ci.yml                       ← GitHub Actions pipeline (Postgres 15, Node 18/20/22, npm test)
├── .env                                 ← Local environment variables (gitignored — never commit)
├── .env.example                         ← Environment configuration template
├── .gitignore                           ← Excludes node_modules, .env, storage, etc.
├── index.js                             ← Express entry point, security/session setup, route mounting
├── middleware.js                        ← RBAC, session guards, ownership checks, Joi middleware
├── package.json                         ← Dependencies & npm scripts
├── package-lock.json                    ← Dependency lockfile
├── README.md                            ← Legacy root README (predates PostgreSQL/Razorpay upgrade)
├── schema.js                            ← All Joi validation schemas
│
├── backups/
│   └── wanderlust-backup-*.json         ← JSON snapshots created by scripts/backupTables.js
│
├── controllers/
│   ├── admin.js                         ← Admin dashboard, host approve/reject/suspend, user role/delete, listing delete
│   ├── bookings.js                      ← Checkout rendering, direct POST reject, confirmation, cancellation
│   ├── extra.js                         ← Wishlist toggle/list, property inquiry chat, notifications
│   ├── host.js                          ← Host dashboard/listings/bookings, ID verification & doc streaming
│   ├── listings.js                      ← Landing, home, cached catalog filtering, listing CRUD
│   ├── payments.js                      ← Razorpay order, HMAC verify, fail/cancel, webhook, invoice view
│   ├── reviews.js                       ← Review create, host reply, review delete
│   └── users.js                         ← Signup, login redirect logic, logout, reset password, profile, avatars
│
├── docs/
│   ├── PHASE0_UPDATED_AND_CLEANUP_PLAN.md  ← Neon migration & cleanup reference plan
│   └── project-guide/                   ← This 14-file technical documentation suite
│       ├── README.md
│       └── 01_PROJECT_OVERVIEW.md ... 13_PROJECT_PRESENTATION_GUIDE.md
│
├── init/
│   ├── app.js                           ← Safe DB initialization running migrateUp() (demo seeding disabled)
│   └── data.js                          ← Legacy seed data module
│
├── migrations/
│   ├── runner.js                        ← CLI runner (`npm run migrate` / `npm run migrate:down`)
│   ├── 001_phase1_users_auth_hardening.js
│   ├── 002_phase1_host_verifications.js
│   ├── 003_phase1_listings_approval_and_db_guard.js
│   ├── 004_phase1_admin_audit_logs.js
│   ├── 005_phase4_listing_coordinates.js
│   └── 006_phase5_razorpay_and_booking_safety.js
│
├── models/
│   ├── db.js                            ← Primary Sequelize connection, 11 model definitions, associations
│   └── *.js                             ← Re-export wrappers (user, listings, booking, payment, review,
│                                           message, notification, hostVerification, adminAuditLog)
│
├── public/
│   ├── css/styles.css                   ← Custom styling, portal sidebars, travel-video hero styles
│   ├── js/checkout.js                   ← Razorpay Checkout modal client handler
│   ├── js/script.js                     ← Video fallback, Bootstrap form validation, tax & currency switches, reservation calc, avatar preview
│   └── videos/
│       ├── travel-map-bg.mp4            ← Single shared animated travel map background video
│       └── travel-map-poster.jpg        ← Poster & reduced-motion/mobile static fallback image
│
├── routes/
│   ├── admin.js                         ← /admin/* endpoints
│   ├── booking.js                       ← /bookings/* endpoints
│   ├── extra.js                         ← /wishlist*, /messages*, /notifications endpoints
│   ├── host.js                          ← /host/* endpoints (incl. Multer verification upload)
│   ├── listing.js                       ← /listings/* endpoints
│   ├── payment.js                       ← /payments/* endpoints
│   ├── review.js                        ← /listings/:id/reviews/* endpoints
│   └── user.js                          ← Auth, profile, avatar upload, password reset & /dashboard
│
├── scripts/
│   ├── backupTables.js                  ← Exports WanderLust tables to JSON (`npm run backup`)
│   └── bootstrapAdmin.js                ← Provisions SUPER_ADMIN_EMAIL safely (`npm run admin:bootstrap`)
│
├── storage/                             ← Local object storage root (gitignored)
│   ├── avatars/                         ← Public uploaded profile avatars (served at /media/avatars/*)
│   └── verifications/                   ← Private host ID files (NEVER static — streamed via /host/verification/documents/...)
│
├── tests/
│   ├── app.test.js                      ← Unit tests: MemoryCache & Joi schemas
│   ├── phase1.auth.test.js              ← Unit tests: RBAC middleware, signup escalation prevention, magic bytes
│   ├── phase3.avatar.test.js            ← Unit tests: avatar validation & path traversal check
│   ├── phase5.razorpay.test.js          ← Unit/Mock tests: Razorpay Test Mode & 8 payment edge cases
│   ├── phase1.integration.js            ← Live Neon integration tests: auth & host verification
│   ├── phase2.integration.js            ← Live integration tests: layouts, role isolation, travel video
│   ├── phase3.integration.js            ← Live integration tests: avatar upload/replace/delete
│   └── phase5.integration.js            ← Live integration tests: full Razorpay booking + map removal
│
├── utils/
│   ├── cache.js                         ← In-memory TTL cache (`MemoryCache`)
│   ├── ExpressError.js                  ← Custom Error class with HTTP status code
│   ├── objectStorage.js                 ← Magic-byte file validation + modular `LocalDiskStorageDriver`
│   ├── razorpayClient.js                ← Test-mode Razorpay SDK wrapper + timing-safe HMAC helpers
│   └── wrapAsync.js                     ← Async Express route error wrapper
│
└── views/
    ├── layouts/                         ← boilerplate.ejs, auth.ejs, host.ejs, admin.ejs
    ├── includes/                        ← navbar.ejs, footer.ejs, flash.ejs, avatar.ejs, travel-video-bg.ejs
    ├── pages/                           ← landing.ejs, home.ejs
    ├── listings/                        ← index.ejs, show.ejs, new.ejs, edit.ejs, error.ejs
    ├── bookings/                        ← checkout.ejs, confirmation.ejs, index.ejs, invoice.ejs
    ├── users/                           ← login.ejs, signup.ejs, profile.ejs, dashboard.ejs, forgot-password.ejs, reset-password.ejs
    ├── host/                            ← dashboard.ejs, listings.ejs, bookings.ejs, verification-form.ejs, verification-pending.ejs, verification-status.ejs
    ├── admin/                           ← dashboard.ejs
    └── extra/                           ← wishlist.ejs, messages.ejs, notifications.ejs
```

---

## Key File Purposes

| File | Core Responsibility |
|---|---|
| `index.js` | Boots Express 5, configures Helmet CSP, `authLimiter`/`paymentLimiter`, PostgreSQL session store (`wanderlust_sid`), Passport `LocalStrategy`, `/media/:folder/:filename` gate, global `res.locals`, route mounting, and graceful `SIGTERM`/`SIGINT` shutdown. |
| `middleware.js` | Implements `isSuperAdminUser`, `isApprovedHostUser`, `resolvePostLoginPath`, `isLoggedIn`, `saveRedirectUrl`, `isOwner`, `isReviewAuthor`, `isHost`, `isHostAccount`, `isAdmin`, `validateListing`, `validateReview`, and `validateBooking`. |
| `schema.js` | Defines Joi schemas: `listingSchema`, `reviewSchema`, `bookingSchema`, `razorpayOrderSchema`, `razorpayVerifySchema`, `signupSchema`, `profileUpdateSchema`, `hostVerificationSchema`, `forgotPasswordSchema`, `resetPasswordSchema`. |
| `models/db.js` | Initializes Sequelize against `DB_URL`, defines all 11 models, attaches `User.register` and `User.prototype.validPassword`, configures associations, and exports Sequelize helpers. |
| `utils/objectStorage.js` | Validates file signatures via magic bytes (`detectMimeFromMagicBytes`, `validateUploadedFile`) and persists files safely via `LocalDiskStorageDriver` (`STORAGE_DRIVER=local`). |
| `utils/razorpayClient.js` | Rejects live `rzp_live_*` keys, constructs Razorpay SDK client (with test injection override), and provides `timingSafeHexEquals` wrappers `verifyCheckoutSignature` and `verifyWebhookSignature`. |
| `public/js/checkout.js` | Handles checkout form validation, `POST /payments/razorpay/create-order`, opening `window.Razorpay`, and reporting success (`/verify`), dismissal (`/cancel`), or failure (`/fail`). |
| `views/includes/travel-video-bg.ejs` | Reusable background video component rendering both `travel-map-poster.jpg` and `travel-map-bg.mp4` (`autoplay muted loop playsinline preload="metadata"`) with dark scrim overlay. |
