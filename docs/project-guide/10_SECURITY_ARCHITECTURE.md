# 10 — Security Architecture

## Multi-Layer Security Controls (Verified in Codebase)

### 1. Password Hashing & Credential Storage
- **Hashing (`models/db.js`, `controllers/users.js`, `scripts/bootstrapAdmin.js`):** `bcryptjs` with **12 salt rounds**. Plaintext passwords are never persisted or logged.
- **Deserialization (`index.js`):** `passport.deserializeUser` and `admin.js` / `users.js` queries explicitly exclude `["password", "passwordResetTokenHash", "passwordResetExpiresAt"]`.

### 2. Session Hardening & Session Fixation Prevention
- **PostgreSQL Store (`index.js`):** `connect-pg-simple` persists sessions in `"session"` table (`createTableIfMissing: true`) with SSL enabled for Neon connections.
- **Cookie Security:** Custom cookie name `"wanderlust_sid"` with `httpOnly: true`, `sameSite: "lax"`, `secure: isProduction` (HTTPS in production), `7`-day expiry, and `saveUninitialized: false`.
- **Session Fixation Fix (`routes/user.js` & `controllers/users.js`):** Both `POST /login` and `POST /signup` call `req.session.regenerate(...)` before `req.login(...)`, replacing any pre-auth session ID while preserving `redirectUrl`.
- **Open Redirect Guard (`controllers/users.js`):** `isSafeRelativeRedirect(url)` restricts post-login redirects to `/` paths, rejecting `//` protocol-relative URLs and auth routes.

### 3. Role-Based Authorization & Privilege Escalation Prevention
- **Signup Validation (`schema.js` & `controllers/users.js`):** `signupSchema` permits only `GUEST`/`HOST`; `controllers/users.js` explicitly returns `403` for `ADMIN`/`SUPER_ADMIN` or email matching `SUPER_ADMIN_EMAIL`.
- **Profile Tampering Block (`controllers/users.js -> updateProfile`):** Returns `403` if request body attempts to modify `["role", "hostStatus", "accountStatus", "isVerified"]`.
- **Triple-Checked Super Admin (`middleware.js -> isSuperAdminUser`):** Requires `accountStatus === "ACTIVE"` AND `role === "SUPER_ADMIN"` AND exact lowercase email match with `process.env.SUPER_ADMIN_EMAIL`.
- **Governance Guards (`controllers/admin.js`):** `updateUserRole` permits only `["GUEST", "HOST"]` and blocks modifying `SUPER_ADMIN_EMAIL`; `deleteUser` blocks deleting self or any `SUPER_ADMIN` user.
- **Active Account Enforcement:** `LocalStrategy`, `deserializeUser`, `isLoggedIn`, `isHost`, and `isHostAccount` reject any user where `accountStatus !== "ACTIVE"`.

### 4. Database-Level Defense-in-Depth Triggers & Constraints
- **User Constraints (Migration `001`):** `chk_users_role`, `chk_users_host_status`, `chk_users_account_status`, plus case-insensitive unique index `idx_users_email_lower_unique`.
- **Listing Ownership Guard (Migration `003`):** Trigger `trg_enforce_approved_host_for_listings` blocks inserts/updates on `"Listings"` at the PostgreSQL level if `ownerId` is not an active `APPROVED` `HOST` or `SUPER_ADMIN`.
- **Double-Booking Guard (Migration `006`):** Trigger `trg_prevent_overlapping_confirmed_bookings` blocks `CONFIRMED` booking inserts/updates whose dates overlap existing `CONFIRMED` reservations.

### 5. Rate Limiting & HTTP Security Headers (`index.js`)
- **Rate Limiters (`express-rate-limit`):** `60` requests per `15`-minute window on `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/payments/razorpay/create-order`, and `/payments/razorpay/verify`.
- **Helmet (`helmet`):** Sets Content Security Policy directives (`defaultSrc: ['self']`, allowlisted CDNs `cdn.jsdelivr.net`, `cdnjs.cloudflare.com`, `fonts.googleapis.com`, `fonts.gstatic.com`, Razorpay scripts/frames/APIs `checkout.razorpay.com`, `api.razorpay.com`, `lumberjack.razorpay.com`, image domains Unsplash/Cloudinary/Razorpay) plus default headers like `X-Content-Type-Options: nosniff` and `X-Frame-Options: SAMEORIGIN`.

### 6. File Upload & Private Verification Document Protection (`utils/objectStorage.js`, `index.js`, `controllers/host.js`)
- **Memory Buffer + Magic-Byte Inspection:** `multer.memoryStorage()` limits avatars to `5 MB` (`files: 1`) and verification documents to `10 MB` (`files: 4`). `detectMimeFromMagicBytes()` reads file headers (`FF D8 FF`, `89 50 4E 47`, `RIFF...WEBP`, `%PDF`) instead of trusting client MIME strings.
- **Path Traversal Guard:** `LocalDiskStorageDriver._resolveSafePath()` rejects `..`, `\0`, absolute paths, and anything escaping `STORAGE_ROOT`.
- **Strict Media Allowlist (`index.js`):** `/media/:folder/:filename` serves `avatars` and `listings` ONLY — never `verifications`.
- **Private Document Streaming (`controllers/host.js`):** `/host/verification/documents/:verificationId/:docIndex` verifies `req.user.id === verification.userId` or `isSuperAdminUser(req.user)`, returning `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.
- **ID Masking:** `HostVerifications` stores only `idNumberLast4` (never full Aadhaar/PAN/Passport numbers).

### 7. Razorpay Payment Security (`utils/razorpayClient.js`, `controllers/payments.js`)
- **Test Mode Lock:** `getRazorpayConfig()` blocks any key not starting with `rzp_test_`.
- **Timing-Safe HMAC Verification:** Both checkout signatures and webhook signatures (`X-Razorpay-Signature` over `req.rawBody`) are verified using `crypto.timingSafeEqual`.
- **Authoritative Server Pricing & Reconciliation:** Prices are calculated server-side (`calculateBookingAmounts`) and verified against `rzp.payments.fetch()` (`amount`, `currency === "INR"`, `order_id`, captured/authorized status).
- **Webhook Idempotency:** `"PaymentWebhookEvents"` enforces unique `eventId` so replayed webhooks return `{ received: true, duplicate: true }`.

### 8. SQL Injection & XSS Protection
- **SQL Injection:** Sequelize queries use parameterized bindings; raw migration queries use named `:replacements`.
- **XSS:** Dynamic user strings in EJS templates use escaped `<%= ... %>` syntax; session cookies use `httpOnly: true`.

---

## Documented Security & Implementation Gaps

| Gap | Risk | Actual Codebase State |
|---|---|---|
| **No CSRF Token Middleware** | Medium | No `csurf` or anti-CSRF token check exists on forms; relies on `sameSite: "lax"` cookie behavior only. |
| **No Email Transport for Password Reset** | Medium | `handleForgotPassword` stores SHA-256 `passwordResetTokenHash` with 30-min expiry, but no mailer library sends the link to the user. |
| **No Automated Razorpay Refund API Call** | Medium | `POST /bookings/:id/cancel` marks `paymentStatus = "REFUNDED"` in DB without invoking `razorpay.payments.refund(...)`; real refunds must be issued manually in Razorpay Dashboard. |
| **No CAPTCHA / Account Lockout** | Low | Brute-force protection relies on `60 req / 15 min` rate limiting only. |
| **Admin Delete Actions Not Audited** | Low | `approveHost`, `rejectHost`, `suspendHost`, and `updateUserRole` log to `AdminAuditLogs`, whereas `deleteUser` and `deleteListing` in `controllers/admin.js` do not write audit log rows. |
