const { User, Listing, Booking, Op } = require("../models/db.js");

module.exports.renderSignup = (req, res) => {
    res.render("users/signup.ejs");
};

module.exports.signup = async (req, res, next) => {
    try {
        const { username, email, password, role } = req.body;
        const registeredUser = await User.register(
            {
                username,
                email,
                role: role === "host" ? "host" : "guest",
                name: username,
            },
            password
        );

        // Automatic login upon registration
        req.login(registeredUser, (err) => {
            if (err) return next(err);
            req.flash("success", `Welcome to WanderLust, ${username}!`);
            res.redirect("/listings");
        });
    } catch (err) {
        req.flash("error", err.message);
        res.redirect("/signup");
    }
};

module.exports.renderLogin = (req, res) => {
    res.render("users/login.ejs");
};

module.exports.login = async (req, res) => {
    req.flash("success", `Welcome back, ${req.user.username}!`);
    const redirectUrl = res.locals.redirectUrl || "/listings";
    res.redirect(redirectUrl);
};

module.exports.logout = (req, res, next) => {
    req.logout((err) => {
        if (err) return next(err);
        req.flash("success", "You have been logged out safely.");
        res.redirect("/listings");
    });
};

module.exports.renderProfile = async (req, res) => {
    const user = await User.findByPk(req.user.id);
    res.render("users/profile.ejs", { user });
};

module.exports.updateProfile = async (req, res) => {
    const { name, bio, phone, role, preferredCurrency } = req.body;
    const user = await User.findByPk(req.user.id);
    if (user) {
        await user.update({
            name,
            bio,
            phone,
            role: ["guest", "host", "admin"].includes(role) ? role : req.user.role,
            preferredCurrency: ["INR", "USD", "EUR", "GBP"].includes(preferredCurrency)
                ? preferredCurrency
                : req.user.preferredCurrency,
        });
    }

    req.flash("success", "Profile updated successfully!");
    res.redirect("/profile");
};

module.exports.renderDashboard = async (req, res) => {
    const user = req.user;

    // Load guest bookings
    const myBookings = await Booking.findAll({
        where: { guestId: user.id },
        include: [{ model: Listing, as: "listing" }],
        order: [["createdAt", "DESC"]],
    });

    // If host, load their hosted listings and received bookings
    let hostedListings = [];
    let receivedBookings = [];
    let totalHostEarnings = 0;

    if (user.role === "host" || user.role === "admin") {
        hostedListings = await Listing.findAll({ where: { ownerId: user.id } });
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
                .filter((b) => b.status === "confirmed" || b.status === "completed")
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
