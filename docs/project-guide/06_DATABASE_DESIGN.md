# 06 — Database Design

## Overview

WanderLust runs on **Neon PostgreSQL** accessed via Sequelize ORM (`models/db.js`). Its tables coexist in the `public` schema alongside unrelated tables from another application (`_prisma_migrations`, `institutes`, `users`, `faculty_permissions`, `subscriptions`, `platform_earnings`, `onboarding_jobs`, `login_attempts`). All migrations are non-destructive and reversible, tracked in `"wanderlust_migrations"`.

---

## Tables (11 Sequelize Models + 2 Infrastructure Tables)

### 1. `Users`
| Column | Type | Notes |
|---|---|---|
| `id` | `UUID` (PK) | `DataTypes.UUIDV4` |
| `username` | `STRING` (unique, NOT NULL) | Public handle (`3–30` `[a-zA-Z0-9_]`) |
| `email` | `STRING` (unique, NOT NULL) | Plus case-insensitive unique index `idx_users_email_lower_unique` |
| `password` | `STRING` (NOT NULL) | `bcryptjs` hash (`12` salt rounds) |
| `role` | `STRING(32)` (NOT NULL) | Default `'GUEST'`; CHECK `('SUPER_ADMIN', 'GUEST', 'HOST')` |
| `hostStatus` | `STRING(32)` (NOT NULL) | Default `'NONE'`; CHECK `('NONE', 'PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')` |
| `accountStatus` | `STRING(32)` (NOT NULL) | Default `'ACTIVE'`; CHECK `('ACTIVE', 'SUSPENDED')` |
| `name`, `bio`, `phone` | `STRING` / `TEXT` | Profile attributes |
| `avatar`, `avatarUrl`, `avatarKey`, `storageProvider` | `STRING` / `TEXT` | Active avatar stored via `avatarUrl` (`/media/avatars/...`) and `avatarKey` |
| `isVerified` | `BOOLEAN` | Default `false` (`true` for approved hosts & Super Admin) |
| `preferredCurrency` | `STRING` | Default `'INR'` |
| `passwordResetTokenHash` | `STRING(128)` | SHA-256 hex digest of reset token |
| `passwordResetExpiresAt` | `DATE` | `30` minutes from `/forgot-password` (`24` hours from initial admin bootstrap if password omitted) |
| `lastLoginAt` | `DATE` | Updated in `LocalStrategy` on login |

### 2. `Listings`
| Column | Type | Notes |
|---|---|---|
| `id` | `UUID` (PK) | `DataTypes.UUIDV4` |
| `title`, `description` | `STRING` / `TEXT` | Property headline & details |
| `image`, `images` | `JSONB` | Single image `{url, filename}` (default Unsplash fallback) & gallery array |
| `price`, `cleaningFee`, `serviceFee` | `INTEGER` | Nightly rate & INR fees (`1000`, `500`, `300` defaults) |
| `location`, `country`, `address`, `city`, `state`, `postalCode` | `STRING` / `TEXT` | Address & destination metadata |
| `geometry`, `latitude`, `longitude`, `geocodeSource` | `JSONB` / `DOUBLE` / `STRING(32)` | Retained legacy coordinate columns (`latitude`/`longitude` stripped on new create/update after map removal) |
| `category`, `amenities` | `STRING` / `JSONB` | Category name & amenity tags |
| `maxGuests`, `bedrooms`, `bathrooms` | `INTEGER` | Capacity limits |
| `ownerId` | `UUID` (FK → `Users.id`) | Host/admin owner (`ON DELETE CASCADE`) |
| `status` | `STRING(32)` (NOT NULL) | Default `'PENDING'`; CHECK `('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')` |
| `rejectionReason`, `reviewedBy`, `reviewedAt` | `TEXT` / `UUID` / `DATE` | Moderation tracking |

### 3. `Reviews`
| Column | Type | Notes |
|---|---|---|
| `id` | `UUID` (PK) | `DataTypes.UUIDV4` |
| `comment` | `TEXT` (NOT NULL) | Guest review body |
| `rating` | `INTEGER` (NOT NULL) | `1` to `5` (`validate: { min: 1, max: 5 }`) |
| `authorId` | `UUID` (FK → `Users.id`) | `ON DELETE SET NULL` |
| `listingId` | `UUID` (FK → `Listings.id`) | `ON DELETE CASCADE` |
| `hostReply` | `JSONB` | `{ comment, repliedAt }` |

### 4. `Bookings`
| Column | Type | Notes |
|---|---|---|
| `id` | `UUID` (PK) | `DataTypes.UUIDV4` |
| `listingId` | `UUID` (FK → `Listings.id`) | Property reserved |
| `guestId` | `UUID` (FK → `Users.id`) | Booking guest |
| `checkIn`, `checkOut` | `DATE` (NOT NULL) | UTC reservation dates |
| `totalNights`, `guestCount` | `INTEGER` | Night count & guest headcount |
| `basePrice`, `cleaningFee`, `serviceFee`, `totalPrice`, `refundAmount` | `INTEGER` | Computed server-side totals in INR |
| `currency` | `STRING` | Default `'INR'` |
| `status` | `STRING` | Default `'PENDING'` (`PENDING`, `CONFIRMED`, `CANCELLED`, `FAILED`) |
| `paymentStatus` | `STRING` | Default `'PENDING'` (`PENDING`, `PAID`, `REFUNDED`, `CANCELLED`, `FAILED`) |
| `paymentMethod` | `STRING` | Default `'Razorpay Checkout'` (`'Razorpay (Test Mode)'` on orders) |
| `transactionId` | `STRING` (nullable) | Nullable after migration `006`; holds Razorpay payment ID once verified |
| `guestName`, `guestEmail`, `guestPhone`, `specialRequests` | `STRING` / `TEXT` | Checkout guest details |
| `cancelledAt`, `cancellationReason`, `expiresAt` | `DATE` / `TEXT` | Cancellation timestamps & 30-min pending expiry |

### 5. `Payments`
| Column | Type | Notes |
|---|---|---|
| `id` | `UUID` (PK) | `DataTypes.UUIDV4` |
| `bookingId` | `UUID` (FK → `Bookings.id`) | 1:1 with `Booking` (`ON DELETE CASCADE`) |
| `userId` | `UUID` (FK → `Users.id`) | Paying user |
| `amount`, `currency` | `INTEGER`, `STRING` | INR integer amount |
| `status` | `STRING` | `'CREATED'`, `'CAPTURED'`, `'FAILED'`, `'CANCELLED'`, `'REFUNDED'` |
| `paymentMethod`, `gateway` | `STRING` | Default `'Razorpay'`, gateway `'razorpay'` |
| `transactionId`, `razorpayOrderId`, `razorpayPaymentId` | `STRING` | Partial unique indexes `WHERE ... IS NOT NULL` (`idx_payments_*_unique`) |
| `razorpaySignature` | `STRING(256)` | Checkout HMAC-SHA256 signature |
| `failureReason`, `verifiedAt`, `metadata`, `invoiceNumber`, `receiptUrl` | `TEXT` / `DATE` / `JSONB` / `STRING` | `invoiceNumber` is unique (`INV-YYYY-XXXXXX`) |

### 6. `PaymentWebhookEvents`
| Column | Type | Notes |
|---|---|---|
| `id` | `UUID` (PK) | `DataTypes.UUIDV4` |
| `eventId` | `STRING(160)` (UNIQUE) | `x-razorpay-event-id` or SHA-256 fallback key preventing duplicate processing |
| `eventType`, `razorpayOrderId`, `razorpayPaymentId` | `STRING` | Event metadata (`payment.captured`, `order.paid`, `payment.failed`) |
| `payload`, `processedAt` | `JSONB`, `DATE` | Raw JSON payload & timestamp (`timestamps: false`) |

### 7. `Notifications`
`id` (UUID), `recipientId` (FK → `Users`), `senderId` (FK → `Users`), `type` (`'system'`, `'booking'`, `'review'`, `'message'`), `title`, `message`, `link`, `read` (`BOOLEAN`).

### 8. `Messages`
`id` (UUID), `listingId` (FK → `Listings`), `senderId` (FK → `Users`), `receiverId` (FK → `Users`), `text`, `read` (`BOOLEAN`).

### 9. `Wishlists`
`id` (UUID), `userId` (FK → `Users`), `listingId` (FK → `Listings`).

### 10. `HostVerifications`
`id` (UUID), `userId` (FK → `Users`), `legalName`, `businessName`, `phone`, `address`, `idType`, `idNumberLast4`, `documents` (`JSONB` array), `notes`, `status` (CHECK `'PENDING'`, `'APPROVED'`, `'REJECTED'`, `'SUSPENDED'`), `rejectionReason`, `reviewedBy` (FK → `Users`), `reviewedAt`, `submittedAt`, `resubmissionCount`.

### 11. `AdminAuditLogs`
`id` (UUID), `adminId` (FK → `Users`, `ON DELETE RESTRICT`), `action` (`HOST_APPROVED`, `HOST_REJECTED`, `HOST_SUSPENDED`, `USER_ROLE_UPDATED`), `targetType`, `targetId`, `reason`, `metadata` (`JSONB`), `createdAt` (`updatedAt: false`).

### 12–13. Infrastructure Tables
- `"session"`: Managed by `connect-pg-simple` (`createTableIfMissing: true`).
- `"wanderlust_migrations"`: Tracks applied migration filenames (`name` PK, `appliedAt`).

---

## Entity-Relationship Diagram

```mermaid
erDiagram
    Users ||--o{ Listings : "owns (ownerId)"
    Users ||--o{ Listings : "reviews (reviewedBy)"
    Users ||--o{ Bookings : "books (guestId)"
    Users ||--o{ Reviews : "writes (authorId)"
    Users ||--o{ Payments : "pays (userId)"
    Users ||--o{ HostVerifications : "submits (userId)"
    Users ||--o{ AdminAuditLogs : "logs (adminId)"
    Users ||--o{ Notifications : "receives (recipientId)"
    Users ||--o{ Messages : "sends/receives"
    Users ||--o{ Wishlists : "saves"

    Listings ||--o{ Reviews : "has"
    Listings ||--o{ Bookings : "reserved by"
    Listings ||--o{ Messages : "about"
    Listings ||--o{ Wishlists : "saved in"

    Bookings ||--o| Payments : "paid via"
```

---

## PostgreSQL Database Triggers

1. **Approved Host Guard (`trg_enforce_approved_host_for_listings` — Migration `003`)**:
   - `BEFORE INSERT OR UPDATE ON "Listings"`. Ensures `ownerId` belongs to an `ACTIVE` `APPROVED` `HOST` or `SUPER_ADMIN` (while allowing Super Admin moderation updates via `reviewedBy`).
2. **Confirmed Booking Overlap Guard (`trg_prevent_overlapping_confirmed_bookings` — Migration `006`)**:
   - `BEFORE INSERT OR UPDATE ON "Bookings"`. Whenever `UPPER(NEW."status") = 'CONFIRMED'`, verifies `NEW."checkOut" > NEW."checkIn"` and checks for any overlapping `'CONFIRMED'` row (`b."checkIn" < NEW."checkOut" AND b."checkOut" > NEW."checkIn"`). Pending/abandoned checkouts do not block other guests until confirmed.

---

## Actual Migrations (`migrations/`)

Executed in sorted order by `migrations/runner.js`:

| Migration File | Summary |
|---|---|
| `001_phase1_users_auth_hardening.js` | Adds auth/avatar/reset columns to `"Users"`, drops fake avatar default, normalizes roles, adds CHECK constraints & `idx_users_email_lower_unique`. |
| `002_phase1_host_verifications.js` | Creates `"HostVerifications"` table + status CHECK constraint + indexes. |
| `003_phase1_listings_approval_and_db_guard.js` | Adds moderation columns to `"Listings"`, sets default `'PENDING'`, creates `trg_enforce_approved_host_for_listings`. |
| `004_phase1_admin_audit_logs.js` | Creates `"AdminAuditLogs"` table + indexes. |
| `005_phase4_listing_coordinates.js` | Adds `address`, `city`, `state`, `postalCode`, `latitude`, `longitude`, `geocodeSource` & coordinate CHECK constraints to `"Listings"`. |
| `006_phase5_razorpay_and_booking_safety.js` | Adds Razorpay/cancellation/expiry columns to `"Bookings"` & `"Payments"`, nullable `transactionId`, partial unique indexes, `"PaymentWebhookEvents"`, and `trg_prevent_overlapping_confirmed_bookings`. |
