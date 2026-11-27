const { Booking, Listing, Payment, Notification, User, Op } = require("../models/db.js");
const { isSuperAdminUser } = require("../middleware.js");
const { getRazorpayConfig } = require("../utils/razorpayClient.js");

function parseDateOnlyUtc(dateStr) {
    if (!dateStr) return null;
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return null;
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function getTodayUtc() {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

module.exports.renderCheckout = async (req, res) => {
    const { id } = req.params;
    const { checkIn, checkOut, guestCount } = req.query;

    const listing = await Listing.findByPk(id, {
        include: [{ model: User, as: "owner" }],
    });
    if (!listing || listing.status !== "APPROVED") {
        req.flash("error", "Listing is not available for booking.");
        return res.redirect("/listings");
    }

    const today = getTodayUtc();
    const defaultStart = new Date(today.getTime() + 86400000);
    const defaultEnd = new Date(today.getTime() + 86400000 * 4);

    const startDate = checkIn ? parseDateOnlyUtc(checkIn) : defaultStart;
    const endDate = checkOut ? parseDateOnlyUtc(checkOut) : defaultEnd;

    if (!startDate || !endDate || startDate < today) {
        req.flash("error", "Please select a valid check-in date (today or later).");
        return res.redirect(`/listings/${id}`);
    }
    if (endDate <= startDate) {
        req.flash("error", "Check-out date must be strictly after check-in date.");
        return res.redirect(`/listings/${id}`);
    }

    const guestsNum = Math.max(1, Number(guestCount) || 1);
    if (guestsNum > (listing.maxGuests || 4)) {
        req.flash("error", `Maximum ${listing.maxGuests || 4} guests allowed for this property.`);
        return res.redirect(`/listings/${id}`);
    }

    const conflict = await Booking.findOne({
        where: {
            listingId: listing.id,
            status: { [Op.in]: ["CONFIRMED", "confirmed"] },
            [Op.and]: [
                { checkIn: { [Op.lt]: endDate } },
                { checkOut: { [Op.gt]: startDate } },
            ],
        },
    });
    if (conflict) {
        req.flash("error", "Selected dates are already reserved. Please select different dates.");
        return res.redirect(`/listings/${id}`);
    }

    const totalNights = Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24));
    const basePrice = Number(listing.price) * totalNights;
    const cleaningFee = Number(listing.cleaningFee ?? 500);
    const serviceFee = Number(listing.serviceFee ?? 300);
    const totalPrice = basePrice + cleaningFee + serviceFee;

    const rzpConfig = getRazorpayConfig();

    res.render("bookings/checkout.ejs", {
        listing,
        checkIn: startDate.toISOString().split("T")[0],
        checkOut: endDate.toISOString().split("T")[0],
        guestCount: guestsNum,
        totalNights,
        basePrice,
        cleaningFee,
        serviceFee,
        totalPrice,
        razorpayReady: rzpConfig.configured,
        razorpayConfigError: rzpConfig.reason,
        razorpayKeyId: rzpConfig.keyId,
    });
};

// Direct POST /bookings bypasses Razorpay checkout and is strictly rejected
module.exports.createBooking = async (req, res) => {
    const msg = "Direct unpaid booking submission is disabled. Please complete payment via Razorpay Checkout.";
    if (req.xhr || (req.headers.accept && req.headers.accept.includes("application/json"))) {
        return res.status(400).json({ error: msg });
    }
    req.flash("error", msg);
    const listingId = req.body && req.body.booking && req.body.booking.listingId;
    return res.status(400).redirect(listingId ? `/listings/${listingId}` : "/listings");
};

module.exports.showConfirmation = async (req, res) => {
    const { id } = req.params;
    const booking = await Booking.findByPk(id, {
        include: [
            { model: Listing, as: "listing" },
            { model: User, as: "guest" },
        ],
    });

    if (!booking) {
        req.flash("error", "Booking not found!");
        return res.redirect("/listings");
    }

    const isBookingGuest = String(booking.guestId) === String(req.user.id);
    const isListingHost =
        booking.listing && booking.listing.ownerId && String(booking.listing.ownerId) === String(req.user.id);
    if (!isBookingGuest && !isListingHost && !isSuperAdminUser(req.user)) {
        const msg = "Access denied: You do not have permission to view this booking.";
        if (req.xhr || (req.headers.accept && req.headers.accept.includes("application/json"))) {
            return res.status(403).json({ error: msg });
        }
        req.flash("error", msg);
        return res.redirect("/bookings");
    }

    const payment = await Payment.findOne({ where: { bookingId: booking.id } });

    res.render("bookings/confirmation.ejs", {
        booking,
        payment,
    });
};

module.exports.myBookings = async (req, res) => {
    const bookings = await Booking.findAll({
        where: { guestId: req.user.id },
        include: [{ model: Listing, as: "listing" }],
        order: [["createdAt", "DESC"]],
    });

    res.render("bookings/index.ejs", { bookings });
};

module.exports.cancelBooking = async (req, res) => {
    const { id } = req.params;
    const booking = await Booking.findByPk(id, {
        include: [{ model: Listing, as: "listing" }],
    });

    if (!booking) {
        req.flash("error", "Booking not found!");
        return res.redirect("/bookings");
    }

    if (String(booking.guestId) !== String(req.user.id) && !isSuperAdminUser(req.user)) {
        req.flash("error", "You do not have permission to cancel this booking!");
        return res.status(403).redirect("/bookings");
    }

    const currentStatus = String(booking.status || "").toUpperCase();
    if (currentStatus !== "CONFIRMED" && currentStatus !== "PENDING") {
        req.flash("error", "Only active bookings can be cancelled.");
        return res.redirect("/bookings");
    }

    if (new Date(booking.checkIn) <= getTodayUtc()) {
        req.flash("error", "Bookings cannot be cancelled on or after check-in date.");
        return res.redirect("/bookings");
    }

    const wasPaid = String(booking.paymentStatus || "").toUpperCase() === "PAID";
    booking.status = "CANCELLED";
    booking.paymentStatus = wasPaid ? "REFUNDED" : "CANCELLED";
    booking.cancelledAt = new Date();
    booking.cancellationReason = "Cancelled by guest prior to check-in";
    booking.refundAmount = wasPaid ? Number(booking.totalPrice) : 0;
    await booking.save();

    await Payment.update(
        { status: wasPaid ? "REFUNDED" : "CANCELLED" },
        { where: { bookingId: booking.id } }
    );

    if (booking.listing && booking.listing.ownerId) {
        await Notification.create({
            recipientId: booking.listing.ownerId,
            senderId: req.user.id,
            type: "booking",
            title: "Reservation Cancelled",
            message: `Booking for "${booking.listing.title}" was cancelled.`,
            link: "/host/bookings",
        });
    }

    req.flash(
        "success",
        wasPaid ? "Booking cancelled and refund initiated." : "Pending reservation cancelled."
    );
    res.redirect("/bookings");
};
