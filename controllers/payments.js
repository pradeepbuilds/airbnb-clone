const crypto = require("crypto");
const { Transaction } = require("sequelize");
const {
    Booking,
    Listing,
    Payment,
    PaymentWebhookEvent,
    Notification,
    User,
    sequelize,
    Op,
} = require("../models/db.js");
const { razorpayOrderSchema, razorpayVerifySchema } = require("../schema.js");
const { isSuperAdminUser } = require("../middleware.js");
const {
    getRazorpayConfig,
    getRazorpayClient,
    verifyCheckoutSignature,
    verifyWebhookSignature,
} = require("../utils/razorpayClient.js");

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

function calculateBookingAmounts(listing, startDate, endDate) {
    const diffMs = endDate.getTime() - startDate.getTime();
    const totalNights = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    const basePrice = Math.round(Number(listing.price) * totalNights);
    const cleaningFee = Math.round(Number(listing.cleaningFee ?? 500));
    const serviceFee = Math.round(Number(listing.serviceFee ?? 300));
    const totalPrice = basePrice + cleaningFee + serviceFee;
    return { totalNights, basePrice, cleaningFee, serviceFee, totalPrice };
}

async function hasConfirmedOverlap({ listingId, startDate, endDate, excludeBookingId = null, transaction = null }) {
    const where = {
        listingId,
        status: { [Op.in]: ["CONFIRMED", "confirmed"] },
        [Op.and]: [
            { checkIn: { [Op.lt]: endDate } },
            { checkOut: { [Op.gt]: startDate } },
        ],
    };
    if (excludeBookingId) {
        where.id = { [Op.ne]: excludeBookingId };
    }
    const existing = await Booking.findOne({ where, transaction });
    return Boolean(existing);
}

async function confirmBookingAndPayment({
    bookingId,
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature = null,
    amountPaise,
    source = "checkout_callback",
}) {
    return sequelize.transaction(async (transaction) => {
        const booking = await Booking.findByPk(bookingId, {
            transaction,
            lock: Transaction.LOCK.UPDATE,
        });
        if (!booking) {
            return { ok: false, status: 404, error: "Booking record not found." };
        }
        const listing = booking.listingId
            ? await Listing.findByPk(booking.listingId, { transaction })
            : null;

        const payment = await Payment.findOne({
            where: { bookingId: booking.id },
            transaction,
            lock: Transaction.LOCK.UPDATE,
        });
        if (!payment) {
            return { ok: false, status: 404, error: "Payment record not found." };
        }

        if (payment.razorpayOrderId !== razorpayOrderId) {
            return { ok: false, status: 400, error: "Razorpay order mismatch for this booking." };
        }

        const expectedPaise = Math.round(Number(booking.totalPrice) * 100);
        if (Number(amountPaise) !== expectedPaise) {
            await payment.update(
                {
                    status: "FAILED",
                    failureReason: `Order amount mismatch. Expected ${expectedPaise} paise, got ${amountPaise}.`,
                },
                { transaction }
            );
            await booking.update({ status: "FAILED", paymentStatus: "FAILED" }, { transaction });
            return { ok: false, status: 400, error: "Payment amount does not match booking total." };
        }

        // Strict idempotency check
        const alreadyCaptured =
            String(payment.status).toUpperCase() === "CAPTURED" &&
            String(booking.status).toUpperCase() === "CONFIRMED";

        if (alreadyCaptured) {
            if (payment.razorpayPaymentId === razorpayPaymentId) {
                return {
                    ok: true,
                    duplicate: true,
                    bookingId: booking.id,
                    redirectUrl: `/bookings/${booking.id}/confirmation`,
                };
            }
            return { ok: false, status: 409, error: "Booking has already been paid with another transaction." };
        }

        // Re-check date availability under transaction lock before confirming
        const conflict = await hasConfirmedOverlap({
            listingId: booking.listingId,
            startDate: booking.checkIn,
            endDate: booking.checkOut,
            excludeBookingId: booking.id,
            transaction,
        });

        if (conflict) {
            await payment.update(
                {
                    status: "FAILED",
                    razorpayPaymentId,
                    razorpaySignature,
                    transactionId: razorpayPaymentId,
                    failureReason: "Availability conflict occurred before confirmation. Manual/gateway refund required.",
                    metadata: { ...(payment.metadata || {}), conflictAfterPayment: true, source },
                },
                { transaction }
            );
            await booking.update(
                {
                    status: "FAILED",
                    paymentStatus: "FAILED",
                    transactionId: razorpayPaymentId,
                },
                { transaction }
            );
            return {
                ok: false,
                status: 409,
                error: "Dates became unavailable before confirmation. Payment has been flagged for refund.",
            };
        }

        await payment.update(
            {
                status: "CAPTURED",
                razorpayPaymentId,
                razorpaySignature,
                transactionId: razorpayPaymentId,
                verifiedAt: new Date(),
                failureReason: null,
                metadata: { ...(payment.metadata || {}), verifiedVia: source },
            },
            { transaction }
        );

        await booking.update(
            {
                status: "CONFIRMED",
                paymentStatus: "PAID",
                paymentMethod: "Razorpay (Test Mode)",
                transactionId: razorpayPaymentId,
            },
            { transaction }
        );

        if (listing && listing.ownerId) {
            await Notification.create(
                {
                    recipientId: listing.ownerId,
                    senderId: booking.guestId,
                    type: "booking",
                    title: "New Reservation Confirmed!",
                    message: `Booking confirmed for "${listing.title}" (${booking.totalNights} nights). Paid ₹${Number(
                        booking.totalPrice
                    ).toLocaleString("en-IN")}.`,
                    link: "/host/bookings",
                },
                { transaction }
            );
        }

        return {
            ok: true,
            duplicate: false,
            bookingId: booking.id,
            redirectUrl: `/bookings/${booking.id}/confirmation`,
        };
    });
}

module.exports.createRazorpayOrder = async (req, res) => {
    const cfg = getRazorpayConfig();
    const rzp = getRazorpayClient();
    if (!cfg.configured || !rzp) {
        return res.status(503).json({
            error: cfg.reason || "Razorpay Test Mode is not properly configured.",
        });
    }

    const { error, value } = razorpayOrderSchema.validate(req.body);
    if (error) {
        return res.status(400).json({ error: error.details.map((d) => d.message).join(", ") });
    }

    const listing = await Listing.findByPk(value.listingId);
    if (!listing || listing.status !== "APPROVED") {
        return res.status(404).json({ error: "Selected property is not available for booking." });
    }

    const startDate = parseDateOnlyUtc(value.checkIn);
    const endDate = parseDateOnlyUtc(value.checkOut);
    const today = getTodayUtc();

    if (!startDate || !endDate || startDate < today) {
        return res.status(400).json({ error: "Check-in date cannot be in the past." });
    }
    if (endDate <= startDate) {
        return res.status(400).json({ error: "Check-out date must be after check-in date." });
    }
    if (value.guestCount > (listing.maxGuests || 4)) {
        return res.status(400).json({
            error: `Maximum ${listing.maxGuests || 4} guests allowed for this property.`,
        });
    }

    const overlap = await hasConfirmedOverlap({
        listingId: listing.id,
        startDate,
        endDate,
    });
    if (overlap) {
        return res.status(409).json({
            error: "Selected dates are already reserved. Please choose different dates.",
        });
    }

    const { totalNights, basePrice, cleaningFee, serviceFee, totalPrice } = calculateBookingAmounts(
        listing,
        startDate,
        endDate
    );
    const amountPaise = Math.round(totalPrice * 100);
    if (amountPaise < 100) {
        return res.status(400).json({ error: "Booking amount must be at least ₹1." });
    }

    const receipt = `wl_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    let order;
    try {
        order = await rzp.orders.create({
            amount: amountPaise,
            currency: "INR",
            receipt,
            notes: {
                listingId: listing.id,
                guestId: req.user.id,
            },
        });
    } catch (rzpErr) {
        const statusCode = Number(rzpErr && rzpErr.statusCode);
        const rzpDesc = rzpErr && rzpErr.error && rzpErr.error.description;
        if (statusCode === 401 || statusCode === 403) {
            return res.status(502).json({
                error: "Razorpay Test Mode authentication failed (401). Please update RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env with an active matching Test Mode pair.",
            });
        }
        return res.status(502).json({
            error: rzpDesc
                ? `Unable to initialize Razorpay order: ${rzpDesc}`
                : "Unable to initialize Razorpay order. Please check Test Mode configuration.",
        });
    }

    const invoiceNumber = `INV-${new Date().getUTCFullYear()}-${crypto.randomInt(100000, 999999)}`;

    const created = await sequelize.transaction(async (transaction) => {
        const booking = await Booking.create(
            {
                listingId: listing.id,
                guestId: req.user.id,
                checkIn: startDate,
                checkOut: endDate,
                totalNights,
                guestCount: value.guestCount,
                basePrice,
                cleaningFee,
                serviceFee,
                totalPrice,
                currency: "INR",
                status: "PENDING",
                paymentStatus: "PENDING",
                paymentMethod: "Razorpay (Test Mode)",
                transactionId: null,
                guestName: value.guestName,
                guestEmail: value.guestEmail,
                guestPhone: value.guestPhone,
                specialRequests: value.specialRequests || "",
                expiresAt: new Date(Date.now() + 30 * 60 * 1000),
            },
            { transaction }
        );

        await Payment.create(
            {
                bookingId: booking.id,
                userId: req.user.id,
                amount: totalPrice,
                currency: "INR",
                status: "CREATED",
                paymentMethod: "Razorpay (Test Mode)",
                gateway: "razorpay",
                razorpayOrderId: order.id,
                transactionId: null,
                invoiceNumber,
                metadata: { receipt, mode: "test" },
            },
            { transaction }
        );

        return booking;
    });

    return res.status(201).json({
        bookingId: created.id,
        orderId: order.id,
        amountPaise,
        totalPrice,
        currency: "INR",
        keyId: cfg.keyId,
        prefill: {
            name: value.guestName,
            email: value.guestEmail,
            contact: value.guestPhone,
        },
    });
};

module.exports.verifyRazorpayPayment = async (req, res) => {
    const cfg = getRazorpayConfig();
    const rzp = getRazorpayClient();
    if (!cfg.configured || !rzp) {
        return res.status(503).json({ error: cfg.reason || "Razorpay credentials not configured." });
    }

    const { error, value } = razorpayVerifySchema.validate(req.body);
    if (error) {
        return res.status(400).json({ error: error.details.map((d) => d.message).join(", ") });
    }

    const booking = await Booking.findByPk(value.bookingId);
    if (!booking || String(booking.guestId) !== String(req.user.id)) {
        return res.status(403).json({ error: "Unauthorized booking verification attempt." });
    }

    const sigValid = verifyCheckoutSignature({
        orderId: value.razorpay_order_id,
        paymentId: value.razorpay_payment_id,
        signature: value.razorpay_signature,
        keySecret: cfg.keySecret,
    });

    if (!sigValid) {
        await Payment.update(
            {
                status: "FAILED",
                failureReason: "Invalid Razorpay checkout signature.",
            },
            { where: { bookingId: booking.id, status: { [Op.ne]: "CAPTURED" } } }
        );
        return res.status(400).json({ error: "Invalid payment signature. Verification rejected." });
    }

    // Fetch payment / order from Razorpay API to verify actual paid amount & currency
    let fetchedPayment;
    try {
        fetchedPayment = await rzp.payments.fetch(value.razorpay_payment_id);
    } catch (fetchErr) {
        return res.status(502).json({ error: "Unable to verify payment status with Razorpay." });
    }

    if (
        !fetchedPayment ||
        fetchedPayment.order_id !== value.razorpay_order_id ||
        String(fetchedPayment.currency || "").toUpperCase() !== "INR" ||
        !["captured", "authorized"].includes(String(fetchedPayment.status || "").toLowerCase())
    ) {
        return res.status(400).json({ error: "Payment was not authorized or captured in INR." });
    }

    let result;
    try {
        result = await confirmBookingAndPayment({
            bookingId: booking.id,
            razorpayOrderId: value.razorpay_order_id,
            razorpayPaymentId: value.razorpay_payment_id,
            razorpaySignature: value.razorpay_signature,
            amountPaise: fetchedPayment.amount,
            source: "checkout_callback",
        });
    } catch (confirmErr) {
        const isOverlapErr =
            confirmErr?.parent?.code === "P0001" ||
            /overlap/i.test(String(confirmErr?.message || ""));
        try {
            await Payment.update(
                {
                    status: "FAILED",
                    razorpayPaymentId: value.razorpay_payment_id,
                    razorpaySignature: value.razorpay_signature,
                    transactionId: value.razorpay_payment_id,
                    failureReason: isOverlapErr
                        ? "Availability overlap prevented booking confirmation after payment; refund required."
                        : "Payment verified at gateway, but booking confirmation failed; refund/manual recovery required.",
                },
                { where: { bookingId: booking.id, status: { [Op.ne]: "CAPTURED" } } }
            );
            await Booking.update(
                {
                    status: "FAILED",
                    paymentStatus: "FAILED",
                    transactionId: value.razorpay_payment_id,
                },
                { where: { id: booking.id, status: { [Op.ne]: "CONFIRMED" } } }
            );
        } catch (_secondaryErr) {
            // Best-effort failure audit logging
        }
        return res.status(isOverlapErr ? 409 : 500).json({
            error: isOverlapErr
                ? "Dates became unavailable before confirmation. Payment has been flagged for refund."
                : "Payment succeeded, but booking confirmation failed. Your reservation was not confirmed and has been flagged for support/refund.",
        });
    }

    if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
    }

    return res.status(200).json({
        success: true,
        duplicate: result.duplicate,
        bookingId: result.bookingId,
        redirectUrl: result.redirectUrl,
    });
};

module.exports.markPaymentFailed = async (req, res) => {
    const { bookingId, razorpay_order_id, razorpay_payment_id, reason } = req.body || {};
    if (!bookingId) return res.status(400).json({ error: "bookingId is required." });

    const booking = await Booking.findByPk(bookingId);
    if (!booking || String(booking.guestId) !== String(req.user.id)) {
        return res.status(403).json({ error: "Unauthorized." });
    }
    if (String(booking.status).toUpperCase() === "CONFIRMED") {
        return res.status(200).json({ success: true, status: "CONFIRMED" });
    }

    await sequelize.transaction(async (transaction) => {
        await Payment.update(
            {
                status: "FAILED",
                razorpayPaymentId: razorpay_payment_id || null,
                failureReason: String(reason || "Payment declined by gateway or bank.").slice(0, 300),
            },
            {
                where: {
                    bookingId: booking.id,
                    ...(razorpay_order_id ? { razorpayOrderId: razorpay_order_id } : {}),
                    status: { [Op.ne]: "CAPTURED" },
                },
                transaction,
            }
        );

        await booking.update(
            { status: "FAILED", paymentStatus: "FAILED" },
            { transaction }
        );
    });

    return res.status(200).json({ success: true, status: "FAILED" });
};

module.exports.markPaymentCancelled = async (req, res) => {
    const { bookingId } = req.body || {};
    if (!bookingId) return res.status(400).json({ error: "bookingId is required." });

    const booking = await Booking.findByPk(bookingId);
    if (!booking || String(booking.guestId) !== String(req.user.id)) {
        return res.status(403).json({ error: "Unauthorized." });
    }
    if (String(booking.status).toUpperCase() === "CONFIRMED") {
        return res.status(200).json({ success: true, status: "CONFIRMED" });
    }

    await sequelize.transaction(async (transaction) => {
        await Payment.update(
            {
                status: "CANCELLED",
                failureReason: "Guest closed Razorpay checkout before completing payment.",
            },
            { where: { bookingId: booking.id, status: "CREATED" }, transaction }
        );

        await booking.update(
            {
                status: "CANCELLED",
                paymentStatus: "CANCELLED",
                cancelledAt: new Date(),
                cancellationReason: "Checkout cancelled before payment completion.",
            },
            { transaction }
        );
    });

    return res.status(200).json({ success: true, status: "CANCELLED" });
};

module.exports.handleRazorpayWebhook = async (req, res) => {
    const signature = req.headers["x-razorpay-signature"];
    const webhookSecret = String(process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();
    if (!webhookSecret) {
        return res.status(503).json({ error: "RAZORPAY_WEBHOOK_SECRET is not configured." });
    }

    const rawBody = req.rawBody || JSON.stringify(req.body || {});
    if (!verifyWebhookSignature({ rawBody, signature, webhookSecret })) {
        return res.status(400).json({ error: "Invalid webhook signature." });
    }

    const payload = req.body || {};
    const eventType = String(payload.event || "unknown");
    const paymentEntity = payload.payload && payload.payload.payment && payload.payload.payment.entity;
    const orderEntity = payload.payload && payload.payload.order && payload.payload.order.entity;

    const rzpOrderId = (paymentEntity && paymentEntity.order_id) || (orderEntity && orderEntity.id) || null;
    const rzpPaymentId = (paymentEntity && paymentEntity.id) || null;
    const eventId =
        String(req.headers["x-razorpay-event-id"] || "").trim() ||
        crypto
            .createHash("sha256")
            .update(`${eventType}|${rzpOrderId || ""}|${rzpPaymentId || ""}`)
            .digest("hex");

    // Strict idempotency check
    const existingEvent = await PaymentWebhookEvent.findOne({ where: { eventId } });
    if (existingEvent) {
        return res.status(200).json({ received: true, duplicate: true });
    }

    await PaymentWebhookEvent.create({
        eventId,
        eventType,
        razorpayOrderId: rzpOrderId,
        razorpayPaymentId: rzpPaymentId,
        payload,
    });

    if (!rzpOrderId) {
        return res.status(200).json({ received: true, ignored: true });
    }

    const payment = await Payment.findOne({ where: { razorpayOrderId: rzpOrderId } });
    if (!payment) {
        return res.status(200).json({ received: true, ignored: true });
    }

    if (eventType === "payment.captured" || eventType === "order.paid") {
        const amountPaise = (paymentEntity && paymentEntity.amount) || (orderEntity && orderEntity.amount_paid);
        const result = await confirmBookingAndPayment({
            bookingId: payment.bookingId,
            razorpayOrderId: rzpOrderId,
            razorpayPaymentId: rzpPaymentId || payment.razorpayPaymentId || `wh_${eventId.slice(0, 14)}`,
            amountPaise,
            source: "razorpay_webhook",
        });
        return res.status(200).json({ received: true, confirmed: result.ok, duplicate: Boolean(result.duplicate) });
    }

    if (eventType === "payment.failed") {
        await sequelize.transaction(async (transaction) => {
            await Payment.update(
                {
                    status: "FAILED",
                    razorpayPaymentId: rzpPaymentId || payment.razorpayPaymentId,
                    failureReason:
                        (paymentEntity && (paymentEntity.error_description || paymentEntity.error_reason)) ||
                        "Payment failed webhook received",
                },
                { where: { id: payment.id, status: { [Op.ne]: "CAPTURED" } }, transaction }
            );
            await Booking.update(
                { status: "FAILED", paymentStatus: "FAILED" },
                { where: { id: payment.bookingId, status: { [Op.ne]: "CONFIRMED" } }, transaction }
            );
        });
    }

    return res.status(200).json({ received: true });
};

module.exports.viewInvoice = async (req, res) => {
    const { id } = req.params;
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

    const isGuest = String(booking.guestId) === String(req.user.id);
    if (!isGuest && !isSuperAdminUser(req.user)) {
        req.flash("error", "Access denied!");
        return res.status(403).redirect("/bookings");
    }

    const payment = await Payment.findOne({ where: { bookingId: booking.id } });

    res.render("bookings/invoice.ejs", {
        booking,
        payment,
    });
};

module.exports._internals = {
    calculateBookingAmounts,
    hasConfirmedOverlap,
    confirmBookingAndPayment,
};
