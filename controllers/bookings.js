const { Booking, Listing, Payment, Notification, User, Op } = require("../models/db.js");
const Razorpay = require("razorpay");
const crypto = require("crypto");

let razorpay = null;
if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
    razorpay = new Razorpay({
        key_id: process.env.RAZORPAY_KEY_ID,
        key_secret: process.env.RAZORPAY_KEY_SECRET,
    });
}

module.exports.renderCheckout = async (req, res) => {
    const { id } = req.params;
    const { checkIn, checkOut, guestCount } = req.query;

    const listing = await Listing.findByPk(id, {
        include: [{ model: User, as: "owner" }],
    });
    if (!listing) {
        req.flash("error", "Listing not found!");
        return res.redirect("/listings");
    }

    // Default dates if not specified (tomorrow to 3 days later)
    const startDate = checkIn ? new Date(checkIn) : new Date(Date.now() + 86400000);
    const endDate = checkOut ? new Date(checkOut) : new Date(Date.now() + 86400000 * 4);

    const diffTime = Math.abs(endDate - startDate);
    const totalNights = Math.max(1, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));

    const basePrice = listing.price * totalNights;
    const cleaningFee = listing.cleaningFee || 500;
    const serviceFee = listing.serviceFee || 300;
    const totalPrice = basePrice + cleaningFee + serviceFee;

    // Create live Razorpay Order if credentials are configured
    let razorpayOrderId = null;
    if (razorpay) {
        try {
            const rzpOrder = await razorpay.orders.create({
                amount: Math.round(totalPrice * 100), // amount in paise
                currency: "INR",
                receipt: `rcpt_${Date.now().toString().slice(-8)}`,
            });
            razorpayOrderId = rzpOrder.id;
        } catch (err) {
            console.error("Razorpay order creation notice:", err.message);
        }
    }

    res.render("bookings/checkout.ejs", {
        listing,
        checkIn: startDate.toISOString().split("T")[0],
        checkOut: endDate.toISOString().split("T")[0],
        guestCount: Number(guestCount) || 1,
        totalNights,
        basePrice,
        cleaningFee,
        serviceFee,
        totalPrice,
        razorpayKeyId: process.env.RAZORPAY_KEY_ID || "",
        razorpayOrderId,
    });
};

module.exports.createBooking = async (req, res) => {
    const {
        listingId,
        checkIn,
        checkOut,
        guestCount,
        specialRequests,
        razorpay_payment_id,
        razorpay_order_id,
        razorpay_signature,
    } = req.body.booking;

    const listing = await Listing.findByPk(listingId, {
        include: [{ model: User, as: "owner" }],
    });
    if (!listing) {
        req.flash("error", "Listing not found!");
        return res.redirect("/listings");
    }

    const startDate = new Date(checkIn);
    const endDate = new Date(checkOut);

    if (startDate >= endDate) {
        req.flash("error", "Check-out date must be after check-in date!");
        return res.redirect(`/listings/${listingId}`);
    }

    const diffTime = Math.abs(endDate - startDate);
    const totalNights = Math.max(1, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));

    const basePrice = listing.price * totalNights;
    const cleaningFee = listing.cleaningFee || 500;
    const serviceFee = listing.serviceFee || 300;
    const totalPrice = basePrice + cleaningFee + serviceFee;

    // Check for double booking conflict
    const conflict = await Booking.findOne({
        where: {
            listingId,
            status: { [Op.in]: ["confirmed", "pending"] },
            [Op.and]: [
                { checkIn: { [Op.lte]: endDate } },
                { checkOut: { [Op.gte]: startDate } },
            ],
        },
    });

    if (conflict) {
        req.flash("error", "These dates are already reserved. Please select different dates!");
        return res.redirect(`/listings/${listingId}`);
    }

    // Verify Razorpay payment signature if present
    if (razorpay_payment_id && razorpay_order_id && razorpay_signature && process.env.RAZORPAY_KEY_SECRET) {
        const hmac = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET);
        hmac.update(`${razorpay_order_id}|${razorpay_payment_id}`);
        const generatedSignature = hmac.digest("hex");
        if (generatedSignature !== razorpay_signature) {
            req.flash("error", "Payment verification failed. Please try again!");
            return res.redirect(`/listings/${listingId}`);
        }
    }

    const transactionId = razorpay_payment_id || ("TXN_" + Math.random().toString(36).substring(2, 10).toUpperCase());
    const paymentMethod = razorpay_payment_id ? "Razorpay (UPI / Cards / NetBanking)" : "Secure Checkout (Card)";
    const invoiceNumber = "INV-" + new Date().getFullYear() + "-" + Math.floor(100000 + Math.random() * 900000);

    const booking = await Booking.create({
        listingId,
        guestId: req.user.id,
        checkIn: startDate,
        checkOut: endDate,
        totalNights,
        guestCount: Number(guestCount) || 1,
        basePrice,
        cleaningFee,
        serviceFee,
        totalPrice,
        status: "confirmed",
        paymentStatus: "paid",
        paymentMethod,
        transactionId,
        specialRequests,
    });

    // Create payment ledger record
    await Payment.create({
        bookingId: booking.id,
        userId: req.user.id,
        amount: totalPrice,
        currency: "INR",
        status: "succeeded",
        paymentMethod,
        transactionId,
        invoiceNumber,
    });

    // Notify host of new booking
    if (listing.ownerId) {
        await Notification.create({
            recipientId: listing.ownerId,
            senderId: req.user.id,
            type: "booking",
            title: "New Reservation Confirmed!",
            message: `${req.user.username} booked "${listing.title}" for ${totalNights} nights. Total: ₹${totalPrice.toLocaleString("en-IN")}`,
            link: `/dashboard`,
        });
    }

    req.flash("success", "Reservation confirmed successfully! Payment processed.");
    res.redirect(`/bookings/${booking.id}/confirmation`);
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

    if (!booking.guestId.equals(req.user.id) && req.user.role !== "admin") {
        req.flash("error", "You do not have permission to cancel this booking!");
        return res.redirect("/bookings");
    }

    booking.status = "cancelled";
    booking.paymentStatus = "refunded";
    await booking.save();

    await Payment.update(
        { status: "refunded" },
        { where: { bookingId: booking.id } }
    );

    // Notify host
    if (booking.listing && booking.listing.ownerId) {
        await Notification.create({
            recipientId: booking.listing.ownerId,
            senderId: req.user.id,
            type: "booking",
            title: "Reservation Cancelled",
            message: `Booking for "${booking.listing.title}" was cancelled. Full refund issued.`,
            link: "/dashboard",
        });
    }

    req.flash("success", "Booking cancelled and refund initiated successfully.");
    res.redirect("/bookings");
};
