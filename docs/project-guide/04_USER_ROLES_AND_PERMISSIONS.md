# 04 — User Roles and Permissions

## Role Overview

WanderLust enforces **Role-Based Access Control (RBAC)** server-side in `middleware.js` and controllers. Database CHECK constraints (`chk_users_role`) restrict `Users.role` strictly to three values:

| Role | How Assigned | Default `hostStatus` | Capabilities Summary |
|---|---|---|---|
| `GUEST` | Default on `POST /signup` (or selected in UI) | `NONE` | Browse stays, book & pay, cancel bookings, review, wishlist, message, profile & avatar |
| `HOST` | Selected at `POST /signup` (`GUEST` or `HOST` only) | `PENDING` (via `User.register`) | Submit ID verification; once `APPROVED` by Admin, manage own listings, view received bookings, reply to reviews |
| `SUPER_ADMIN` | Backend CLI script `npm run admin:bootstrap` ONLY | `NONE` | Full admin console (`/admin`), approve/reject/suspend hosts, toggle `GUEST`↔`HOST`, delete users/listings, create auto-approved listings |

> **Security Rule:** No public or authenticated HTTP endpoint allows setting `role = "SUPER_ADMIN"`. `User.register` hardens inputs to `HOST` or `GUEST` only, `signupSchema` rejects admin roles, and `controllers/users.js` returns `403` for `ADMIN`/`SUPER_ADMIN` or email matching `SUPER_ADMIN_EMAIL`.

---

## Host Verification Status Lifecycle

```
POST /signup (role = HOST)
       ↓
User.register() creates account with hostStatus = "PENDING"
(No HostVerification row yet → redirected to /host/verification)
       ↓
Host submits documents via POST /host/verification
       ↓
HostVerification row inserted (PENDING) + Host redirected to /host/verification-pending
       ↓
Admin acts in /admin:
  ├── POST /admin/hosts/:userId/approve  → hostStatus = "APPROVED" (can manage listings & /host/dashboard)
  ├── POST /admin/hosts/:userId/reject   → hostStatus = "REJECTED" (can resubmit verification)
  └── POST /admin/hosts/:userId/suspend  → hostStatus = "SUSPENDED" (cannot resubmit without admin review)
```

---

## Actual Permission Matrix (Verified Against Middleware & Controllers)

| Action / Endpoint | Unauthenticated | `GUEST` | `HOST` (`PENDING`/`REJECTED`/`SUSPENDED`) | `HOST` (`APPROVED`) | `SUPER_ADMIN` |
|---|---|---|---|---|---|
| **Browse & Public** ||||||
| View `/`, `/home`, `/listings`, `/health` | ✅ | ✅ | ✅ | ✅ | ✅ |
| View approved `/listings/:id` | ✅ | ✅ | ✅ | ✅ | ✅ |
| View unapproved `PENDING`/`REJECTED` listing | ❌ (404) | ❌ (404) | Owner only ✅ | Owner only ✅ | ✅ |
| **Account & Profile** ||||||
| `/signup`, `/login`, `/forgot-password`, `/reset-password/:token` | ✅ | Redirected (auth pages) | Redirected (auth pages) | Redirected (auth pages) | Redirected (auth pages) |
| `/profile`, `POST /profile`, `POST/DELETE /profile/avatar` | ❌ (401) | ✅ | ✅ | ✅ | ✅ |
| `GET /dashboard` | ❌ (401) | User dashboard | Redirects to `/host/verification*` | Redirects to `/host/dashboard` | Redirects to `/admin` |
| **Bookings & Payments (`isLoggedIn` only)** ||||||
| Checkout page & Razorpay payment (`create-order`, `verify`, `fail`, `cancel`) | ❌ (401) | ✅ | ✅ | ✅ | ✅ |
| View own `/bookings`, confirmation, invoice (`/payments/invoices/:id`) | ❌ (401) | ✅ | ✅ | ✅ | ✅ (All bookings/invoices) |
| Cancel own booking before check-in (`POST /bookings/:id/cancel`) | ❌ (401) | ✅ | ✅ | ✅ | ✅ (Any booking) |
| Direct unpaid booking (`POST /bookings`) | ❌ (401) | ❌ (400 disabled) | ❌ (400 disabled) | ❌ (400 disabled) | ❌ (400 disabled) |
| **Listings & Reviews** ||||||
| Create listing (`GET /listings/new`, `POST /listings`) | ❌ (401) | ❌ (403) | ❌ (Redirect/403) | ✅ (Starts `PENDING`) | ✅ (Auto-`APPROVED`) |
| Edit/Delete own listing (`isOwner`) | ❌ (401) | ❌ (403) | ❌ (403) | ✅ | ✅ (Any listing) |
| Post review (`POST /listings/:id/reviews`) | ❌ (401) | ✅ | ✅ | ✅ | ✅ |
| Delete own review (`isReviewAuthor`) | ❌ (401) | ✅ | ✅ | ✅ | ✅ (Any review) |
| Reply to review (`controllers/reviews.js -> replyReview`) | ❌ (401) | Only if owner ❌ | Only if owner | ✅ (Own listing) | ✅ (Any listing) |
| **Host Portal & Verification** ||||||
| `GET/POST /host/verification`, `verification-pending`, `verification-status` | ❌ (401) | ❌ (403) | ✅ | Redirects to `/dashboard` | ✅ (`isHostAccount`) |
| Stream verification doc (`GET /host/verification/documents/:verificationId/:docIndex`) | ❌ (401) | ❌ (403) | Own submission ✅ | Own submission ✅ | ✅ (All) |
| `GET /host/dashboard`, `/host/listings`, `/host/bookings` (`isHost`) | ❌ (401) | ❌ (403) | ❌ (Redirect/403) | ✅ | ✅ |
| **Social (`routes/extra.js`)** ||||||
| Wishlist (`GET /wishlist`, `POST /wishlist/:id`) | ❌ (401) | ✅ | ✅ | ✅ | ✅ |
| Messages (`GET /messages`, `POST /messages`) & Notifications | ❌ (401) | ✅ | ✅ | ✅ | ✅ |
| **Super Admin Console (`/admin/*` via `isAdmin`)** ||||||
| `GET /admin`, approve/reject/suspend hosts, change `GUEST`↔`HOST`, delete user/listing | ❌ (401) | ❌ (403) | ❌ (403) | ❌ (403) | ✅ |

---

## How Super Admin Is Verified (`middleware.js`, lines 14–27)

Every `isAdmin` check calls `isSuperAdminUser(user)`, which requires **three** backend conditions simultaneously:

```javascript
function getConfiguredSuperAdminEmail() {
    return (process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase();
}

function isSuperAdminUser(user) {
    if (!user) return false;
    const configuredEmail = getConfiguredSuperAdminEmail();
    if (!configuredEmail) return false;
    return (
        user.accountStatus === "ACTIVE" &&
        user.role === "SUPER_ADMIN" &&
        String(user.email || "").trim().toLowerCase() === configuredEmail
    );
}
```

Additionally:
- `controllers/admin.js` refuses to alter the `SUPER_ADMIN_EMAIL` user's role, refuses to assign roles outside `["GUEST", "HOST"]`, and refuses to delete the Super Admin account.
- `controllers/users.js -> updateProfile` explicitly returns `403` if `req.body` contains `role`, `hostStatus`, `accountStatus`, or `isVerified`.
- Migration `003` installs a PostgreSQL trigger (`trg_enforce_approved_host_for_listings`) so even direct database inserts fail unless the listing's `ownerId` belongs to an active `APPROVED` host or `SUPER_ADMIN`.
