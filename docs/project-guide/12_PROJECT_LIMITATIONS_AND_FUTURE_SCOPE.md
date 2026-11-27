# 12 — Project Limitations and Future Scope

## Strictly Verified Status Classification

The lists below separate **features verified in active code** from **partial/incomplete behavior** and **unimplemented features**.

---

## 1. Confirmed Implemented Features

- **Authentication & Sessions:** Signup (`GUEST` or `HOST`), email-based login (`passport-local` + `bcryptjs` 12 rounds), logout (`GET`/`POST`), persistent PostgreSQL sessions (`connect-pg-simple`), session fixation protection (`req.session.regenerate()`), and active account gating (`ACTIVE` vs `SUSPENDED`).
- **Role-Based Access & 4 UI Layouts:** Separate navigation experiences (`layouts/boilerplate.ejs`, `layouts/auth.ejs`, `layouts/host.ejs`, `layouts/admin.ejs`) backed by server middleware (`isLoggedIn`, `isHost`, `isHostAccount`, `isOwner`, `isAdmin`, `isReviewAuthor`).
- **Super Admin Provisioning:** Backend-only script (`scripts/bootstrapAdmin.js`) linked to `SUPER_ADMIN_EMAIL`, disallowing any public/HTTP escalation to `SUPER_ADMIN`.
- **Host Verification & Private Document Vault:** Hosts upload up to 4 documents (`JPG`, `PNG`, `WebP`, `PDF`, max 10 MB each), validated via magic bytes, stored under private `storage/verifications/`, masked by `idNumberLast4`, and streamed strictly to the applicant or Super Admin via `/host/verification/documents/:verificationId/:docIndex`.
- **Profile Avatars:** Upload/replace/delete up to 5 MB `JPG`/`PNG`/`WebP` avatars validated via magic bytes and served via `/media/avatars/*`.
- **Property Discovery & Caching:** Landing, home, and filterable listings (`search` across 7 text columns, `category`, `minPrice`, `maxPrice`) backed by 60-second `MemoryCache` with automatic prefix invalidation on mutations, plus client-side tax toggle and currency preview (`INR`/`USD`/`EUR`/`GBP`).
- **Property Listing CRUD:** Listing creation (`APPROVED` for Super Admin, `PENDING` for approved hosts), edit, delete, and PostgreSQL trigger `trg_enforce_approved_host_for_listings`.
- **Booking & Razorpay Test Mode Checkout:** Server-computed INR pricing, blocked legacy direct `POST /bookings` bypass, Razorpay order creation (`POST /payments/razorpay/create-order`), checkout modal (`public/js/checkout.js`), timing-safe HMAC + `rzp.payments.fetch()` amount verification (`verify`), failed/cancelled handlers, idempotent HMAC-verified webhooks (`PaymentWebhookEvents`), PostgreSQL confirmed-overlap trigger (`trg_prevent_overlapping_confirmed_bookings`), booking confirmation, and printable tax invoice (`/payments/invoices/:id`).
- **Pre-Check-In Cancellation:** Active bookings before `checkIn` can be cancelled (`POST /bookings/:id/cancel`), notifying hosts in-app.
- **Social & Engagement:** Reviews (1–5 stars + host replies), Wishlist toggle/view, listing inquiry chat (`Messages`), and unread badge + list in `Notifications`.
- **Shared Travel Video Background:** Reused component (`views/includes/travel-video-bg.ejs`) across landing, home, listings index, login, and signup pages with reduced-motion/mobile fallback.
- **Automated Testing & CI:** 28 offline unit tests (`npm test`), 4 integration test suites (`tests/phase*.integration.js`), and GitHub Actions workflow (`.github/workflows/ci.yml`).

---

## 2. Partially Implemented Features (Gaps in Existing Code)

| Feature | Actual Behavior in Code | Remaining Gap |
|---|---|---|
| **Password Reset (`/forgot-password`, `/reset-password/:token`)** | Generates cryptographic token, hashes with SHA-256, stores `passwordResetTokenHash` + `30`-minute `passwordResetExpiresAt`, and validates/resets password when visited. | **No email delivery:** No SMTP library (`nodemailer`, SendGrid, etc.) is installed or called, so users do not receive the reset URL automatically. |
| **Listing Moderation Workflow** | Host listings start as `status: "PENDING"` (`Listing` schema/DB supports `PENDING`/`APPROVED`/`REJECTED`/`SUSPENDED`); Super Admin can delete any listing (`POST /admin/listings/:listingId/delete`). | **No admin approve/reject listing route/UI:** Host-created `PENDING` listings remain invisible to guests unless updated outside the UI or approved after adding an approve endpoint. |
| **Razorpay Cancellation Refunds** | Cancelling a `PAID` booking marks `Booking.status = "CANCELLED"`, `paymentStatus = "REFUNDED"`, `refundAmount = totalPrice`, and `Payment.status = "REFUNDED"`. | **No Razorpay Refund API call:** Refunds are status markers in PostgreSQL only; actual refunds must be processed in the Razorpay Dashboard. |
| **Modular Object Storage (`utils/objectStorage.js`)** | `getStorageDriver()` reads `STORAGE_DRIVER` cleanly behind a consistent `putObject` / `getObjectStream` / `deleteObject` interface. | **Local disk only:** `LocalDiskStorageDriver` is the only implemented driver; Cloudinary/S3 adapters are not built yet. |
| **Admin Audit Trail** | `AdminAuditLogs` captures `HOST_APPROVED`, `HOST_REJECTED`, `HOST_SUSPENDED`, and `USER_ROLE_UPDATED`. | `deleteUser` and `deleteListing` in `controllers/admin.js` do not insert `AdminAuditLog` entries. |

---

## 3. Not Implemented / Intentionally Removed

- **Listing File Uploads:** `POST /listings` accepts image URL strings (`listing[image][url]`) or falls back to a default Unsplash URL — there is no Multer binary upload route for listing galleries.
- **Interactive Maps & Geocoding:** Intentionally removed in Phase 4/5 (no Leaflet JS/CSS, no OpenStreetMap tiles, no `/api/geocode/*` routes; only legacy DB columns remain).
- **CSRF Token Middleware:** Forms do not include `_csrf` tokens (relying solely on `sameSite: "lax"` session cookies).
- **Email Verification on Signup:** `Users.isVerified` is toggled by host verification approval / admin bootstrap, not email confirmation tokens.
- **Automated Expiration Cleanup Job:** `Bookings.expiresAt` (30 minutes) is saved on `PENDING` Razorpay orders, while no cron/worker sweeps expired `PENDING` bookings (though they do not block `CONFIRMED` availability checks).
- **Real-Time WebSockets / Push Notifications:** Notifications and messages update on page load/submission rather than via Socket.io or Web Push.
- **Multi-Currency Server Billing:** Currency switcher (`public/js/script.js`) converts displayed card prices client-side; checkout and Razorpay enforce `INR` exclusively.
- **Deployment Files:** No `Dockerfile`, `docker-compose.yml`, Nginx config, or PM2 ecosystem file exists.

---

## Recommended Future Enhancements

1. **Integrate Transactional Email (`nodemailer`):** Send `/reset-password/:token` links, booking confirmations, and host verification notifications via SMTP.
2. **Add Admin Listing Approval/Rejection Controls:** Expose `POST /admin/listings/:listingId/approve` and `/reject` in `controllers/admin.js` and `views/admin/dashboard.ejs`.
3. **Implement Razorpay Refund API:** Call `rzp.payments.refund(payment.razorpayPaymentId, { amount })` on pre-check-in cancellations of captured payments.
4. **Add CSRF Middleware & Multer Listing Galleries:** Protect state-changing HTML forms with CSRF tokens and wire `storageDriver` (`avatars`-style Multer upload + magic-byte checks) to listing creation/editing, alongside S3/Cloudinary storage adapters.
5. **Audit Log Coverage & Booking Expiry Sweep:** Log user/listing deletions in `AdminAuditLogs` and add a periodic cleanup task for stale `PENDING` bookings past `expiresAt`.
