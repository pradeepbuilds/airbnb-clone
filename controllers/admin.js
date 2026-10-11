const User = require("../models/user.js");
const Listing = require("../models/listings.js");
const Booking = require("../models/booking.js");
const Payment = require("../models/payment.js");

module.exports.dashboard = async (req, res) => {
    const totalUsers = await User.count();
    const totalHosts = await User.count({ where: { role: "host" } });
    const totalListings = await Listing.count();
    const totalBookings = await Booking.count();

    const totalRevenue = (await Payment.sum("amount", { where: { status: "succeeded" } })) || 0;

    const recentBookings = await Booking.findAll({
        include: [
            { model: User, as: "guest" },
            { model: Listing, as: "listing" },
        ],
        order: [["createdAt", "DESC"]],
        limit: 8,
    });

    const users = await User.findAll({
        order: [["createdAt", "DESC"]],
        limit: 10,
    });

    const listings = await Listing.findAll({
        include: [{ model: User, as: "owner" }],
        order: [["createdAt", "DESC"]],
        limit: 10,
    });

    res.render("admin/dashboard.ejs", {
        stats: {
            totalUsers,
            totalHosts,
            totalListings,
            totalBookings,
            totalRevenue,
        },
        recentBookings,
        users,
        listings,
    });
};

module.exports.updateUserRole = async (req, res) => {
    const { userId } = req.params;
    const { role } = req.body;
    if (["guest", "host", "admin"].includes(role)) {
        await User.update({ role }, { where: { id: userId } });
        req.flash("success", `User role updated to ${role}`);
    }
    res.redirect("/admin");
};

module.exports.deleteUser = async (req, res) => {
    const { userId } = req.params;
    if (userId.toString() === req.user._id.toString()) {
        req.flash("error", "You cannot delete your own admin account!");
        return res.redirect("/admin");
    }
    await User.destroy({ where: { id: userId } });
    req.flash("success", "User account removed.");
    res.redirect("/admin");
};

module.exports.deleteListing = async (req, res) => {
    const { listingId } = req.params;
    await Listing.destroy({ where: { id: listingId } });
    req.flash("success", "Listing removed by administrator.");
    res.redirect("/admin");
};
