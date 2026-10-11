const express = require("express");
const router = express.Router();
const passport = require("passport");
const wrapAsync = require("../utils/wrapAsync.js");
const { saveRedirectUrl, isLoggedIn } = require("../middleware.js");
const userController = require("../controllers/users.js");

// Signup
router.route("/signup")
    .get(userController.renderSignup)
    .post(wrapAsync(userController.signup));

// Login
router.route("/login")
    .get(userController.renderLogin)
    .post(
        saveRedirectUrl,
        passport.authenticate("local", {
            failureRedirect: "/login",
            failureFlash: true,
        }),
        userController.login
    );

// Logout
router.get("/logout", userController.logout);

// Profile
router.route("/profile")
    .get(isLoggedIn, wrapAsync(userController.renderProfile))
    .post(isLoggedIn, wrapAsync(userController.updateProfile));

// Role Dashboard (Guest Trips & Host Operations)
router.get("/dashboard", isLoggedIn, wrapAsync(userController.renderDashboard));

module.exports = router;