const Payment = require("../models/payment.js");
const Booking = require("../models/booking.js");
const User = require("../models/user.js");
const Listing = require("../models/listings.js");

module.exports.viewInvoice = async (req, res) => {
    const { id } = req.params; // booking id
    const booking = await Booking.findByPk(id, {
        include: [
            { model: Listing, as: "listing" },
            { model: User, as: "guest" },
        ],
    });

    if (!booking) {
        req.flash("error", "Booking record not found!");
        return res.redirect("/bookings");
    }

    const isGuest = booking.guestId === req.user.id || (booking.guest && booking.guest.id === req.user.id);
    if (!isGuest && req.user.role !== "admin") {
        req.flash("error", "Access denied!");
        return res.redirect("/bookings");
    }

    const payment = await Payment.findOne({ where: { bookingId: booking.id } });

    res.render("bookings/invoice.ejs", {
        booking,
        payment,
    });
};
