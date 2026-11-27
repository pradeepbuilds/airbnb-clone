const express = require("express");
const multer = require("multer");
const router = express.Router();
const passport = require("passport");
const wrapAsync = require("../utils/wrapAsync.js");
const { saveRedirectUrl, isLoggedIn } = require("../middleware.js");
const userController = require("../controllers/users.js");

const avatarUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024, // 5 MB max
        files: 1,
    },
});

function handleAvatarUploadMiddleware(req, res, next) {
    avatarUpload.single("avatar")(req, res, (err) => {
        if (err) {
            const msg =
                err.code === "LIMIT_FILE_SIZE"
                    ? "Profile image must be 5 MB or smaller."
                    : err.message || "Invalid file upload.";
            if (req.xhr || (req.headers.accept && req.headers.accept.includes("application/json"))) {
                return res.status(400).json({ error: msg });
            }
            req.flash("error", msg);
            return res.status(400).redirect("/profile");
        }
        next();
    });
}

// Signup
router
    .route("/signup")
    .get(userController.renderSignup)
    .post(wrapAsync(userController.signup));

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

// Forgot & Reset Password
router
    .route("/forgot-password")
    .get(userController.renderForgotPassword)
    .post(wrapAsync(userController.handleForgotPassword));

router
    .route("/reset-password/:token")
    .get(wrapAsync(userController.renderResetPassword))
    .post(wrapAsync(userController.handleResetPassword));

// Logout
router.get("/logout", userController.logout);
router.post("/logout", userController.logout);

// Profile
router
    .route("/profile")
    .get(isLoggedIn, wrapAsync(userController.renderProfile))
    .post(isLoggedIn, wrapAsync(userController.updateProfile));

// Profile Avatar Upload, Replacement & Removal (Guests, Hosts, Super Admin)
router
    .route("/profile/avatar")
    .post(isLoggedIn, handleAvatarUploadMiddleware, wrapAsync(userController.uploadAvatar))
    .delete(isLoggedIn, wrapAsync(userController.deleteAvatar));

// Role Dashboard
router.get("/dashboard", isLoggedIn, wrapAsync(userController.renderDashboard));

module.exports = router;
