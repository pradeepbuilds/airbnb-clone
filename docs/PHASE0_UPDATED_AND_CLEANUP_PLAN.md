# Updated Phase 0 Architecture, Migration & Demo Cleanup Plan (Neon PostgreSQL)

## 1. Confirmed Technology Stack (Zero Supabase)
- **Runtime & Web**: Node.js + Express 5 + EJS (`ejs-mate`) + Bootstrap 5.3
- **Database & ORM**: Neon PostgreSQL + Sequelize 6 + `pg`
- **Authentication & Sessions**: Passport.js (`passport-local`) + `bcryptjs` + `express-session` + `connect-pg-simple`
- **Payments**: Razorpay (TEST MODE ONLY, INR)
- **Maps**: OpenStreetMap + Leaflet + Photon (autocomplete) + Nominatim (cached individual lookups)
- **Object Storage**: Modular `utils/objectStorage.js` defaulting to local disk storage (`storage/`), ready for S3-compatible or Cloudinary adapters without changing application logic

---

## 2. Database Safety Commitments
Because the Neon PostgreSQL database shares `public` with unrelated application tables (`_prisma_migrations`, `institutes`, `users`, `faculty_permissions`, `subscriptions`, `platform_earnings`, `onboarding_jobs`, `login_attempts`):
- **Never** run `sequelize.sync({ force: true })` or `sequelize.sync({ alter: true })`
- **Never** execute `DROP TABLE` or `TRUNCATE` on existing tables
- **Never** touch unrelated application tables
- Use transactional, reversible Sequelize migrations tracked in `"wanderlust_migrations"`
- Take a full JSON snapshot of WanderLust tables in `backups/` prior to executing migrations

---

## 3. Phase 1 Database Migrations (Non-Destructive & Reversible)

| Migration | Scope | Impact on Existing Data |
|---|---|---|
| `001_phase1_users_auth_hardening.js` | Add `hostStatus`, `accountStatus`, `avatarUrl`, `avatarKey`, `storageProvider`, `passwordResetTokenHash`, `passwordResetExpiresAt`, `lastLoginAt` to `"Users"`; normalize `role` values (`SUPER_ADMIN`, `GUEST`, `HOST`); add PostgreSQL `CHECK` constraints; drop default fake Unsplash avatar string on `"Users".avatar` | Preserves all existing `"Users"` rows; maps legacy `'admin'` role away from `SUPER_ADMIN` unless email matches `SUPER_ADMIN_EMAIL`; does not delete any user, listing, booking, review, message, or payment |
| `002_phase1_host_verifications.js` | Create `"HostVerifications"` table (`userId`, `legalName`, `businessName`, `phone`, `address`, `idType`, `idNumberLast4`, `documents` JSONB, `notes`, `status`, `rejectionReason`, `reviewedBy`, `reviewedAt`, `submittedAt`, `resubmissionCount`) | Purely additive table |
| `003_phase1_listings_approval_and_db_guard.js` | Add `status` (`PENDING`, `APPROVED`, `REJECTED`, `SUSPENDED`, default `'PENDING'`), `rejectionReason`, `reviewedBy`, `reviewedAt` to `"Listings"`; mark existing 29 listings as `'APPROVED'` so public browsing continues uninterrupted; create PostgreSQL trigger `enforce_approved_host_for_listings` blocking non-admin listing inserts/approvals unless owner is an `ACTIVE` `APPROVED` host | Preserves all 29 listings (`ownerId`, `title`, `description`, `price`, `location`, `country`, `geometry`, `image`, etc. untouched) |
| `004_phase1_admin_audit_logs.js` | Create `"AdminAuditLogs"` table (`adminId`, `action`, `targetType`, `targetId`, `reason`, `metadata`, `createdAt`) | Purely additive table |

---

## 4. Separate Demo Data Cleanup Plan (For User Review — NOT Executed Yet)

### Identified Seeded Demo Records in Neon PostgreSQL
1. **`admin`** (`id: 8dbd7964-ed9d-49ec-a893-273dee6d956a`, `email: admin@wanderlust.com`)
   - Relationships: `0` listings, `0` bookings, `0` payments, `0` reviews, `0` notifications, `0` messages, `0` wishlists.
2. **`host_john`** (`id: 42d0ee30-152e-41a0-b67d-3ed110dfdc14`, `email: host_john@wanderlust.com`)
   - Relationships: **Owns all 29 `"Listings"`** (`Listings_ownerId_fkey` has `ON DELETE CASCADE`) + recipient of `1` notification (`929bc98b-22c2-4a41-82d9-452ec521d4f9`).
3. **`guest_sarah`** (`id: 770e76c1-49e4-4174-b820-0c48e51cb0fd`, `email: guest_sarah@wanderlust.com`)
   - Relationships: `1` booking (`4ad43f6b-e8e4-4aeb-b8f5-741a7aeaec3a`, `TXN_SEEDDEMO123`, `₹5,300`) + `1` payment (`d1bfd497-4af9-4b69-a265-3185f2da0390`, `INV-2026-881923`) + sender of `1` notification (`929bc98b...`).

### Proposed Safe Cleanup Steps (Pending Your Explicit Approval)
1. **Reassign Ownership Before Any User Deletion**:
   - Transfer `ownerId` of the 29 preserved listings from `host_john` to a designated verified host account or `pradeepsanap154@gmail.com` inside a transaction (`SELECT COUNT(*) FROM "Listings"` verified before and after = `29`).
2. **Delete Synthetic Seed Transaction Records (in FK order)**:
   - Delete notification `929bc98b-22c2-4a41-82d9-452ec521d4f9`
   - Delete payment `d1bfd497-4af9-4b69-a265-3185f2da0390` (`INV-2026-881923`, `TXN_SEEDDEMO123`)
   - Delete booking `4ad43f6b-e8e4-4aeb-b8f5-741a7aeaec3a` (`TXN_SEEDDEMO123`)
3. **Delete Seeded Demo Accounts & Clear Stale Demo Sessions**:
   - Verify `0` remaining FK references in `"Listings"`, `"Bookings"`, `"Payments"`, `"Reviews"`, `"Messages"`, `"Notifications"`, `"Wishlists"` for `8dbd7964...`, `42d0ee30...`, and `770e76c1...`.
   - Delete those 3 demo user rows from `"Users"` and clear stale rows from `session`.

> **Status**: Held for explicit review. Zero existing listings, bookings, reviews, messages, payments, or demo users are deleted in Phase 1.

---

## 5. Revised Authentication Implementation
- **Passport.js (`LocalStrategy`)**: Authenticate via **email** (case-insensitive) + bcrypt password comparison. Reject `SUSPENDED` accounts on login and deserialize.
- **Session Hardening**: Regenerate session on login (`req.session.regenerate`), clear old session data, enforce `httpOnly` and `sameSite: "lax"` (`secure: true` in production), require `SESSION_SECRET`.
- **Super Admin**: `SUPER_ADMIN_EMAIL=pradeepsanap154@gmail.com` configured server-side. Provisioned/linked exclusively via `scripts/bootstrapAdmin.js`. `isAdmin` middleware checks authenticated active session + `role === 'SUPER_ADMIN'` + matching `SUPER_ADMIN_EMAIL`.
- **Role Protection**: Public signup accepts `GUEST` or `HOST` only. Profile update accepts personal details only (`name`, `phone`, `bio`, `preferredCurrency`). Role changes by non-admin users are blocked at route/Joi/controller/DB levels.
- **Host Verification**: Host signup creates `role = 'HOST'`, `hostStatus = 'PENDING'`. Host submits verification form & private document(s) -> `HostVerifications` row created -> Admin approves/rejects/suspends -> `isApprovedHost` middleware + PostgreSQL trigger enforce that only `APPROVED` hosts (or `SUPER_ADMIN`) can create/edit/publish properties.
- **Password Reset**: Cryptographically random token stored SHA-256 hashed with 30-minute expiration and single-use invalidation.
