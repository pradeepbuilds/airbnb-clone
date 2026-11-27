const Listing = require("./models/listings.js");
const Review = require("./models/review.js");
const ExpressError = require("./utils/ExpressError.js");
const { listingSchema, reviewSchema, bookingSchema } = require("./schema.js");

function wantsJson(req) {
    return (
        req.xhr ||
        (req.headers.accept && req.headers.accept.includes("application/json")) ||
        req.path.startsWith("/api/")
    );
}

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

function isApprovedHostUser(user) {
    if (!user) return false;
    return (
        user.accountStatus === "ACTIVE" &&
        user.role === "HOST" &&
        user.hostStatus === "APPROVED"
    );
}

function resolvePostLoginPath(user) {
    if (!user) return "/login";
    if (isSuperAdminUser(user)) return "/admin";
    if (user.role === "HOST") {
        if (user.hostStatus === "APPROVED") return "/host/dashboard";
        if (user.hostStatus === "REJECTED" || user.hostStatus === "SUSPENDED") {
            return "/host/verification-status";
        }
        return "/host/verification-pending";
    }
    return "/home";
}

function denyAccess(req, res, { status = 403, message, redirectTo = "/listings" }) {
    if (wantsJson(req)) {
        return res.status(status).json({ error: message });
    }
    req.flash("error", message);
    return res.status(status).redirect(redirectTo);
}

module.exports.isSuperAdminUser = isSuperAdminUser;
module.exports.isApprovedHostUser = isApprovedHostUser;
module.exports.resolvePostLoginPath = resolvePostLoginPath;
module.exports.getConfiguredSuperAdminEmail = getConfiguredSuperAdminEmail;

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

module.exports.saveRedirectUrl = (req, res, next) => {
    if (req.session && req.session.redirectUrl) {
        res.locals.redirectUrl = req.session.redirectUrl;
    }
    next();
};

module.exports.isOwner = async (req, res, next) => {
    const { id } = req.params;
    const listing = await Listing.findByPk(id);
    if (!listing) {
        req.flash("error", "Listing does not exist!");
        return res.redirect("/listings");
    }

    if (isSuperAdminUser(req.user)) {
        return next();
    }

    const ownerId = listing.ownerId ? String(listing.ownerId) : "";
    const userId = req.user && req.user.id ? String(req.user.id) : "";

    if (!ownerId || ownerId !== userId) {
        return denyAccess(req, res, {
            status: 403,
            message: "You do not have permission to edit or delete this listing.",
            redirectTo: `/listings/${id}`,
        });
    }

    if (!isApprovedHostUser(req.user)) {
        const redirectTarget =
            req.user.hostStatus === "REJECTED" || req.user.hostStatus === "SUSPENDED"
                ? "/host/verification-status"
                : "/host/verification-pending";
        return denyAccess(req, res, {
            status: 403,
            message: "Only approved hosts can manage property listings.",
            redirectTo: redirectTarget,
        });
    }
    next();
};

module.exports.isReviewAuthor = async (req, res, next) => {
    const { id, reviewId } = req.params;
    const review = await Review.findByPk(reviewId);
    if (!review) {
        req.flash("error", "Review not found!");
        return res.redirect(`/listings/${id}`);
    }
    const authorId = review.authorId ? String(review.authorId) : "";
    const userId = req.user && req.user.id ? String(req.user.id) : "";
    if (authorId !== userId && !isSuperAdminUser(req.user)) {
        return denyAccess(req, res, {
            status: 403,
            message: "You do not have permission to delete this review.",
            redirectTo: `/listings/${id}`,
        });
    }
    next();
};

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

module.exports.isHostAccount = (req, res, next) => {
    if (!req.isAuthenticated() || !req.user) {
        return denyAccess(req, res, {
            status: 401,
            message: "Please log in to continue.",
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
    if (req.user.role !== "HOST" && !isSuperAdminUser(req.user)) {
        return denyAccess(req, res, {
            status: 403,
            message: "Host account required.",
            redirectTo: "/listings",
        });
    }
    next();
};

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

module.exports.validateListing = (req, res, next) => {
    if (req.body.listing && typeof req.body.listing.amenities === "string") {
        req.body.listing.amenities = req.body.listing.amenities
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean);
    }
    const { error } = listingSchema.validate(req.body);
    if (error) {
        const msg = error.details.map((el) => el.message).join(", ");
        throw new ExpressError(400, msg);
    }
    next();
};

module.exports.validateReview = (req, res, next) => {
    const { error } = reviewSchema.validate(req.body);
    if (error) {
        const msg = error.details.map((el) => el.message).join(", ");
        throw new ExpressError(400, msg);
    }
    next();
};

module.exports.validateBooking = (req, res, next) => {
    const { error } = bookingSchema.validate(req.body);
    if (error) {
        const msg = error.details.map((el) => el.message).join(", ");
        throw new ExpressError(400, msg);
    }
    next();
};
