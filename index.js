if (process.env.NODE_ENV !== "production") {
    require("dotenv").config();
}

const express = require("express");
const methodOverride = require("method-override");
const ejsMate = require("ejs-mate");
const passport = require("passport");
const LocalStrategy = require("passport-local");
const session = require("express-session");
const pgSession = require("connect-pg-simple")(session);
const flash = require("connect-flash");
const path = require("path");
const rateLimit = require("express-rate-limit");
const helmet = require("helmet");

const { sequelize, User, Notification } = require("./models/db.js");
const ExpressError = require("./utils/ExpressError.js");

// Route modules
const listingRoutes = require("./routes/listing.js");
const reviewRoutes = require("./routes/review.js");
const userRoutes = require("./routes/user.js");
const bookingRoutes = require("./routes/booking.js");
const paymentRoutes = require("./routes/payment.js");
const adminRoutes = require("./routes/admin.js");
const extraRoutes = require("./routes/extra.js");

const app = express();

// 1. Production Trust Proxy (Render, Railway, Heroku, AWS ALB, Nginx)
app.set("trust proxy", 1);

const dbUrl = process.env.DB_URL;
if (!dbUrl) {
    console.error("FATAL: DB_URL environment variable is missing.");
    process.exit(1);
}
const secret = process.env.SESSION_SECRET || "supersecretkeyfallback";

// Database Connection
async function connectDB() {
    try {
        await sequelize.authenticate();
        console.log("PostgreSQL connection established successfully.");
    } catch (err) {
        console.error("PostgreSQL connection failed:", err.message);
    }
}
connectDB();

// Express Engine & Parsers
app.engine("ejs", ejsMate);
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride("_method"));
app.use(express.static(path.join(__dirname, "public")));

// Security: Helmet with configured Content Security Policy
app.use(
    helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                connectSrc: [
                    "'self'",
                    "https://*",
                    "wss://*",
                    "https://api.stripe.com",
                    "https://api.razorpay.com",
                    "https://lumberjack.razorpay.com",
                    "https://*.tile.openstreetmap.org",
                    "https://*.basemaps.cartocdn.com",
                ],
                scriptSrc: [
                    "'self'",
                    "'unsafe-inline'",
                    "https://cdn.jsdelivr.net",
                    "https://cdnjs.cloudflare.com",
                    "https://unpkg.com",
                    "https://js.stripe.com",
                    "https://checkout.razorpay.com",
                ],
                styleSrc: [
                    "'self'",
                    "'unsafe-inline'",
                    "https://cdn.jsdelivr.net",
                    "https://cdnjs.cloudflare.com",
                    "https://fonts.googleapis.com",
                    "https://unpkg.com",
                ],
                imgSrc: [
                    "'self'",
                    "data:",
                    "blob:",
                    "https://images.unsplash.com",
                    "https://plus.unsplash.com",
                    "https://*.tile.openstreetmap.org",
                    "https://*.basemaps.cartocdn.com",
                    "https://*.cartocdn.com",
                    "https://server.arcgisonline.com",
                    "https://api.mapbox.com",
                    "https://*.tiles.mapbox.com",
                    "https://unpkg.com",
                    "https://res.cloudinary.com",
                    "https://*.cloudinary.com",
                    "https://*.razorpay.com",
                ],
                frameSrc: [
                    "'self'",
                    "https://js.stripe.com",
                    "https://hooks.stripe.com",
                    "https://checkout.stripe.com",
                    "https://api.razorpay.com",
                    "https://checkout.razorpay.com",
                ],
                fontSrc: [
                    "'self'",
                    "https://cdnjs.cloudflare.com",
                    "https://fonts.gstatic.com",
                ],
            },
        },
        crossOriginEmbedderPolicy: false,
    })
);

// Rate Limiting for auth routes
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: "Too many authentication requests, please try again in 15 minutes.",
});
app.use("/login", authLimiter);
app.use("/signup", authLimiter);

// PostgreSQL Persistent Session Store via connect-pg-simple
const isSsl = dbUrl.includes("neon.tech") || dbUrl.includes("sslmode=require");
const store = new pgSession({
    conString: dbUrl,
    createTableIfMissing: true,
    ssl: isSsl ? { rejectUnauthorized: false } : false,
});

store.on("error", (err) => {
    console.error("PostgreSQL Session Store Error:", err);
});

const sessionOptions = {
    store,
    name: "wanderlust_sid",
    secret: secret,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        expires: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7),
        maxAge: 1000 * 60 * 60 * 24 * 7,
    },
};

app.use(session(sessionOptions));
app.use(flash());

// Passport Authentication Configuration (Sequelize + Bcrypt)
app.use(passport.initialize());
app.use(passport.session());

passport.use(
    new LocalStrategy(async (username, password, done) => {
        try {
            const user = await User.findOne({ where: { username } });
            if (!user) {
                return done(null, false, { message: "Invalid username or password" });
            }
            const isValid = await user.validPassword(password);
            if (!isValid) {
                return done(null, false, { message: "Invalid username or password" });
            }
            return done(null, user);
        } catch (err) {
            return done(err);
        }
    })
);

passport.serializeUser((user, done) => {
    done(null, user.id);
});

passport.deserializeUser(async (id, done) => {
    try {
        const user = await User.findByPk(id);
        done(null, user);
    } catch (err) {
        done(err, null);
    }
});

// Global Template Variables
app.use(async (req, res, next) => {
    res.locals.success = req.flash("success");
    res.locals.error = req.flash("error");
    res.locals.currUser = req.user || null;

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

// Root Route
app.get("/", (req, res) => {
    res.redirect("/listings");
});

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
app.use("/", userRoutes);
app.use("/", extraRoutes);

// 404 Route
app.use((req, res, next) => {
    next(new ExpressError(404, "Page Not Found"));
});

// Universal Error Handler
app.use((err, req, res, next) => {
    const { status = 500, message = "Something went wrong" } = err;
    if (process.env.NODE_ENV !== "production") {
        console.error("Server Error:", err);
    }
    res.status(status).render("listings/error.ejs", { err });
});

const PORT = process.env.PORT || 8080;
const server = app.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
});

// Graceful process shutdown
const gracefulShutdown = async (signal) => {
    console.log(`Received ${signal}. Gracefully closing HTTP and PostgreSQL connections...`);
    server.close(async () => {
        try {
            await sequelize.close();
            console.log("Database and server closed cleanly.");
            process.exit(0);
        } catch (e) {
            console.error("Error during teardown:", e);
            process.exit(1);
        }
    });
};

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

module.exports = { app, server };
