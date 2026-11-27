# 08 — API and Routes Reference

## Overview

WanderLust uses server-rendered EJS HTML for page navigation routes and JSON responses for `/health`, Razorpay AJAX callbacks, webhooks, and `Accept: application/json` requests (`wantsJson`). Forms requiring `PUT` or `DELETE` send `POST` with `_method=PUT` / `_method=DELETE` via `method-override`.

**Access Legend:**
- 🌐 Public (no login required)
- 🔒 `isLoggedIn` (authenticated active account)
- 🪪 `isHostAccount` (active `HOST` or `SUPER_ADMIN` — allows unapproved verification workflow)
- 🏠 `isHost` / `isOwner` (`APPROVED` active `HOST` owning the resource, or `SUPER_ADMIN`)
- 👑 `isAdmin` (`isSuperAdminUser` — active `SUPER_ADMIN` matching `SUPER_ADMIN_EMAIL`)

---

## Root & Media Routes (`index.js`)

| Method | Path | Access | Handler | Purpose |
|---|---|---|---|---|
| `GET` | `/` | 🌐 | `listings.renderLanding` | Public landing page (`views/pages/landing.ejs`) with featured approved stays |
| `GET` | `/home` | 🌐 | `listings.renderHome` | Discovery home (`views/pages/home.ejs`) + user's recent bookings if logged in |
| `GET` | `/health` | 🌐 | inline async | JSON server & PostgreSQL health check |
| `GET` | `/media/:folder/:filename` | 🌐 | inline static gate | Serves uploaded files ONLY from `avatars` & `listings` folders |

---

## User & Auth Routes (`routes/user.js` mounted at `/`)

| Method | Path | Access | Middleware / Handler | Purpose |
|---|---|---|---|---|
| `GET` | `/signup` | 🌐 | `users.renderSignup` | Render registration form with `useTravelVideo: true` |
| `POST` | `/signup` | 🌐 | `authLimiter` → `users.signup` | Validate `signupSchema`, reject admin roles, `User.register`, regenerate session, login |
| `GET` | `/login` | 🌐 | `users.renderLogin` | Render login form with `useTravelVideo: true` |
| `POST` | `/login` | 🌐 | `authLimiter` → `saveRedirectUrl` → `passport.authenticate("local")` → session regenerate → `users.login` | Authenticate by email, regenerate session ID, role-based redirect |
| `GET` | `/logout` | 🌐 | `users.logout` | Logout Passport user, destroy session, clear `wanderlust_sid`, redirect `/login` |
| `POST` | `/logout` | 🌐 | `users.logout` | Preferred form logout endpoint (`req.logout` + `session.destroy`) |
| `GET` | `/forgot-password` | 🌐 | `users.renderForgotPassword` | Render forgot-password page |
| `POST` | `/forgot-password` | 🌐 | `authLimiter` → `users.handleForgotPassword` | Hash random 32-byte token (`SHA-256`), set 30-min expiry in DB |
| `GET` | `/reset-password/:token` | 🌐 | `users.renderResetPassword` | Verify unexpired active token hash & render reset form |
| `POST` | `/reset-password/:token` | 🌐 | `authLimiter` → `users.handleResetPassword` | Hash new password (12 rounds), clear reset fields |
| `GET` | `/profile` | 🔒 | `isLoggedIn` → `users.renderProfile` | View profile settings & avatar controls |
| `POST` | `/profile` | 🔒 | `isLoggedIn` → `users.updateProfile` | Update `name`, `bio`, `phone`, `preferredCurrency` (blocks role/status tampering) |
| `POST` | `/profile/avatar` | 🔒 | `isLoggedIn` → `handleAvatarUploadMiddleware` (Multer 5MB) → `users.uploadAvatar` | Magic-byte verify image, store in `storage/avatars/`, replace old file |
| `DELETE` | `/profile/avatar` | 🔒 | `isLoggedIn` → `users.deleteAvatar` | Remove avatar reference in DB and delete stored file |
| `GET` | `/dashboard` | 🔒 | `isLoggedIn` → `users.renderDashboard` | Role router (`/admin`, `/host/dashboard`, `/host/verification*`, or Guest trips dashboard) |

---

## Listing Routes (`routes/listing.js` mounted at `/listings`)

| Method | Path | Access | Middleware / Handler | Purpose |
|---|---|---|---|---|
| `GET` | `/listings` | 🌐 | `listings.index` | Approved catalog with `category`, `search`, `minPrice`, `maxPrice` & 60s cache |
| `GET` | `/listings/new` | 🏠 | `isLoggedIn` → `isHost` → `listings.renderNewForm` | New property form (host or admin layout) |
| `POST` | `/listings` | 🏠 | `isLoggedIn` → `isHost` → `validateListing` → `listings.createListing` | Create listing (`APPROVED` if Super Admin, `PENDING` if Host) |
| `GET` | `/listings/:id` | 🌐 | `listings.showListing` | Property details + reviews + average rating (unapproved restricted to owner/admin) |
| `GET` | `/listings/:id/edit` | 🏠 | `isLoggedIn` → `isOwner` → `listings.renderEditForm` | Edit form for property owner or Super Admin |
| `PUT` | `/listings/:id` | 🏠 | `isLoggedIn` → `isOwner` → `validateListing` → `listings.updateListing` | Update listing fields & flush cache |
| `DELETE` | `/listings/:id` | 🏠 | `isLoggedIn` → `isOwner` → `listings.destroyListing` | Delete listing & flush cache |

---

## Review Routes (`routes/review.js` mounted at `/listings/:id/reviews`)

| Method | Path | Access | Middleware / Handler | Purpose |
|---|---|---|---|---|
| `POST` | `/listings/:id/reviews` | 🔒 | `isLoggedIn` → `validateReview` → `reviews.createReview` | Create review & notify listing owner |
| `POST` | `/listings/:id/reviews/:reviewId/reply` | 🔒 (Owner/Admin check in controller) | `isLoggedIn` → `reviews.replyReview` | Save `hostReply` on review & notify review author |
| `DELETE` | `/listings/:id/reviews/:reviewId` | 🔒 (Author/Admin) | `isLoggedIn` → `isReviewAuthor` → `reviews.destroyReview` | Delete review |

---

## Booking Routes (`routes/booking.js` mounted at `/bookings`)

| Method | Path | Access | Middleware / Handler | Purpose |
|---|---|---|---|---|
| `GET` | `/bookings/listings/:id/checkout` | 🔒 | `isLoggedIn` → `bookings.renderCheckout` | Validate dates, guests & `CONFIRMED` overlaps; render Razorpay checkout |
| `GET` | `/bookings` | 🔒 | `isLoggedIn` → `bookings.myBookings` | List logged-in user's trips (`DESC`) |
| `POST` | `/bookings` | 🔒 | `isLoggedIn` → `bookings.createBooking` | Disabled legacy bypass — always returns `400` |
| `GET` | `/bookings/:id/confirmation` | 🔒 | `isLoggedIn` → `bookings.showConfirmation` | Booking confirmation (booking guest, listing host, or Super Admin only) |
| `POST` | `/bookings/:id/cancel` | 🔒 | `isLoggedIn` → `bookings.cancelBooking` | Cancel active booking prior to check-in; notify host |

---

## Payment Routes (`routes/payment.js` mounted at `/payments`)

| Method | Path | Access | Middleware / Handler | Purpose |
|---|---|---|---|---|
| `POST` | `/payments/razorpay/create-order` | 🔒 | `paymentLimiter` → `isLoggedIn` → `payments.createRazorpayOrder` | Validate dates/listing/overlap, create Razorpay order, insert `PENDING` booking + `CREATED` payment |
| `POST` | `/payments/razorpay/verify` | 🔒 | `paymentLimiter` → `isLoggedIn` → `payments.verifyRazorpayPayment` | Verify checkout HMAC, fetch Razorpay payment status/amount, run `confirmBookingAndPayment` |
| `POST` | `/payments/razorpay/fail` | 🔒 | `isLoggedIn` → `payments.markPaymentFailed` | Record failed non-captured payment & booking |
| `POST` | `/payments/razorpay/cancel` | 🔒 | `isLoggedIn` → `payments.markPaymentCancelled` | Record guest checkout dismissal (`CANCELLED`) |
| `POST` | `/payments/razorpay/webhook` | 🔐 HMAC | `payments.handleRazorpayWebhook` | Verify `x-razorpay-signature`, enforce `PaymentWebhookEvent` idempotency, handle `payment.captured`/`order.paid`/`payment.failed` |
| `GET` | `/payments/invoices/:id` | 🔒 | `isLoggedIn` → `payments.viewInvoice` | Render printable tax invoice (guest or Super Admin only) |

---

## Host Routes (`routes/host.js` mounted at `/host`)

| Method | Path | Access | Middleware / Handler | Purpose |
|---|---|---|---|---|
| `GET` | `/host/dashboard` | 🏠 | `isLoggedIn` → `isHost` → `host.renderHostDashboard` | Host KPIs, properties & incoming bookings |
| `GET` | `/host/listings` | 🏠 | `isLoggedIn` → `isHost` → `host.renderHostListings` | Host's own listings management table |
| `GET` | `/host/bookings` | 🏠 | `isLoggedIn` → `isHost` → `host.renderHostBookings` | Reservations received across host properties |
| `GET` | `/host/verification` | 🪪 | `isLoggedIn` → `isHostAccount` → `host.renderVerificationForm` | Identity verification form |
| `POST` | `/host/verification` | 🪪 | `isLoggedIn` → `isHostAccount` → Multer (4 × 10MB) → `host.submitVerification` | Magic-byte validate docs, store privately, create `HostVerification`, notify admin |
| `GET` | `/host/verification-pending` | 🪪 | `isLoggedIn` → `isHostAccount` → `host.renderVerificationPending` | Pending review holding page |
| `GET` | `/host/verification-status` | 🪪 | `isLoggedIn` → `isHostAccount` → `host.renderVerificationStatus` | Displays rejection reason or suspension status |
| `GET` | `/host/verification/documents/:verificationId/:docIndex` | 🔒 | `isLoggedIn` → `host.streamVerificationDocument` | Streams private verification file (`Cache-Control: private, no-store`) to owner or Super Admin |

---

## Admin Routes (`routes/admin.js` mounted at `/admin`)

| Method | Path | Access | Handler | Purpose |
|---|---|---|---|---|
| `GET` | `/admin` | 👑 | `admin.dashboard` | Platform KPIs, verification queue, user table, location-filtered listings, bookings |
| `POST` | `/admin/hosts/:userId/approve` | 👑 | `admin.approveHost` | Approve host + `HostVerification` + `AdminAuditLog` + `Notification` |
| `POST` | `/admin/hosts/:userId/reject` | 👑 | `admin.rejectHost` | Reject host (reason ≥ 5 chars) + `AdminAuditLog` + `Notification` |
| `POST` | `/admin/hosts/:userId/suspend` | 👑 | `admin.suspendHost` | Suspend host + `AdminAuditLog` |
| `POST` | `/admin/users/:userId/role` | 👑 | `admin.updateUserRole` | Switch target user between `GUEST` and `HOST` (blocks `SUPER_ADMIN` email) |
| `POST` | `/admin/users/:userId/delete` | 👑 | `admin.deleteUser` | Delete non-Super-Admin user account |
| `POST` | `/admin/listings/:listingId/delete` | 👑 | `admin.deleteListing` | Remove any listing from database |

---

## Extra Social Routes (`routes/extra.js` mounted at `/`)

| Method | Path | Access | Handler | Purpose |
|---|---|---|---|---|
| `GET` | `/wishlist` | 🔒 | `extra.renderWishlist` | Render saved stays |
| `POST` | `/wishlist/:id` | 🔒 | `extra.toggleWishlist` | Toggle wishlist entry (JSON or redirect) |
| `GET` | `/messages` | 🔒 | `extra.renderMessages` | Inbox of all user messages |
| `GET` | `/messages/:listingId` | 🔒 | `extra.renderMessages` | Message thread initialized for a specific listing |
| `POST` | `/messages` | 🔒 | `extra.sendMessage` | Send inquiry or host reply (hosts may only reply to existing guest threads) & notify recipient |
| `GET` | `/notifications` | 🔒 | `extra.renderNotifications` | View notifications and mark unread items `read: true` |
