if (process.env.NODE_ENV !== "production" || !process.env.DB_URL) {
    require("dotenv").config({ quiet: true });
}

const crypto = require("crypto");
const express = require("express");
const methodOverride = require("method-override");
const ejsMate = require("ejs-mate");
const passport = require("passport");
const LocalStrategy = require("passport-local");
const session = require("express-session");
const pgSession = require("connect-pg-simple")(session);
const flash = require("connect-flash");
const path = require("path");
const fs = require("fs");
const rateLimit = require("express-rate-limit");
const helmet = require("helmet");

const { sequelize, User, Notification } = require("./models/db.js");
const ExpressError = require("./utils/ExpressError.js");
const { STORAGE_ROOT } = require("./utils/objectStorage.js");
const { isSuperAdminUser, isApprovedHostUser } = require("./middleware.js");

// Route modules
const listingRoutes = require("./routes/listing.js");
const reviewRoutes = require("./routes/review.js");
const bookingRoutes = require("./routes/booking.js");
const paymentRoutes = require("./routes/payment.js");
const adminRoutes = require("./routes/admin.js");
const hostRoutes = require("./routes/host.js");
const userRoutes = require("./routes/user.js");
const extraRoutes = require("./routes/extra.js");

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

// Database Connection
async function connectDB() {
    try {
        await sequelize.authenticate();
        if (process.env.NODE_ENV !== "test") {
            console.log("PostgreSQL connection established successfully.");
        }
    } catch (err) {
        console.error("PostgreSQL connection failed:", err.message);
    }
}
if (process.env.NODE_ENV !== "test") {
    connectDB();
}

// Express Engine & Parsers
app.engine("ejs", ejsMate);
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.use(express.urlencoded({ extended: true }));
app.use(
    express.json({
        verify: (req, res, buf) => {
            if (req.originalUrl && req.originalUrl.startsWith("/payments/razorpay/webhook")) {
                req.rawBody = buf;
            }
        },
    })
);
app.use(methodOverride("_method"));
app.use(express.static(path.join(__dirname, "public")));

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

// Security: Helmet with configured Content Security Policy & Razorpay Popup Compatibility
app.use(
    helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                connectSrc: [
                    "'self'",
                    "https://api.razorpay.com",
                    "https://lumberjack.razorpay.com",
                    "https://*.razorpay.com",
                ],
                scriptSrc: [
                    "'self'",
                    "'unsafe-inline'",
                    "https://cdn.jsdelivr.net",
                    "https://cdnjs.cloudflare.com",
                    "https://checkout.razorpay.com",
                    "https://*.razorpay.com",
                ],
                styleSrc: [
                    "'self'",
                    "'unsafe-inline'",
                    "https://cdn.jsdelivr.net",
                    "https://cdnjs.cloudflare.com",
                    "https://fonts.googleapis.com",
                ],
                imgSrc: [
                    "'self'",
                    "data:",
                    "blob:",
                    "https://images.unsplash.com",
                    "https://plus.unsplash.com",
                    "https://res.cloudinary.com",
                    "https://*.cloudinary.com",
                    "https://*.razorpay.com",
                ],
                frameSrc: [
                    "'self'",
                    "https://api.razorpay.com",
                    "https://checkout.razorpay.com",
                    "https://*.razorpay.com",
                ],
                formAction: [
                    "'self'",
                    "https://api.razorpay.com",
                    "https://checkout.razorpay.com",
                    "https://*.razorpay.com",
                ],
                fontSrc: [
                    "'self'",
                    "https://cdnjs.cloudflare.com",
                    "https://fonts.gstatic.com",
                ],
                upgradeInsecureRequests: isProduction ? [] : null,
            },
        },
        crossOriginEmbedderPolicy: false,
        crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
        crossOriginResourcePolicy: { policy: "cross-origin" },
        referrerPolicy: { policy: "strict-origin-when-cross-origin" },
        strictTransportSecurity: isProduction ? undefined : false,
    })
);

// Rate Limiting for auth routes
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: "Too many authentication requests, please try again in 15 minutes.",
});
app.use("/login", authLimiter);
app.use("/signup", authLimiter);
app.use("/forgot-password", authLimiter);
app.use("/reset-password", authLimiter);

const paymentLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many payment requests. Please try again shortly." },
});
app.use("/payments/razorpay/create-order", paymentLimiter);
app.use("/payments/razorpay/verify", paymentLimiter);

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
        secure: isProduction ? "auto" : false,
        sameSite: "lax",
        maxAge: 1000 * 60 * 60 * 24 * 7,
    },
};

app.use(session(sessionOptions));
app.use(flash());

// Passport Authentication Configuration (Sequelize + Bcrypt, Email-first)
app.use(passport.initialize());
app.use(passport.session());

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

// Global Template Variables
app.use(async (req, res, next) => {
    res.locals.success = req.flash("success");
    res.locals.error = req.flash("error");
    res.locals.currUser = req.user || null;
    res.locals.isSuperAdmin = isSuperAdminUser(req.user);
    res.locals.isApprovedHost = isApprovedHostUser(req.user);

    if (req.user) {
        try {
            res.locals.unreadCount = await Notification.count({
                where: {
                    recipientId: req.user.id,
                    read: false,
                },
            });
        } catch (e) {
            res.locals.unreadCount = 0;
        }
    } else {
        res.locals.unreadCount = 0;
    }
    next();
});

const listingController = require("./controllers/listings.js");
const wrapAsync = require("./utils/wrapAsync.js");

// Root, Guest Home & Legal Pages
app.get("/", wrapAsync(listingController.renderLanding));
app.get("/home", wrapAsync(listingController.renderHome));
app.get("/privacy", (req, res) => res.render("pages/privacy.ejs"));
app.get("/terms", (req, res) => res.render("pages/terms.ejs"));

// Health Endpoint
app.get("/health", async (req, res) => {
    let dbStatus = "connected";
    try {
        await sequelize.authenticate();
    } catch (e) {
        dbStatus = "disconnected";
    }
    res.status(200).json({
        status: "healthy",
        uptime: process.uptime(),
        database: dbStatus,
        dialect: "postgresql",
        timestamp: new Date().toISOString(),
    });
});

// Mount Routes
app.use("/listings", listingRoutes);
app.use("/listings/:id/reviews", reviewRoutes);
app.use("/bookings", bookingRoutes);
app.use("/payments", paymentRoutes);
app.use("/admin", adminRoutes);
app.use("/host", hostRoutes);
app.use("/", userRoutes);
app.use("/", extraRoutes);

// 404 Route
app.use((req, res, next) => {
    next(new ExpressError(404, "Page Not Found"));
});

// Universal Error Handler
app.use((err, req, res, next) => {
    const { status = 500, message = "Something went wrong" } = err;
    if (!isProduction && process.env.NODE_ENV !== "test") {
        console.error("Server Error:", err.message);
    }
    if (
        req.xhr ||
        (req.headers.accept && req.headers.accept.includes("application/json")) ||
        req.path.startsWith("/api/")
    ) {
        return res.status(status).json({ error: message });
    }
    res.status(status).render("listings/error.ejs", { err: { status, message } });
});

const PORT = process.env.PORT || 8080;
let server = null;
if (require.main === module) {
    server = app.listen(PORT, () => {
        console.log(`Server listening on http://localhost:${PORT}`);
    });

    const gracefulShutdown = async (signal) => {
        console.log(`Received ${signal}. Gracefully closing HTTP and PostgreSQL connections...`);
        server.close(async () => {
            try {
                await sequelize.close();
                console.log("Database and server closed cleanly.");
                process.exit(0);
            } catch (e) {
                console.error("Error during teardown:", e.message);
                process.exit(1);
            }
        });
    };

    process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
    process.on("SIGINT", () => gracefulShutdown("SIGINT"));
}

module.exports = { app, server };
