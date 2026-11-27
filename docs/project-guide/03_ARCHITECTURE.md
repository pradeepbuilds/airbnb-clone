# 03 — System Architecture

## High-Level Architecture

```mermaid
flowchart TD
    Browser["Browser Client\n(EJS HTML · Bootstrap 5 · script.js · checkout.js)"]
    Express["Express 5 Server\n(index.js)"]
    GlobalMW["Global Middleware\nHelmet CSP · RateLimit · express-session\nPassport · flash · method-override"]
    RouteMW["Route Middleware (middleware.js)\nisLoggedIn · isHost · isHostAccount\nisOwner · isAdmin · isReviewAuthor · Joi"]
    Controllers["Controllers (controllers/*)\nlistings · bookings · payments\nadmin · host · users · reviews · extra"]
    Models["Sequelize ORM (models/db.js)\n11 Models + Associations"]
    NeonDB["Neon PostgreSQL\nWanderLust Tables + Triggers + Sessions\n(+ Unrelated Shared App Tables)"]
    Razorpay["Razorpay API (Test Mode)\norders.create() & payments.fetch()"]
    Storage["Local Disk Storage (utils/objectStorage.js)\nstorage/avatars/ (Public)\nstorage/verifications/ (Private Stream)"]
    Cache["In-Memory Cache\n(utils/cache.js · 60s TTL)"]

    Browser -->|"HTTP + wanderlust_sid Cookie"| Express
    Express --> GlobalMW
    GlobalMW --> RouteMW
    RouteMW --> Controllers
    Controllers --> Cache
    Controllers --> Models
    Models -->|"Parameterized SQL"| NeonDB
    Controllers -->|"Test Mode SDK"| Razorpay
    Controllers -->|"Magic-byte validated buffers"| Storage
    Controllers -->|"res.render() / JSON"| Browser
```

---

## Application Layers

### 1. Entry Point (`index.js`)
Configures and boots the Express server:
- Validates `DB_URL` presence and requires strong `SESSION_SECRET` (`>= 32` chars) when `NODE_ENV === "production"`.
- Configures `trust proxy`, EJS (`ejs-mate`), JSON parser (capturing `req.rawBody` on `/payments/razorpay/webhook`), URL-encoded parser, `methodOverride("_method")`, and static serving from `public/`.
- Registers a restricted media route `GET /media/:folder/:filename` serving **only** `avatars` and `listings` folders (strictly blocking `verifications` and path traversal).
- Configures `helmet` Content Security Policy, `authLimiter`, `paymentLimiter`, `connect-pg-simple` session store (`wanderlust_sid`), and Passport `LocalStrategy`.
- Populates `res.locals` (`success`, `error`, `currUser`, `isSuperAdmin`, `isApprovedHost`, `unreadCount`) for every request.
- Mounts root routes (`/`, `/home`, `/health`) and modular routers, followed by 404 and universal JSON/EJS error handlers.

### 2. Middleware Layer (`middleware.js` & `schema.js`)
Guards routes before controllers run:
- `isLoggedIn`: Verifies `req.isAuthenticated() && req.user` and `accountStatus === "ACTIVE"`.
- `isOwner`: Ensures `listing.ownerId === req.user.id` AND `isApprovedHostUser(req.user)` (or `isSuperAdminUser(req.user)`).
- `isHost`: Allows `isSuperAdminUser(req.user)` or `isApprovedHostUser(req.user)`; redirects `PENDING`/`REJECTED`/`SUSPENDED` hosts to `/host/verification-pending` or `/host/verification-status`, and blocks guests with 403/redirect.
- `isHostAccount`: Allows any active `HOST` (even `PENDING`/`REJECTED`) or Super Admin — used exclusively for `/host/verification*` routes.
- `isAdmin`: Enforces `isSuperAdminUser(req.user)` (active + `role === "SUPER_ADMIN"` + exact lowercase email match with `process.env.SUPER_ADMIN_EMAIL`).
- `isReviewAuthor`: Restricts review deletion to `review.authorId === req.user.id` or Super Admin.
- `validateListing`, `validateReview`, `validateBooking`: Validate inputs against Joi schemas in `schema.js`.

### 3. Routing & Controller Layers (`routes/` & `controllers/`)
- `routes/` contains 8 thin routers (`user.js`, `listing.js`, `review.js`, `booking.js`, `payment.js`, `admin.js`, `host.js`, `extra.js`) plus Multer upload error handling wrappers in `routes/user.js` and `routes/host.js`.
- `controllers/` implements domain logic across 8 files (`users.js`, `listings.js`, `bookings.js`, `payments.js`, `admin.js`, `host.js`, `reviews.js`, `extra.js`).

### 4. Model & Database Layer (`models/db.js` + `migrations/`)
- `models/db.js` configures Sequelize for Neon PostgreSQL, defines all 11 models, establishes associations, attaches `User.register` and `User.prototype.validPassword`, and exposes Sequelize compatibility helpers.
- Legacy model files (`models/user.js`, `models/listings.js`, etc.) simply re-export from `models/db.js`.

### 5. View Layer (`views/`)
Server-rendered EJS templates arranged into 4 `ejs-mate` layouts:

```mermaid
flowchart LR
    Boiler["views/layouts/boilerplate.ejs\n(Navbar + Flash + Footer)"]
    Auth["views/layouts/auth.ejs\n(Glass header + optional Travel Video,\nno main navbar)"]
    Host["views/layouts/host.ejs\n(Host Sidebar + Mobile Offcanvas)"]
    Admin["views/layouts/admin.ejs\n(Admin Sidebar + Mobile Offcanvas)"]

    Boiler --> V1["pages/landing.ejs · pages/home.ejs\nlistings/* · bookings/*\nusers/profile · users/dashboard · extra/*"]
    Auth --> V2["users/login.ejs · users/signup.ejs\nusers/forgot-password · users/reset-password\nhost/verification-form · verification-pending · verification-status"]
    Host --> V3["host/dashboard.ejs · host/listings.ejs\nhost/bookings.ejs · listings/new & edit (host)"]
    Admin --> V4["admin/dashboard.ejs\nlistings/new & edit (when Super Admin)"]
```

---

## Listing Discovery & Caching Flow

```mermaid
sequenceDiagram
    participant G as Guest Browser
    participant E as Express (controllers/listings.js)
    participant Cache as MemoryCache (utils/cache.js)
    participant DB as Neon PostgreSQL

    G->>E: GET /listings?category=Beachfront&search=Goa&minPrice=1000
    E->>E: Build Sequelize where ({ status: 'APPROVED', ... })
    E->>Cache: cache.get(`listings_${JSON.stringify(where)}`)
    alt Cache HIT (within 60s TTL)
        Cache-->>E: Return cached listings
    else Cache MISS
        E->>DB: Listing.findAll({ where, include: owner, order: createdAt DESC })
        DB-->>E: Approved matching rows
        E->>Cache: cache.set(cacheKey, allListings, 60)
    end
    E-->>G: Render views/listings/index.ejs
```

When a listing is created, updated, or deleted via `controllers/listings.js`, `cache.flushPrefix("listings_")` clears cached listing queries.

---

## Shared Travel Video Architecture

One optimized local asset pair (`public/videos/travel-map-bg.mp4` and `public/videos/travel-map-poster.jpg`) is reused via `views/includes/travel-video-bg.ejs` across:
1. Landing page (`views/pages/landing.ejs` — `overlayVariant: 'hero'`)
2. Home page (`views/pages/home.ejs` — `overlayVariant: 'hero'`)
3. Listings index banner (`views/listings/index.ejs` — `overlayVariant: 'listing'`)
4. Login & Signup pages (`views/users/login.ejs`, `views/users/signup.ejs` via `layouts/auth.ejs` when `useTravelVideo: true` is passed by `users.js`)

`public/js/script.js` automatically pauses the video and switches to the static poster (`travel-video-fallback`) when `prefers-reduced-motion: reduce`, small viewports (`<= 767.98px`), `navigator.connection.saveData`, or video load error is detected.
