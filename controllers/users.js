const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { User, Listing, Booking, HostVerification, sequelize, Op } = require("../models/db.js");
const {
    signupSchema,
    profileUpdateSchema,
    forgotPasswordSchema,
    resetPasswordSchema,
} = require("../schema.js");
const {
    isSuperAdminUser,
    isApprovedHostUser,
    resolvePostLoginPath,
    getConfiguredSuperAdminEmail,
} = require("../middleware.js");
const { validateUploadedFile, storageDriver } = require("../utils/objectStorage.js");

function wantsJson(req) {
    return req.xhr || (req.headers.accept && req.headers.accept.includes("application/json"));
}

function isSafeRelativeRedirect(url) {
    return (
        typeof url === "string" &&
        url.startsWith("/") &&
        !url.startsWith("//") &&
        !url.startsWith("/login") &&
        !url.startsWith("/signup") &&
        !url.startsWith("/logout")
    );
}

module.exports.renderSignup = (req, res) => {
    if (req.isAuthenticated() && req.user) {
        return res.redirect(resolvePostLoginPath(req.user));
    }
    res.render("users/signup.ejs", { useTravelVideo: true });
};

module.exports.signup = async (req, res, next) => {
    try {
        const rawRole = String(req.body.role || "GUEST").trim().toUpperCase();
        if (rawRole === "ADMIN" || rawRole === "SUPER_ADMIN") {
            const msg = "Public administrator registration is prohibited.";
            if (wantsJson(req)) return res.status(403).json({ error: msg });
            req.flash("error", msg);
            return res.status(403).redirect("/signup");
        }

        const { error, value } = signupSchema.validate(req.body);
        if (error) {
            const msg = error.details.map((d) => d.message).join(", ");
            if (wantsJson(req)) return res.status(400).json({ error: msg });
            req.flash("error", msg);
            return res.status(400).redirect("/signup");
        }

        const normalizedEmail = value.email.toLowerCase();
        const superAdminEmail = getConfiguredSuperAdminEmail();
        if (superAdminEmail && normalizedEmail === superAdminEmail) {
            const msg = "This email is reserved for platform administration.";
            if (wantsJson(req)) return res.status(403).json({ error: msg });
            req.flash("error", msg);
            return res.status(403).redirect("/login");
        }

        const existingEmail = await User.findOne({
            where: sequelize.where(sequelize.fn("LOWER", sequelize.col("email")), normalizedEmail),
        });
        if (existingEmail) {
            const msg = "An account with this email already exists.";
            if (wantsJson(req)) return res.status(409).json({ error: msg });
            req.flash("error", msg);
            return res.status(409).redirect("/signup");
        }

        const existingUsername = await User.findOne({ where: { username: value.username } });
        if (existingUsername) {
            const msg = "This username is already taken.";
            if (wantsJson(req)) return res.status(409).json({ error: msg });
            req.flash("error", msg);
            return res.status(409).redirect("/signup");
        }

        const safeRole = String(value.role || "GUEST").toUpperCase() === "HOST" ? "HOST" : "GUEST";

        const registeredUser = await User.register(
            {
                username: value.username,
                email: normalizedEmail,
                role: safeRole,
                name: value.name || value.username,
                phone: value.phone || "",
            },
            value.password
        );

        req.session.regenerate((regenErr) => {
            if (regenErr) return next(regenErr);
            req.login(registeredUser, (loginErr) => {
                if (loginErr) return next(loginErr);

                if (safeRole === "HOST") {
                    req.flash(
                        "success",
                        "Host account created. Please complete your verification profile before listing properties."
                    );
                    if (wantsJson(req)) {
                        return res.status(201).json({
                            user: registeredUser.toSafeObject(),
                            redirectTo: "/host/verification",
                        });
                    }
                    return res.redirect("/host/verification");
                }

                req.flash("success", `Welcome to WanderLust, ${registeredUser.name || registeredUser.username}!`);
                if (wantsJson(req)) {
                    return res.status(201).json({
                        user: registeredUser.toSafeObject(),
                        redirectTo: "/home",
                    });
                }
                return res.redirect("/home");
            });
        });
    } catch (err) {
        if (wantsJson(req)) return res.status(400).json({ error: err.message });
        req.flash("error", err.message);
        res.status(400).redirect("/signup");
    }
};

module.exports.renderLogin = (req, res) => {
    if (req.isAuthenticated() && req.user) {
        return res.redirect(resolvePostLoginPath(req.user));
    }
    res.render("users/login.ejs", { useTravelVideo: true });
};

function saveSessionAndRedirect(req, res, targetUrl) {
    if (req.session && typeof req.session.save === "function") {
        return req.session.save(() => res.redirect(targetUrl));
    }
    return res.redirect(targetUrl);
}

module.exports.login = async (req, res) => {
    if (isSuperAdminUser(req.user)) {
        req.flash("success", "Signed in to Super Admin Console.");
        return saveSessionAndRedirect(req, res, "/admin");
    }

    if (req.user.role === "HOST") {
        if (req.user.hostStatus === "APPROVED") {
            req.flash("success", `Welcome back, ${req.user.name || req.user.username}!`);
            const target = isSafeRelativeRedirect(res.locals.redirectUrl)
                ? res.locals.redirectUrl
                : "/host/dashboard";
            return saveSessionAndRedirect(req, res, target);
        }
        const latestVerification = await HostVerification.findOne({
            where: { userId: req.user.id },
            order: [["createdAt", "DESC"]],
        });
        if (!latestVerification) {
            return saveSessionAndRedirect(req, res, "/host/verification");
        }
        if (req.user.hostStatus === "REJECTED" || req.user.hostStatus === "SUSPENDED") {
            return saveSessionAndRedirect(req, res, "/host/verification-status");
        }
        return saveSessionAndRedirect(req, res, "/host/verification-pending");
    }

    req.flash("success", `Welcome back, ${req.user.name || req.user.username}!`);
    const redirectUrl = isSafeRelativeRedirect(res.locals.redirectUrl)
        ? res.locals.redirectUrl
        : "/home";
    return saveSessionAndRedirect(req, res, redirectUrl);
};

module.exports.logout = (req, res, next) => {
    req.logout((err) => {
        if (err) return next(err);
        req.session.destroy(() => {
            res.clearCookie("wanderlust_sid");
            res.redirect("/login");
        });
    });
};

module.exports.renderForgotPassword = (req, res) => {
    res.render("users/forgot-password.ejs");
};

module.exports.handleForgotPassword = async (req, res) => {
    const { error, value } = forgotPasswordSchema.validate(req.body);
    if (error) {
        req.flash("error", error.details.map((d) => d.message).join(", "));
        return res.redirect("/forgot-password");
    }

    const user = await User.findOne({
        where: sequelize.where(sequelize.fn("LOWER", sequelize.col("email")), value.email),
    });

    if (user && user.accountStatus === "ACTIVE") {
        const rawToken = crypto.randomBytes(32).toString("hex");
        const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
        await user.update({
            passwordResetTokenHash: tokenHash,
            passwordResetExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
        });
    }

    req.flash(
        "success",
        "If an active account matches that email address, a password reset link has been generated."
    );
    res.redirect("/login");
};

module.exports.renderResetPassword = async (req, res) => {
    const token = String(req.params.token || "");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const user = await User.findOne({
        where: {
            passwordResetTokenHash: tokenHash,
            passwordResetExpiresAt: { [Op.gt]: new Date() },
            accountStatus: "ACTIVE",
        },
    });

    if (!user) {
        req.flash("error", "This password reset link is invalid or has expired.");
        return res.redirect("/forgot-password");
    }

    res.render("users/reset-password.ejs", { token });
};

module.exports.handleResetPassword = async (req, res) => {
    const token = String(req.params.token || "");
    const { error, value } = resetPasswordSchema.validate(req.body);
    if (error) {
        req.flash("error", error.details.map((d) => d.message).join(", "));
        return res.redirect(`/reset-password/${encodeURIComponent(token)}`);
    }

    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const user = await User.findOne({
        where: {
            passwordResetTokenHash: tokenHash,
            passwordResetExpiresAt: { [Op.gt]: new Date() },
            accountStatus: "ACTIVE",
        },
    });

    if (!user) {
        req.flash("error", "This password reset link is invalid or has expired.");
        return res.redirect("/forgot-password");
    }

    const hashedPassword = await bcrypt.hash(value.password, 12);
    await user.update({
        password: hashedPassword,
        passwordResetTokenHash: null,
        passwordResetExpiresAt: null,
    });

    req.flash("success", "Your password has been updated. Please log in.");
    res.redirect("/login");
};

module.exports.renderProfile = async (req, res) => {
    const user = await User.findByPk(req.user.id, {
        attributes: { exclude: ["password", "passwordResetTokenHash", "passwordResetExpiresAt"] },
    });
    res.render("users/profile.ejs", { user });
};

module.exports.updateProfile = async (req, res) => {
    // Reject any attempt to tamper with role, hostStatus, accountStatus, or verification flags
    const forbiddenFields = ["role", "hostStatus", "accountStatus", "isVerified"];
    const attemptedForbidden = forbiddenFields.some((field) =>
        Object.prototype.hasOwnProperty.call(req.body, field)
    );
    if (attemptedForbidden) {
        const msg = "Unauthorized: Role and verification status cannot be modified from user profile.";
        if (wantsJson(req)) return res.status(403).json({ error: msg });
        req.flash("error", msg);
        return res.status(403).redirect("/profile");
    }

    const { error, value } = profileUpdateSchema.validate(req.body);
    if (error) {
        const msg = error.details.map((d) => d.message).join(", ");
        if (wantsJson(req)) return res.status(400).json({ error: msg });
        req.flash("error", msg);
        return res.status(400).redirect("/profile");
    }

    const user = await User.findByPk(req.user.id);
    if (user) {
        await user.update({
            name: value.name ?? user.name,
            bio: value.bio ?? user.bio,
            phone: value.phone ?? user.phone,
            preferredCurrency: value.preferredCurrency,
        });
    }

    if (wantsJson(req)) {
        return res.json({ success: true, user: user ? user.toSafeObject() : null });
    }
    req.flash("success", "Profile updated successfully!");
    res.redirect("/profile");
};

module.exports.uploadAvatar = async (req, res) => {
    if (!req.file) {
        const msg = "Please select an image file (JPG, PNG, or WebP) up to 5 MB.";
        if (wantsJson(req)) return res.status(400).json({ error: msg });
        req.flash("error", msg);
        return res.status(400).redirect("/profile");
    }

    let validated;
    try {
        validated = validateUploadedFile(req.file, {
            allowPdf: false,
            maxBytes: 5 * 1024 * 1024,
        });
    } catch (validationErr) {
        if (wantsJson(req)) return res.status(400).json({ error: validationErr.message });
        req.flash("error", validationErr.message);
        return res.status(400).redirect("/profile");
    }

    const user = await User.findByPk(req.user.id);
    if (!user) {
        if (wantsJson(req)) return res.status(404).json({ error: "User not found." });
        req.flash("error", "User account not found.");
        return res.status(404).redirect("/login");
    }

    const previousKey = user.avatarKey;
    const stored = await storageDriver.putObject({
        folder: "avatars",
        buffer: req.file.buffer,
        ext: validated.ext,
        isPublic: true,
    });

    try {
        await user.update({
            avatar: null,
            avatarUrl: stored.publicUrl,
            avatarKey: stored.key,
            storageProvider: stored.provider,
        });
    } catch (dbErr) {
        await storageDriver.deleteObject(stored.key);
        throw dbErr;
    }

    if (previousKey && previousKey !== stored.key) {
        await storageDriver.deleteObject(previousKey);
    }

    if (wantsJson(req)) {
        return res.status(200).json({
            success: true,
            avatarUrl: user.avatarUrl,
            user: user.toSafeObject(),
        });
    }
    req.flash("success", "Profile picture updated successfully!");
    return res.redirect("/profile");
};

module.exports.deleteAvatar = async (req, res) => {
    const user = await User.findByPk(req.user.id);
    if (!user) {
        if (wantsJson(req)) return res.status(404).json({ error: "User not found." });
        req.flash("error", "User account not found.");
        return res.status(404).redirect("/login");
    }

    const previousKey = user.avatarKey;
    await user.update({
        avatar: null,
        avatarUrl: null,
        avatarKey: null,
        storageProvider: null,
    });

    if (previousKey) {
        await storageDriver.deleteObject(previousKey);
    }

    if (wantsJson(req)) {
        return res.status(200).json({
            success: true,
            avatarUrl: null,
            user: user.toSafeObject(),
        });
    }
    req.flash("success", "Profile picture removed.");
    return res.redirect("/profile");
};

module.exports.renderDashboard = async (req, res) => {
    const user = req.user;

    if (isSuperAdminUser(user)) {
        return res.redirect("/admin");
    }

    if (user.role === "HOST") {
        if (user.hostStatus === "APPROVED") {
            return res.redirect("/host/dashboard");
        }
        const latestVerification = await HostVerification.findOne({
            where: { userId: user.id },
            order: [["createdAt", "DESC"]],
        });
        if (!latestVerification) return res.redirect("/host/verification");
        if (user.hostStatus === "REJECTED" || user.hostStatus === "SUSPENDED") {
            return res.redirect("/host/verification-status");
        }
        return res.redirect("/host/verification-pending");
    }

    const myBookings = await Booking.findAll({
        where: { guestId: user.id },
        include: [{ model: Listing, as: "listing" }],
        order: [["createdAt", "DESC"]],
    });

    let hostedListings = [];
    let receivedBookings = [];
    let totalHostEarnings = 0;

    if (isApprovedHostUser(user) || isSuperAdminUser(user)) {
        hostedListings = await Listing.findAll({
            where: { ownerId: user.id },
            order: [["createdAt", "DESC"]],
        });
        const listingIds = hostedListings.map((l) => l.id);

        if (listingIds.length > 0) {
            receivedBookings = await Booking.findAll({
                where: { listingId: { [Op.in]: listingIds } },
                include: [
                    { model: User, as: "guest" },
                    { model: Listing, as: "listing" },
                ],
                order: [["createdAt", "DESC"]],
            });

            totalHostEarnings = receivedBookings
                .filter((b) => {
                    const s = String(b.status || "").toUpperCase();
                    return s === "CONFIRMED" || s === "COMPLETED";
                })
                .reduce((sum, b) => sum + (Number(b.totalPrice) || 0), 0);
        }
    }

    res.render("users/dashboard.ejs", {
        user,
        myBookings,
        hostedListings,
        receivedBookings,
        totalHostEarnings,
    });
};
