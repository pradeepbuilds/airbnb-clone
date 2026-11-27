# 01 — Project Overview

## Problem Statement

Short-term property rental bookings require coordination across property discovery, host identity verification, date availability checks, online payment confirmation, and moderation. Without structured backend checks, booking platforms risk double-bookings, client-side price manipulation, unauthorized property creation, and exposed verification documents.

---

## Proposed Solution

**WanderLust** is a multi-role property rental and booking platform built around server-enforced workflows:

1. **Guests** search and filter approved accommodations, inspect pricing breakdowns, check date availability, and complete INR reservations via **Razorpay Checkout (Test Mode)** with backend signature and amount verification.
2. **Hosts** register as `HOST`, upload identity verification documents stored in a private disk folder, and after **Super Admin** approval (`APPROVED`), publish listings and monitor incoming reservations and earnings.
3. **Super Admin** (a single designated account validated against `SUPER_ADMIN_EMAIL`) accesses an isolated governance console to moderate host applications (`approve`/`reject`/`suspend`), adjust `GUEST`/`HOST` roles, and remove users or listings.

---

## Target Users

| User Role | Description | Entry Portal |
|---|---|---|
| **Guest** (`GUEST`) | Travelers browsing stays, booking reservations, writing reviews, messaging hosts, managing wishlists | `/home`, `/listings`, `/bookings`, `/dashboard` |
| **Host** (`HOST`) | Property owners submitting verification documents (`PENDING` → `APPROVED`) and managing listings/bookings | `/host/verification`, `/host/dashboard` |
| **Super Admin** (`SUPER_ADMIN`) | Single backend-bootstrapped administrator managing host verification queue, user roles, and listings | `/admin` |

---

## Project Objectives

1. Enforce server-side authentication (`Passport.js`, `bcryptjs`, PostgreSQL sessions via `connect-pg-simple`) and prevent session fixation.
2. Isolate access across Guests, unapproved/approved Hosts, and Super Admin via Express middleware and PostgreSQL triggers.
3. Implement a payment-first Razorpay booking lifecycle (`create-order` → Checkout modal → HMAC `verify` / `fail` / `cancel` + idempotent `webhook`), rejecting direct unpaid booking bypasses (`POST /bookings` returns `400`).
4. Prevent double-bookings of confirmed stays at both the application query layer and PostgreSQL trigger level (`trg_prevent_overlapping_confirmed_bookings`).
5. Protect host verification documents (`storage/verifications/`) behind authenticated owner/admin streaming (`/host/verification/documents/:verificationId/:docIndex`) rather than static URLs.
6. Validate uploaded binary files (avatars and host documents) using actual magic-byte inspection (`utils/objectStorage.js`).
7. Maintain non-destructive, reversible migrations (`migrations/runner.js`) on a shared Neon PostgreSQL database.

---

## Implemented Features (Verified Against Source Code)

### Guest & Public Features
- **Discovery & Search (`controllers/listings.js`)**: Public landing (`/`), guest home (`/home`), and filterable listings catalog (`/listings`) supporting keyword `search` (`Op.iLike` across title, location, city, state, address, country, description), `category`, `minPrice`, and `maxPrice`.
- **Listing Display & Pricing (`views/listings/show.ejs`, `public/js/script.js`)**: Nightly rate, cleaning fee, service fee, dynamic reservation calculator, client-side tax switch (18% GST toggle on cards) and client-side multi-currency display (`INR`, `USD`, `EUR`, `GBP`).
- **Checkout & Razorpay Test Mode (`controllers/bookings.js`, `controllers/payments.js`)**: Checkout page (`GET /bookings/listings/:id/checkout`), Razorpay order creation (`POST /payments/razorpay/create-order`), cryptographic signature + Razorpay API verification (`POST /payments/razorpay/verify`), failure/cancel lifecycle endpoints, and printable tax invoice (`GET /payments/invoices/:id`).
- **Booking Management**: View trips (`GET /bookings`), booking confirmation (`GET /bookings/:id/confirmation`), and pre-check-in cancellation (`POST /bookings/:id/cancel`).
- **Engagement**: Star ratings (1–5) & reviews (`POST /listings/:id/reviews`), delete own review, save favorites (`GET /wishlist`, `POST /wishlist/:id`), property inquiry messaging (`GET /messages`, `POST /messages`), and in-app notifications (`GET /notifications`).
- **Account Management**: Profile editor (`POST /profile`), profile avatar upload/replacement/deletion (`POST/DELETE /profile/avatar`), and SHA-256 token password reset routes (`/forgot-password`, `/reset-password/:token`).

### Host Features
- **Host Verification (`controllers/host.js`)**: Submit legal name, business name, phone, address, ID type (`PASSPORT`, `DRIVING_LICENSE`, `NATIONAL_ID`, `PAN`, `OTHER`), ID number (stores only last 4 characters `idNumberLast4`), and up to 4 JPG/PNG/WebP/PDF documents (max 10 MB each).
- **Host Portal (`views/host/`)**: Dedicated sidebar portal (`/host/dashboard`, `/host/listings`, `/host/bookings`) showing owned properties, incoming bookings, and total earnings from `CONFIRMED`/`COMPLETED` bookings.
- **Listing & Review Interaction**: Create/edit/delete own listings (new host listings start as `status: "PENDING"`), reply to guest reviews (`POST /listings/:id/reviews/:reviewId/reply`), and respond to guest message threads.

### Super Admin Features
- **Admin Console (`controllers/admin.js`, `routes/admin.js`)**: KPI stats (gross revenue from captured/succeeded payments, total users/hosts/pending verifications, listings, bookings), recent bookings, user list, location-filterable listing catalog, and host verification queue.
- **Moderation & Governance**: Approve, reject (with reason), or suspend hosts (with `HostVerification` update + `AdminAuditLog` entry + host notifications on approve/reject); toggle user roles (`GUEST` ↔ `HOST`) with audit log; delete non-admin users; delete any listing.

---

## Project Scope Summary

| Scope Area | Status | Notes |
|---|---|---|
| Role-isolated auth, 4 EJS layouts, travel video background | ✅ Implemented | Landing, home, listings index, login, signup share `travel-video-bg.ejs` |
| Host verification + private authenticated document streaming | ✅ Implemented | Stored under `storage/verifications/`, never served publicly |
| Razorpay Test Mode order/verify/webhook + printable invoice | ✅ Implemented | Strictly blocks `rzp_live_*` keys |
| Double-booking guard (app + PostgreSQL trigger) | ✅ Implemented | Protects against overlapping `CONFIRMED` reservations |
| Automated offline unit tests & GitHub Actions CI | ✅ Implemented | `npm test` runs 28 offline unit tests; `.github/workflows/ci.yml` configured |
| Email sending (SMTP) / password-reset email delivery | ❌ Not Implemented | Reset tokens are stored hashed in DB (`30`-min TTL) without email transport |
| Automated Razorpay Refund API call on cancellation | ❌ Not Implemented | Cancellation marks status `REFUNDED`/`CANCELLED` in DB only |
| Admin listing approval endpoint/UI | ⚠️ Incomplete | Host listings default to `PENDING`; admin dashboard only exposes listing deletion |
| Local file upload for listing photos | ❌ Not Implemented | Listings take `listing[image][url]` or default Unsplash fallback |
| Interactive maps & geocoding | 🚫 Removed | Deliberately removed; `/api/geocode/*` and Leaflet assets absent |
