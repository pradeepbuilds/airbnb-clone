# WanderLust — Production-Ready Full-Stack Accommodations Platform (Airbnb Architecture)

An enterprise-grade, secure, multi-role accommodations and vacation rental platform inspired by Airbnb, built with **Node.js, Express 5, EJS (ejs-mate), MongoDB/Mongoose, Vanilla CSS design tokens, Bootstrap 5.3 utilities, Leaflet OpenStreetMap, and simulated Stripe payment infrastructure**.

---

## 🌟 Feature Overview

### 1. Authentication, Authorization & Roles
- **Multi-Role RBAC System**:
  - **Guest**: Browse listings, search/filter, reserve stays, checkout via Stripe, view printable tax invoices, manage wishlists, chat with hosts, and leave reviews.
  - **Host**: Create and manage properties, upload photo galleries, configure pricing and amenities, manage incoming guest reservations, view payout statistics, and reply to guest reviews.
  - **Admin**: Platform oversight, revenue KPI analytics, change user roles, remove abusive accounts, and moderate listings.
- **Session Security**:
  - Persistent MongoDB session store via `connect-mongo`.
  - HTTP-only, secure, scoped session cookies.
  - Automatic post-registration login and smart redirect memory (`saveRedirectUrl`).

### 2. Homepage, Search & Geolocation Maps
- **Airbnb Category Carousel**: Filter by Trending, Beachfront, Rooms, Iconic Cities, Mountains, Castles, Amazing Pools, Camping, Farms, Arctic, Villas, and Cabins.
- **Dynamic Tax Toggle**: "Display total before taxes" switch that live-updates prices with 18% GST calculation.
- **Multi-Currency Converter**: Live currency switching between **₹ INR**, **$ USD**, **€ EUR**, and **£ GBP** with instant client-side recalculation.
- **Interactive OpenStreetMap (Leaflet)**:
  - Toggle between **Grid View** and **Global Map View** on the homepage with interactive popup cards.
  - Individual listing show pages render pinpoint location coordinates.

### 3. Listings & Host Operations
- **Rich Schema**: Titles, descriptions, multi-image gallery, category tagging, capacity parameters (max guests, bedrooms, bathrooms), and amenities tags.
- **Pricing Logic**: Base nightly rate, standard cleaning fee, and platform service fee.
- **Owner Isolation**: Strict middleware verification ensures only the property owner or an administrator can modify or delete listings.

### 4. Booking Engine & Stripe Checkout
- **Date Range Picker**: Check-in and check-out validation with double-booking prevention.
- **Live Reservation Calculator**: Sticky booking widget recalculates nights, base rate, fees, and grand totals in real-time.
- **Stripe Checkout Simulation**: Complete payment ledger recording transaction IDs and generating unique invoice numbers (`INV-2026-XXXXXX`).
- **Printable Tax Invoices**: Formatted, print-ready tax invoice receipts with breakdowns of rates, fees, taxes, and paid status stamp (`/payments/invoices/:id`).
- **Cancellations & Refunds**: Guests can cancel reservations, triggering instant status updates to "Refunded" and dispatching host notifications.

### 5. Reviews, Ratings & Host Engagement
- **Star Rating Selector**: 1 to 5 star rating widget with feedback submission.
- **Calculated Rating Averages**: Listing show pages compute average scores across all verified reviews.
- **Host Responses**: Property hosts can publish official replies beneath guest reviews.
- **Moderation**: Review authors and administrators can delete reviews.

### 6. Administrator Governance Control Center
- **Executive Metrics**: Gross platform volume, total registered users, active hosts, listed spaces, and total reservations.
- **User Governance**: Change user roles on the fly (Guest ↔ Host ↔ Admin) or remove accounts.
- **Content Moderation**: Instant administrative listing removal.
- **Live Booking Stream**: Real-time overview of platform reservation traffic.

### 7. Additional Platform Services
- **Wishlist / Favorites**: Heart toggle on all cards saves properties directly to `/wishlist`.
- **Direct Messaging**: Dedicated inquiry chat window between guests and hosts per property (`/messages/:listingId`).
- **In-App Notifications**: Real-time notification feed for confirmed bookings, reviews, host replies, and messages.

---

## 🛠️ Technology Stack

| Layer | Technologies |
|---|---|
| **Runtime & Backend** | Node.js v18+ / v20+ / v24+, Express 5 |
| **View Engine** | EJS, `ejs-mate` layouts |
| **Database & ORM** | PostgreSQL (Neon Serverless SQL / AWS RDS), Sequelize 6 ORM, `pg` |
| **Session & Auth** | `express-session`, `connect-pg-simple` (PostgreSQL session store), `bcryptjs`, `passport`, `passport-local` |
| **Payment Gateways** | Razorpay (UPI, Netbanking, Cards) + Simulated Stripe Engine |
| **Security & Headers** | `helmet` (CSP configured for CDN assets & payment SDKs), `express-rate-limit` |
| **Validation** | `joi` v18 (schemas for listings, reviews, bookings, users) |
| **Maps & Tiles** | Leaflet 1.9, OpenStreetMap |
| **Styling** | Vanilla CSS design tokens + Bootstrap 5.3 + FontAwesome 6.6 |
| **Testing** | Node native test runner (`node --test`) |
| **CI/CD** | GitHub Actions (`.github/workflows/ci.yml`) |

---

## 🚀 Quick Start Guide

### 1. Prerequisites
- **Node.js**: v18.0.0 or higher
- **PostgreSQL**: Neon Serverless PostgreSQL (`neon.tech`) or local PostgreSQL 14+ instance

### 2. Installation
Clone the repository and install all dependencies:
```bash
git clone <repository-url>
cd AIRBNBProject
npm install
```

### 3. Environment Configuration
Create a `.env` file in the root directory (refer to `.env.example`):
```env
PORT=8080
NODE_ENV=development
DB_URL=postgresql://neondb_owner:<password>@<neon-host>/neondb?sslmode=require
SESSION_SECRET=super_secret_airbnb_production_key_987654321
RAZORPAY_KEY_ID=your_razorpay_key_id
RAZORPAY_KEY_SECRET=your_razorpay_key_secret
```

### 4. Database Seeding (Demo Data)
Sync all PostgreSQL tables and populate with demo accounts, 29 global stays, reviews, bookings, and notifications:
```bash
npm run seed
```

### 5. Start the Server
- **Production mode**:
  ```bash
  npm start
  ```
- **Development mode (with file watcher)**:
  ```bash
  npm run dev
  ```
- Visit your browser at: **[http://localhost:8080](http://localhost:8080)**

---

## 🔑 Pre-Seeded Demo Accounts

Use these accounts to instantly test role-based dashboards and workflows:

| Role | Username | Password | Access Capabilities |
|---|---|---|---|
| **Administrator** | `admin` | `admin123` | Full access to `/admin`, KPI metrics, role switcher, property moderation |
| **Host (Superhost)** | `host_john` | `password123` | Create listings (`/listings/new`), host dashboard (`/dashboard`), reply to reviews |
| **Guest** | `guest_sarah` | `password123` | Book stays, Razorpay checkout, `/bookings`, `/wishlist`, `/messages`, `/notifications` |

> *Tip: The Login page (`/login`) includes quick 1-click test credential buttons to auto-fill these credentials.*

---

## 🧪 Automated Testing

Run the automated test suite covering geocoding, cache invalidation, and Joi validation schemas:
```bash
npm test
```

Test output:
```
▶ Health check & Geocoder utility tests
  ✔ Geocoder returns valid lat/lng coordinates for known cities
  ✔ Geocoder falls back gracefully on unknown locations
▶ Cache utility tests
  ✔ Sets and retrieves cached values within TTL
  ✔ Flushes keys by prefix
▶ Joi validation schemas tests
  ✔ Listing schema accepts valid listing input
  ✔ Listing schema rejects negative price
  ✔ Review schema enforces rating bounds (1 to 5)
  ✔ Booking schema validates checkIn and checkOut order
ℹ tests 11, pass 11, fail 0
```

---

## 🔒 Production Hardening & Security

1. **Helmet HTTP Headers**: Configured Content Security Policy (CSP) allowing scripts, styles, fonts, and tiles from verified CDNs and Razorpay/Stripe SDKs without blocking.
2. **Rate Limiting**: Brute-force protection on authentication routes (`/login` and `/signup`) capped at 100 requests per 15-minute window per IP.
3. **Session Persistence**: Sessions are saved to PostgreSQL via `connect-pg-simple`, preventing memory exhaustion and supporting multi-process cloud deployments.
4. **Input Validation**: All incoming requests pass strict Joi schema validation before hitting database operations.
5. **Role-Based Middlewares**: `isLoggedIn`, `isOwner`, `isReviewAuthor`, `isHost`, and `isAdmin` guard each route.
6. **Health Monitoring**: Dedicated health check endpoint at `GET /health` returns JSON uptime and database connectivity metrics.

---

## 🚢 Production Deployment Guidelines

### 1. PostgreSQL Database Setup (Neon / Supabase / AWS RDS)
1. Create a free PostgreSQL instance on [Neon](https://neon.tech).
2. Copy the Connection URI (e.g., `postgresql://user:pass@ep-xyz.aws.neon.tech/neondb?sslmode=require`).
3. Set `DB_URL` in your production environment variables.

### 2. Push to GitHub
```bash
git init
git add .
git commit -m "feat: production-ready WanderLust with PostgreSQL, Razorpay & responsive UI"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo-name>.git
git push -u origin main
```

### 3. Deploy to Render / Railway
- **Build Command**: `npm install`
- **Start Command**: `npm start`
- **Environment Variables**:
  - `NODE_ENV=production`
  - `PORT=8080` (or let Render set $PORT automatically)
  - `DB_URL=postgresql://...`
  - `SESSION_SECRET=your-random-session-secret`
  - `RAZORPAY_KEY_ID=your_razorpay_key_id`
  - `RAZORPAY_KEY_SECRET=your_razorpay_key_secret`

---

## 📄 License
ISC License © 2026 Pradeep Sanap & WanderLust Contributors.
