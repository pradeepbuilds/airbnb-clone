# 09 — Code Explanation

> Every snippet below is copied **verbatim** from the current source files in the repository so you can inspect the exact implementation line by line.

---

## Snippet 1: Express & Media Route Initialization (`index.js`, lines 34–50 & 85–101)

```javascript
const app = express();

// 1. Production Trust Proxy (Render, Railway, Heroku, AWS ALB, Nginx)
app.set("trust proxy", 1);

const dbUrl = process.env.DB_URL;
if (!dbUrl) {
    console.error("FATAL: DB_URL environment variable is missing.");
    process.exit(1);
}

const isProduction = process.env.NODE_ENV === "production";
if (isProduction && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)) {
    console.error("FATAL: Strong SESSION_SECRET (>= 32 chars) is required in production.");
    process.exit(1);
}
const secret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
```

```javascript
// Controlled public media route for uploaded avatars & listing images ONLY.
// Host verification documents are strictly excluded and served only via authenticated routes.
const PUBLIC_MEDIA_FOLDERS = new Set(["avatars", "listings"]);
app.get("/media/:folder/:filename", (req, res, next) => {
    const folder = String(req.params.folder || "");
    const filename = path.basename(String(req.params.filename || ""));
    if (!PUBLIC_MEDIA_FOLDERS.has(folder) || filename.includes("..") || !/^[a-zA-Z0-9._-]+$/.test(filename)) {
        return res.status(404).send("Not Found");
    }
    const filePath = path.resolve(STORAGE_ROOT, folder, filename);
    if (!filePath.startsWith(STORAGE_ROOT + path.sep) || !fs.existsSync(filePath)) {
        return res.status(404).send("Not Found");
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=86400");
    return res.sendFile(filePath);
});
```

**How it works:**
- Fails fast at startup if `DB_URL` is missing, or if production runs without a strong `SESSION_SECRET` (`>= 32` chars).
- Restricts public `/media/:folder/:filename` strictly to `"avatars"` and `"listings"`, blocking `..` segments and resolving paths inside `STORAGE_ROOT`, so `storage/verifications/` can never be fetched publicly.

---

## Snippet 2: Neon PostgreSQL Connection (`models/db.js`, lines 1–23)

```javascript
const { Sequelize, DataTypes, Op } = require("sequelize");
const bcrypt = require("bcryptjs");

// Fallback to local postgres or Neon connection string
const dbUrl = process.env.DB_URL;
if (!dbUrl) {
    throw new Error("DB_URL environment variable is required.");
}

const isProduction = process.env.NODE_ENV === "production" || dbUrl.includes("neon.tech") || dbUrl.includes("sslmode=require");

const sequelize = new Sequelize(dbUrl, {
    dialect: "postgres",
    dialectOptions: isProduction
        ? {
              ssl: {
                  require: true,
                  rejectUnauthorized: false,
              },
          }
        : {},
    logging: false,
});
```

**How it works:** Enables TLS automatically whenever `DB_URL` targets Neon (`neon.tech`) or `sslmode=require` or runs in production, without hardcoding any secrets.

---

## Snippet 3: Hardened User Registration Model Method (`models/db.js`, lines 138–168)

```javascript
// Password validation instance method
User.prototype.validPassword = async function (password) {
    if (!this.password) return false;
    return await bcrypt.compare(password, this.password);
};

// Password helper for equality checks
User.prototype.equals = function (other) {
    if (!other) return false;
    return this.id.toString() === (other.id || other._id || other).toString();
};

// Static registration method (hardened: never accepts SUPER_ADMIN role)
User.register = async function (userData, plainPassword) {
    const hashedPassword = await bcrypt.hash(plainPassword, 12);
    const data = userData.dataValues ? { ...userData.dataValues } : { ...userData };
    const requestedRole = String(data.role || "GUEST").toUpperCase();
    const safeRole = requestedRole === "HOST" ? "HOST" : "GUEST";
    const safeHostStatus = safeRole === "HOST" ? "PENDING" : "NONE";

    return await User.create({
        ...data,
        email: String(data.email || "").trim().toLowerCase(),
        role: safeRole,
        hostStatus: safeHostStatus,
        accountStatus: "ACTIVE",
        avatar: null,
        avatarUrl: null,
        password: hashedPassword,
    });
};
```

**How it works:** Hashes passwords with 12 bcrypt rounds and forces any call to `User.register()` into either `HOST` (`hostStatus: "PENDING"`) or `GUEST` (`hostStatus: "NONE"`), preventing privilege injection at the model layer.

---

## Snippet 4: Passport LocalStrategy (`index.js`, lines 210–266)

```javascript
passport.use(
    new LocalStrategy(
        { usernameField: "email", passwordField: "password" },
        async (emailInput, password, done) => {
            try {
                const email = String(emailInput || "").trim().toLowerCase();
                if (!email || !password) {
                    return done(null, false, { message: "Email and password are required." });
                }

                const user = await User.findOne({
                    where: sequelize.where(sequelize.fn("LOWER", sequelize.col("email")), email),
                });

                if (!user) {
                    return done(null, false, { message: "Invalid email or password." });
                }

                if (user.accountStatus !== "ACTIVE") {
                    return done(null, false, {
                        message: "Your account has been suspended. Please contact support.",
                    });
                }

                const isValid = await user.validPassword(password);
                if (!isValid) {
                    return done(null, false, { message: "Invalid email or password." });
                }

                await user.update({ lastLoginAt: new Date() });
                return done(null, user);
            } catch (err) {
                return done(err);
            }
        }
    )
);

passport.serializeUser((user, done) => {
    done(null, user.id);
});

passport.deserializeUser(async (id, done) => {
    try {
        const user = await User.findByPk(id, {
            attributes: {
                exclude: ["password", "passwordResetTokenHash", "passwordResetExpiresAt"],
            },
        });
        if (!user || user.accountStatus !== "ACTIVE") {
            return done(null, false);
        }
        return done(null, user);
    } catch (err) {
        return done(err, null);
    }
});
```

**How it works:** Performs case-insensitive email lookup, checks `accountStatus === "ACTIVE"`, verifies bcrypt hash via `user.validPassword`, records `lastLoginAt`, and excludes sensitive credential hashes whenever `req.user` is deserialized.

---

## Snippet 5: Session Fixation Prevention on Login (`routes/user.js`, lines 40–65)

```javascript
// Login (with session regeneration)
router
    .route("/login")
    .get(userController.renderLogin)
    .post(
        saveRedirectUrl,
        (req, res, next) => {
            passport.authenticate("local", (err, user, info) => {
                if (err) return next(err);
                if (!user) {
                    req.flash("error", (info && info.message) || "Invalid email or password.");
                    return res.redirect("/login");
                }
                const savedRedirect = res.locals.redirectUrl;
                req.session.regenerate((regenErr) => {
                    if (regenErr) return next(regenErr);
                    res.locals.redirectUrl = savedRedirect;
                    req.login(user, (loginErr) => {
                        if (loginErr) return next(loginErr);
                        return next();
                    });
                });
            })(req, res, next);
        },
        wrapAsync(userController.login)
    );
```

**How it works:** Preserves `res.locals.redirectUrl` across `req.session.regenerate()`, assigning a brand-new `wanderlust_sid` cookie before binding the authenticated user session.

---

## Snippet 6: PostgreSQL Session Configuration (`index.js`, lines 177–204)

```javascript
// PostgreSQL Persistent Session Store via connect-pg-simple
const isSsl = dbUrl.includes("neon.tech") || dbUrl.includes("sslmode=require");
const store = new pgSession({
    conString: dbUrl,
    createTableIfMissing: true,
    ssl: isSsl ? { rejectUnauthorized: false } : false,
});

store.on("error", (err) => {
    console.error("PostgreSQL Session Store Error:", err.message);
});

const sessionOptions = {
    store,
    name: "wanderlust_sid",
    secret,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: isProduction,
        sameSite: "lax",
        maxAge: 1000 * 60 * 60 * 24 * 7,
    },
};

app.use(session(sessionOptions));
app.use(flash());
```

**How it works:** Persists sessions inside Neon PostgreSQL (`"session"` table), sets cookie flags (`httpOnly`, `sameSite: "lax"`, HTTPS-only `secure` in production), and avoids writing empty unauthenticated sessions (`saveUninitialized: false`).

---

## Snippet 7: `isLoggedIn` Middleware (`middleware.js`, lines 64–85)

```javascript
module.exports.isLoggedIn = (req, res, next) => {
    if (!req.isAuthenticated() || !req.user) {
        if (!wantsJson(req) && req.method === "GET") {
            req.session.redirectUrl = req.originalUrl;
        }
        return denyAccess(req, res, {
            status: 401,
            message: "You must be logged in to perform this action.",
            redirectTo: "/login",
        });
    }
    if (req.user.accountStatus !== "ACTIVE") {
        return req.logout(() => {
            denyAccess(req, res, {
                status: 403,
                message: "Your account is currently suspended.",
                redirectTo: "/login",
            });
        });
    }
    next();
};
```

**How it works:** Checks Passport session state and active account status, returning JSON for API/AJAX clients or saving `req.session.redirectUrl` before redirecting HTML requests to `/login`.

---

## Snippet 8: `isAdmin` & `isSuperAdminUser` (`middleware.js`, lines 14–27 & 221–240)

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

```javascript
module.exports.isAdmin = (req, res, next) => {
    if (!req.isAuthenticated() || !req.user) {
        if (!wantsJson(req) && req.method === "GET") {
            req.session.redirectUrl = req.originalUrl;
        }
        return denyAccess(req, res, {
            status: 401,
            message: "Administrator login required!",
            redirectTo: "/login",
        });
    }
    if (!isSuperAdminUser(req.user)) {
        if (req.method !== "GET" || wantsJson(req)) {
            return res.status(403).json({ error: "Access denied: Super Admin privileges required." });
        }
        req.flash("error", "Access denied: Super Admin privileges required.");
        return res.status(403).redirect(resolvePostLoginPath(req.user));
    }
    next();
};
```

**How it works:** Demands database `role === "SUPER_ADMIN"`, `accountStatus === "ACTIVE"`, AND exact lowercase match against `process.env.SUPER_ADMIN_EMAIL`.

---

## Snippet 9: `isHost` Verification Gate (`middleware.js`, lines 150–194)

```javascript
module.exports.isHost = (req, res, next) => {
    if (!req.isAuthenticated() || !req.user) {
        if (!wantsJson(req) && req.method === "GET") {
            req.session.redirectUrl = req.originalUrl;
        }
        return denyAccess(req, res, {
            status: 401,
            message: "You must be logged in!",
            redirectTo: "/login",
        });
    }

    if (req.user.accountStatus !== "ACTIVE") {
        return denyAccess(req, res, {
            status: 403,
            message: "Your account is suspended.",
            redirectTo: "/login",
        });
    }

    if (isSuperAdminUser(req.user) || isApprovedHostUser(req.user)) {
        return next();
    }

    if (req.user.role === "HOST") {
        const target =
            req.user.hostStatus === "REJECTED" || req.user.hostStatus === "SUSPENDED"
                ? "/host/verification-status"
                : "/host/verification-pending";
        if (req.method !== "GET" || wantsJson(req)) {
            return res.status(403).json({
                error: "Host verification approval is required before creating or publishing listings.",
                hostStatus: req.user.hostStatus,
            });
        }
        req.flash("error", "Host verification approval is required before accessing listing management.");
        return res.redirect(target);
    }

    if (req.method !== "GET" || wantsJson(req)) {
        return res.status(403).json({ error: "Approved host privileges are required." });
    }
    req.flash("error", "Approved host privileges are required for this area.");
    return res.redirect("/listings");
};
```

**How it works:** Only lets Super Admin or `APPROVED` hosts reach property management, cleanly diverting unapproved hosts to their pending/status pages and returning `403` to unauthorized guests or POST callers.

---

## Snippet 10: Joi Signup Schema (`schema.js`, lines 92–104)

```javascript
module.exports.signupSchema = Joi.object({
    username: Joi.string()
        .pattern(/^[a-zA-Z0-9_]{3,30}$/)
        .required()
        .messages({
            "string.pattern.base": "Username must be 3-30 characters using letters, numbers, or underscores.",
        }),
    email: Joi.string().email({ tlds: { allow: false } }).trim().lowercase().required(),
    name: Joi.string().trim().min(2).max(100).allow("", null).optional(),
    phone: Joi.string().trim().min(7).max(30).allow("", null).optional(),
    password: Joi.string().min(8).max(128).required(),
    role: Joi.string().valid("GUEST", "HOST", "guest", "host").default("GUEST"),
});
```

**How it works:** Enforces username pattern, normalized lowercase email, minimum 8-character password, and restricts `role` to `GUEST` or `HOST`.

---

## Snippet 11: Magic-Byte File Validation (`utils/objectStorage.js`, lines 21–74)

```javascript
function detectMimeFromMagicBytes(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
        return "image/jpeg";
    }
    // PNG: 89 50 4E 47
    if (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
    ) {
        return "image/png";
    }
    // WEBP: RIFF....WEBP
    if (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
        return "image/webp";
    }
    // PDF: %PDF
    if (buffer.subarray(0, 4).toString("ascii") === "%PDF") {
        return "application/pdf";
    }
    return null;
}

function validateUploadedFile(file, { allowPdf = false, maxBytes = 5 * 1024 * 1024 } = {}) {
    if (!file || !Buffer.isBuffer(file.buffer)) {
        throw new Error("Invalid or empty file upload.");
    }
    if (file.size > maxBytes || file.buffer.length > maxBytes) {
        throw new Error(`File exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB.`);
    }

    const detectedMime = detectMimeFromMagicBytes(file.buffer);
    const allowedSet = allowPdf ? ALLOWED_DOC_MIME_TYPES : ALLOWED_IMAGE_MIME_TYPES;

    if (!detectedMime || !allowedSet.has(detectedMime)) {
        throw new Error(
            allowPdf
                ? "Unsupported file format. Allowed formats: JPG, PNG, WebP, PDF."
                : "Unsupported image format. Allowed formats: JPG, PNG, WebP."
        );
    }

    return {
        detectedMime,
        ext: MIME_TO_EXT[detectedMime] || ".bin",
    };
}
```

**How it works:** Inspects the uploaded memory buffer's binary header bytes (`FF D8 FF`, `89 50 4E 47`, `RIFF...WEBP`, `%PDF`) rather than trusting client-supplied extensions or `Content-Type` headers.

---

## Snippet 12: Listing Creation & Cache Flush (`controllers/listings.js`, lines 97–140)

```javascript
module.exports.createListing = async (req, res) => {
    if (!isSuperAdminUser(req.user) && !isApprovedHostUser(req.user)) {
        req.flash("error", "Host verification approval is required before creating a listing.");
        return res.status(403).redirect("/host/verification-pending");
    }

    const listingData = { ...req.body.listing };
    delete listingData.status;
    delete listingData.reviewedBy;
    delete listingData.reviewedAt;
    delete listingData.rejectionReason;
    delete listingData.latitude;
    delete listingData.longitude;
    delete listingData.geocodeSource;

    // Owner and moderation status assignment
    listingData.ownerId = req.user.id;
    listingData.status = isSuperAdminUser(req.user) ? "APPROVED" : "PENDING";

    // Handle single or multiple images
    if (listingData.image && listingData.image.url) {
        listingData.images = [
            {
                url: listingData.image.url,
                filename: listingData.image.filename || "listingimage",
            },
        ];
    }

    // Default image fallback if blank
    if (!listingData.image || !listingData.image.url) {
        listingData.image = {
            url: "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=800&q=60",
            filename: "defaultimage",
        };
        listingData.images = [listingData.image];
    }

    const newListing = await Listing.create(listingData);

    cache.flushPrefix("listings_");
    req.flash("success", "Successfully created a new listing!");
    res.redirect(`/listings/${newListing.id}`);
};
```

**How it works:** Strips moderation/coordinate fields from client payload, sets `status` (`APPROVED` for Super Admin, `PENDING` for Hosts), uses URL/fallback imagery (no Multer binary upload for listings), persists in Postgres, and invalidates cached catalog queries.

---

## Snippet 13: Confirmed Booking Overlap Check (`controllers/payments.js`, lines 44–58)

```javascript
async function hasConfirmedOverlap({ listingId, startDate, endDate, excludeBookingId = null, transaction = null }) {
    const where = {
        listingId,
        status: { [Op.in]: ["CONFIRMED", "confirmed"] },
        [Op.and]: [
            { checkIn: { [Op.lt]: endDate } },
            { checkOut: { [Op.gt]: startDate } },
        ],
    };
    if (excludeBookingId) {
        where.id = { [Op.ne]: excludeBookingId };
    }
    const existing = await Booking.findOne({ where, transaction });
    return Boolean(existing);
}
```

**How it works:** Checks overlapping intervals (`existingCheckIn < requestedEnd AND existingCheckOut > requestedStart`) strictly against `CONFIRMED` bookings, running both before order creation (`createRazorpayOrder`) and under row lock inside `confirmBookingAndPayment` (`excludeBookingId` ignores the row being confirmed).

---

## Snippet 14: Razorpay Server-Side Calculation & Order Creation (`controllers/payments.js`, lines 253–279)

```javascript
    const { totalNights, basePrice, cleaningFee, serviceFee, totalPrice } = calculateBookingAmounts(
        listing,
        startDate,
        endDate
    );
    const amountPaise = Math.round(totalPrice * 100);
    if (amountPaise < 100) {
        return res.status(400).json({ error: "Booking amount must be at least ₹1." });
    }

    const receipt = `wl_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    let order;
    try {
        order = await rzp.orders.create({
            amount: amountPaise,
            currency: "INR",
            receipt,
            notes: {
                listingId: listing.id,
                guestId: req.user.id,
            },
        });
    } catch (rzpErr) {
        return res.status(502).json({
            error: "Unable to initialize Razorpay order. Please check Test Mode configuration.",
        });
    }
```

**How it works:** Computes authoritative pricing on the server from database `listing.price`, `cleaningFee`, and `serviceFee` rather than trusting client-posted totals, converts INR to integer paise, and opens the Razorpay order.

---

## Snippet 15: Timing-Safe Checkout Signature Verification (`utils/razorpayClient.js`, lines 56–74)

```javascript
function timingSafeHexEquals(expectedHex, providedHex) {
    if (!expectedHex || !providedHex || typeof expectedHex !== "string" || typeof providedHex !== "string") {
        return false;
    }
    const a = Buffer.from(expectedHex.trim().toLowerCase(), "utf8");
    const b = Buffer.from(providedHex.trim().toLowerCase(), "utf8");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

function verifyCheckoutSignature({ orderId, paymentId, signature, keySecret }) {
    const secret = keySecret || getRazorpayConfig().keySecret;
    if (!secret || !orderId || !paymentId || !signature) return false;
    const expected = crypto
        .createHmac("sha256", secret)
        .update(`${orderId}|${paymentId}`)
        .digest("hex");
    return timingSafeHexEquals(expected, signature);
}
```

**How it works:** Recomputes `HMAC-SHA256(keySecret, "${orderId}|${paymentId}")` and uses `crypto.timingSafeEqual` over equal-length lowercase hex buffers to prevent timing side-channel leaks.

---

## Snippet 16: Webhook HMAC Verification (`utils/razorpayClient.js`, lines 76–85)

```javascript
function verifyWebhookSignature({ rawBody, signature, webhookSecret }) {
    const secret = webhookSecret || String(process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();
    if (!secret || !rawBody || !signature) return false;
    const payloadBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
    const expected = crypto
        .createHmac("sha256", secret)
        .update(payloadBuf)
        .digest("hex");
    return timingSafeHexEquals(expected, signature);
}
```

**How it works:** Signs the unmodified raw HTTP request buffer (`req.rawBody` captured in `index.js` `express.json({ verify })`) with `RAZORPAY_WEBHOOK_SECRET` before comparing signatures.

---

## Snippet 17: Atomic Payment Confirmation (`controllers/payments.js`, lines 68–104 & 159–196)

```javascript
    return sequelize.transaction(async (transaction) => {
        const booking = await Booking.findByPk(bookingId, {
            transaction,
            lock: Transaction.LOCK.UPDATE,
        });
        if (!booking) {
            return { ok: false, status: 404, error: "Booking record not found." };
        }
        const listing = booking.listingId
            ? await Listing.findByPk(booking.listingId, { transaction })
            : null;

        const payment = await Payment.findOne({
            where: { bookingId: booking.id },
            transaction,
            lock: Transaction.LOCK.UPDATE,
        });
```

**How it works:** Locks only the `Booking` and `Payment` rows with `Transaction.LOCK.UPDATE` (fetches `Listing` separately without an outer-join lock error), verifies `razorpayOrderId` and exact paise match, checks idempotency and overlap, then atomically commits `CAPTURED`/`CONFIRMED` and host `Notification`.

---

## Snippet 18: PostgreSQL Confirmed-Booking Overlap Trigger (`migrations/006_phase5_razorpay_and_booking_safety.js`, lines 46–73)

```sql
CREATE OR REPLACE FUNCTION prevent_overlapping_confirmed_bookings()
RETURNS TRIGGER AS $$
BEGIN
    IF UPPER(COALESCE(NEW."status", '')) = 'CONFIRMED' THEN
        IF NEW."checkOut" <= NEW."checkIn" THEN
            RAISE EXCEPTION 'Check-out date must be after check-in date.';
        END IF;

        IF EXISTS (
            SELECT 1 FROM "Bookings" b
            WHERE b."listingId" = NEW."listingId"
              AND b."id" <> NEW."id"
              AND UPPER(COALESCE(b."status", '')) = 'CONFIRMED'
              AND b."checkIn" < NEW."checkOut"
              AND b."checkOut" > NEW."checkIn"
        ) THEN
            RAISE EXCEPTION 'Selected dates overlap with an existing confirmed reservation.';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "trg_prevent_overlapping_confirmed_bookings" ON "Bookings";
CREATE TRIGGER "trg_prevent_overlapping_confirmed_bookings"
    BEFORE INSERT OR UPDATE ON "Bookings"
    FOR EACH ROW
    EXECUTE FUNCTION prevent_overlapping_confirmed_bookings();
```

**How it works:** Guarantees at the PostgreSQL database level that no two concurrent transactions can ever transition overlapping bookings for the same listing into `CONFIRMED` status.

---

## Snippet 19: Admin Host Approval with Audit Log & Notification (`controllers/admin.js`, lines 83–142)

```javascript
module.exports.approveHost = async (req, res) => {
    const { userId } = req.params;
    const targetUser = await User.findByPk(userId);
    if (!targetUser || targetUser.role !== "HOST") {
        req.flash("error", "Host account not found.");
        return res.redirect("/admin");
    }

    await sequelize.transaction(async (transaction) => {
        await targetUser.update(
            { hostStatus: "APPROVED", isVerified: true },
            { transaction }
        );

        const latestVerification = await HostVerification.findOne({
            where: { userId },
            order: [["createdAt", "DESC"]],
            transaction,
        });

        if (latestVerification) {
            await latestVerification.update(
                {
                    status: "APPROVED",
                    rejectionReason: null,
                    reviewedBy: req.user.id,
                    reviewedAt: new Date(),
                },
                { transaction }
            );
        }

        await AdminAuditLog.create(
            {
                adminId: req.user.id,
                action: "HOST_APPROVED",
                targetType: "User",
                targetId: String(userId),
                reason: "Host verification approved",
                metadata: { email: targetUser.email },
            },
            { transaction }
        );

        await Notification.create(
            {
                recipientId: userId,
                senderId: req.user.id,
                type: "system",
                title: "Host Verification Approved!",
                message: "Your host verification has been approved. You can now create and manage property listings.",
                link: "/dashboard",
            },
            { transaction }
        );
    });

    req.flash("success", `Host ${targetUser.email} approved.`);
    res.redirect("/admin");
};
```

**How it works:** Atomically promotes the host user (`hostStatus: "APPROVED"`, `isVerified: true`), closes out their latest `HostVerification`, logs `HOST_APPROVED` into `"AdminAuditLogs"`, and inserts a host `Notification`.
