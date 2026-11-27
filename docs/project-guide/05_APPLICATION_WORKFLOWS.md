# 05 — Application Workflows

All 7 workflows below reflect exact routes, controllers, status transitions, and edge-case handlers present in the source code.

---

## 1. User Registration & Authentication Flow

```mermaid
flowchart TD
    A([User submits POST /signup]) --> B{Raw role is ADMIN or SUPER_ADMIN?}
    B -- Yes --> B1[403 Forbidden: Public admin registration prohibited]
    B -- No --> C{Joi signupSchema valid?}
    C -- No --> C1[400 Bad Request → Flash error & redirect /signup]
    C -- Yes --> D{Email matches SUPER_ADMIN_EMAIL\nor already exists\nor username exists?}
    D -- Reserved/Exists --> D1[403 or 409 Conflict → Flash error & redirect]
    D -- Unique & Allowed --> E[User.register hashes password with bcrypt 12 rounds\nGUEST: hostStatus='NONE' | HOST: hostStatus='PENDING']
    E --> F[req.session.regenerate prevents session fixation]
    F --> G[req.login serializes user.id into PostgreSQL session]
    G --> H{Role?}
    H -- HOST --> I[Redirect /host/verification]
    H -- GUEST --> J[Redirect /home]
```

On login (`POST /login`), `passport-local` authenticates by lowercase `email` + `user.validPassword(password)`, blocks non-`ACTIVE` accounts, updates `lastLoginAt`, regenerates the session while preserving `redirectUrl`, and `users.login` routes by role (`SUPER_ADMIN` → `/admin`, approved `HOST` → `/host/dashboard`, `HOST` without submission → `/host/verification`, `HOST` rejected/suspended → `/host/verification-status`, `HOST` pending → `/host/verification-pending`, `GUEST` → saved URL or `/home`).

---

## 2. Host Verification Lifecycle

```mermaid
flowchart TD
    A([Host accesses /host/verification]) --> B{req.user.hostStatus === APPROVED?}
    B -- Yes --> B1[Redirect /dashboard]
    B -- No --> C{Existing verification &\nhostStatus === PENDING?}
    C -- Yes --> C1[Redirect /host/verification-pending]
    C -- No --> D[Host fills legalName, businessName, phone,\naddress, idType, idNumber & uploads 1-4 files]
    D --> E[POST /host/verification\nMulter memoryStorage max 4 files x 10MB]
    E --> F{hostVerificationSchema &\nmagic-byte validation pass?}
    F -- No --> F1[Delete partial uploads → Redirect /host/verification]
    F -- Yes --> G[Save files privately in storage/verifications/\nStore idNumberLast4 only]
    G --> H[Sequelize Transaction:\nINSERT HostVerification status='PENDING'\nUPDATE User hostStatus='PENDING', name, phone\nNotify SUPER_ADMIN_EMAIL if exists]
    H --> C1

    I([Admin opens /admin]) --> J{Admin moderation}
    J -- POST /admin/hosts/:userId/approve --> K[Transaction: User hostStatus='APPROVED', isVerified=true\nHostVerification status='APPROVED'\nAdminAuditLog 'HOST_APPROVED' + Notification]
    J -- POST /admin/hosts/:userId/reject --> L[Requires reason >= 5 chars\nTransaction: hostStatus='REJECTED', isVerified=false\nHostVerification rejectionReason\nAdminAuditLog 'HOST_REJECTED' + Notification]
    J -- POST /admin/hosts/:userId/suspend --> M[Transaction: hostStatus='SUSPENDED', isVerified=false\nHostVerification status='SUSPENDED'\nAdminAuditLog 'HOST_SUSPENDED']
```

Verification files are streamed only through `GET /host/verification/documents/:verificationId/:docIndex` when `req.user.id === verification.userId` or `isSuperAdminUser(req.user)`.

---

## 3. Property Listing Creation Flow

```mermaid
flowchart TD
    A([Authenticated user visits /listings/new]) --> B{isHost middleware passes?\nApproved HOST or SUPER_ADMIN}
    B -- No GUEST --> B1[Redirect /listings or 403]
    B -- No unapproved HOST --> B2[Redirect /host/verification-pending or verification-status]
    B -- Yes --> C[Submit POST /listings]
    C --> D[validateListing parses comma-separated amenities\n& validates schema.js listingSchema]
    D --> E[controllers/listings.js createListing\nStrips client status, reviewedBy, lat/lng fields\nAccepts listing image URL or uses default Unsplash URL]
    E --> F{isSuperAdminUser?}
    F -- Yes --> G[Listing created with status = 'APPROVED'\nVisible immediately on /listings]
    F -- No Approved HOST --> H[Listing created with status = 'PENDING'\nVisible to owner/admin; hidden from public index]
    G --> I[PostgreSQL trigger trg_enforce_approved_host_for_listings\nconfirms ownerId is active APPROVED HOST or SUPER_ADMIN]
    H --> I
    I --> J[cache.flushPrefix 'listings_' & redirect /listings/:id]
```

> **Note:** `Listing.status` supports `'PENDING'`, `'APPROVED'`, `'REJECTED'`, and `'SUSPENDED'`, and `POST /listings` accepts image URLs (not uploaded binary files). The admin console currently supports deleting listings (`POST /admin/listings/:listingId/delete`) rather than a dedicated HTTP route to approve pending host listings.

---

## 4. Guest Checkout & Booking Initialization Flow

```mermaid
flowchart TD
    A([Guest selects checkIn, checkOut, guestCount\non /listings/:id]) --> B[GET /bookings/listings/:id/checkout]
    B --> C{isLoggedIn?}
    C -- No --> C1[Save redirectUrl → Redirect /login]
    C -- Yes --> D{Listing status === APPROVED?}
    D -- No --> D1[Flash error → Redirect /listings]
    D -- Yes --> E{Dates valid & guestCount <= maxGuests?}
    E -- No --> E1[Flash error → Redirect /listings/:id]
    E -- Yes --> F{Existing CONFIRMED booking overlaps?\ncheckIn < endDate AND checkOut > startDate}
    F -- Conflict --> F1[Flash error → Redirect /listings/:id]
    F -- Clear --> G[Calculate totalNights, basePrice, cleaningFee, serviceFee, totalPrice\nCheck Razorpay Test Mode config]
    G --> H[Render views/bookings/checkout.ejs\nLoad checkout.razorpay.com/v1/checkout.js + /js/checkout.js]
```

Direct form submission to `POST /bookings` is intentionally blocked (`400`: `"Direct unpaid booking submission is disabled. Please complete payment via Razorpay Checkout."`).

---

## 5. Razorpay Order, Verification & Webhook Lifecycle

```mermaid
flowchart TD
    A([Guest clicks Pay on checkout.ejs]) --> B[checkout.js POST /payments/razorpay/create-order]
    B --> C{Valid razorpayOrderSchema,\nAPPROVED listing, dates, maxGuests,\nno CONFIRMED overlap, amount >= 1 INR?}
    C -- No --> C1[400/404/409/503 JSON error banner with Retry]
    C -- Yes --> D[rzp.orders.create amount in paise, INR\nTransaction: INSERT Booking status='PENDING', expiresAt=+30m\nINSERT Payment status='CREATED', invoiceNumber]
    D --> E[Return JSON bookingId, orderId, amountPaise, keyId]
    E --> F[Open window.Razorpay modal]

    F -- User pays --> G[checkout.js POST /payments/razorpay/verify]
    G --> H{verifyCheckoutSignature\ntiming-safe HMAC-SHA256 valid?}
    H -- No --> H1[Mark non-captured Payment FAILED → 400 JSON]
    H -- Yes --> I[rzp.payments.fetch paymentId\nVerify order_id, INR, captured/authorized]
    I --> J[confirmBookingAndPayment Transaction LOCK.UPDATE:\nCheck exact paise amount, idempotency, re-check CONFIRMED overlap\nDB trigger trg_prevent_overlapping_confirmed_bookings enforces safety]
    J -- Success --> K[Payment CAPTURED, Booking CONFIRMED/PAID\nNotify host → Redirect /bookings/:id/confirmation]

    F -- Modal closed --> L[checkout.js POST /payments/razorpay/cancel\nPayment CANCELLED, Booking CANCELLED]
    F -- Payment failed --> M[checkout.js POST /payments/razorpay/fail\nPayment FAILED, Booking FAILED]

    W([Razorpay Server Webhook\nPOST /payments/razorpay/webhook]) --> W1{RAZORPAY_WEBHOOK_SECRET set\n& x-razorpay-signature valid?}
    W1 -- Missing secret / Invalid --> W2[503 or 400 JSON]
    W1 -- Valid --> W3{eventId exists in\nPaymentWebhookEvents?}
    W3 -- Duplicate --> W4[200 OK duplicate: true]
    W3 -- New --> W5[INSERT PaymentWebhookEvent\npayment.captured / order.paid → confirmBookingAndPayment\npayment.failed → mark FAILED]
```

---

## 6. Booking Cancellation Flow

```mermaid
flowchart TD
    A([Guest or Super Admin clicks Cancel\non /bookings]) --> B[POST /bookings/:id/cancel]
    B --> C{booking exists &\nguestId === req.user.id OR SUPER_ADMIN?}
    C -- No --> C1[404 redirect or 403 error]
    C -- Yes --> D{status is CONFIRMED or PENDING?}
    D -- No --> D1[Flash error: Only active bookings can be cancelled]
    D -- Yes --> E{checkIn > today UTC?}
    E -- No --> E1[Flash error: Cannot cancel on or after check-in date]
    E -- Yes --> F{paymentStatus === PAID?}
    F -- Yes --> G[Booking status='CANCELLED', paymentStatus='REFUNDED'\nrefundAmount=totalPrice, Payment status='REFUNDED'\n⚠️ Razorpay Refund API NOT called automatically]
    F -- No --> H[Booking status='CANCELLED', paymentStatus='CANCELLED'\nrefundAmount=0, Payment status='CANCELLED']
    G --> I[Notify listing owner → Flash success → Redirect /bookings]
    H --> I
```

---

## 7. Admin Governance Workflow

```mermaid
flowchart TD
    A([Super Admin loads GET /admin]) --> B[admin.dashboard queries KPI stats,\nrecent bookings (8), users (20),\nlistings (40, location-filtered), hostVerifications (25)]
    B --> C{Governance action}
    C --> D[Approve/Reject Host\nUpdates User + HostVerification + AdminAuditLog + Notification]
    C --> E[Suspend Host\nUpdates User + HostVerification + AdminAuditLog]
    C --> F[Update Role POST /admin/users/:userId/role\nAllows GUEST or HOST only, blocks SUPER_ADMIN target\nUpdates User + AdminAuditLog USER_ROLE_UPDATED]
    C --> G[Delete User POST /admin/users/:userId/delete\nBlocks self-delete & any SUPER_ADMIN user]
    C --> H[Delete Listing POST /admin/listings/:listingId/delete\nDeletes listing from DB]
```
