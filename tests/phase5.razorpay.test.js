process.env.NODE_ENV = "test";
process.env.DB_URL = process.env.DB_URL || "postgres://user:pass@localhost:5432/wanderlust_test";

const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");

const razorpayClient = require("../utils/razorpayClient.js");
const paymentController = require("../controllers/payments.js");
const {
    Booking,
    Listing,
    Payment,
    PaymentWebhookEvent,
    Notification,
    sequelize,
} = require("../models/db.js");

function makeMockRes() {
    const res = {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        },
        render(view, locals) {
            this.view = view;
            this.body = locals;
            return this;
        },
        redirect(url) {
            this.redirectUrl = url;
            return this;
        },
    };
    return res;
}

function futureDateStr(daysFromNow) {
    const d = new Date(Date.now() + daysFromNow * 24 * 60 * 60 * 1000);
    return d.toISOString().split("T")[0];
}

test("Phase 5 Unit: razorpayClient enforces Test Mode (rzp_test_*) and timing-safe HMAC verification", async (t) => {
    const origKeyId = process.env.RAZORPAY_KEY_ID;
    const origKeySecret = process.env.RAZORPAY_KEY_SECRET;
    const origWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

    t.after(() => {
        process.env.RAZORPAY_KEY_ID = origKeyId || "";
        process.env.RAZORPAY_KEY_SECRET = origKeySecret || "";
        process.env.RAZORPAY_WEBHOOK_SECRET = origWebhookSecret || "";
        razorpayClient.setRazorpayClientForTest(null);
    });

    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    assert.strictEqual(razorpayClient.getRazorpayConfig().configured, false);

    process.env.RAZORPAY_KEY_ID = "rzp_live_1234567890abcd";
    process.env.RAZORPAY_KEY_SECRET = "secret_live_123456";
    const liveCfg = razorpayClient.getRazorpayConfig();
    assert.strictEqual(liveCfg.configured, false);
    assert.match(liveCfg.reason, /TEST MODE/i);

    process.env.RAZORPAY_KEY_ID = "rzp_test_samplekey1234";
    process.env.RAZORPAY_KEY_SECRET = "test_secret_123456";
    const testCfg = razorpayClient.getRazorpayConfig();
    assert.strictEqual(testCfg.configured, true);
    assert.strictEqual(testCfg.isTestMode, true);

    const validSig = crypto
        .createHmac("sha256", "test_secret_123456")
        .update("order_123|pay_456")
        .digest("hex");

    assert.strictEqual(
        razorpayClient.verifyCheckoutSignature({
            orderId: "order_123",
            paymentId: "pay_456",
            signature: validSig,
            keySecret: "test_secret_123456",
        }),
        true
    );
    assert.strictEqual(
        razorpayClient.verifyCheckoutSignature({
            orderId: "order_123",
            paymentId: "pay_456",
            signature: "deadbeef".repeat(8),
            keySecret: "test_secret_123456",
        }),
        false
    );
    assert.strictEqual(
        razorpayClient.verifyCheckoutSignature({
            orderId: "order_123",
            paymentId: "pay_456",
            signature: "short",
            keySecret: "test_secret_123456",
        }),
        false
    );

    const rawBody = Buffer.from(JSON.stringify({ event: "payment.captured" }), "utf8");
    const whSig = crypto.createHmac("sha256", "wh_secret_999").update(rawBody).digest("hex");
    assert.strictEqual(
        razorpayClient.verifyWebhookSignature({
            rawBody,
            signature: whSig,
            webhookSecret: "wh_secret_999",
        }),
        true
    );
    assert.strictEqual(
        razorpayClient.verifyWebhookSignature({
            rawBody,
            signature: "0".repeat(64),
            webhookSecret: "wh_secret_999",
        }),
        false
    );
});

test("Phase 5 Unit: All 8 Razorpay edge cases (success, failed, cancelled, bad sig, duplicate, missing/live creds, conflict, booking update failure)", async (t) => {
    const origKeyId = process.env.RAZORPAY_KEY_ID;
    const origKeySecret = process.env.RAZORPAY_KEY_SECRET;
    const origWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

    const origListingFindByPk = Listing.findByPk;
    const origBookingFindOne = Booking.findOne;
    const origBookingFindByPk = Booking.findByPk;
    const origBookingCreate = Booking.create;
    const origBookingUpdate = Booking.update;
    const origPaymentFindOne = Payment.findOne;
    const origPaymentCreate = Payment.create;
    const origPaymentUpdate = Payment.update;
    const origNotificationCreate = Notification.create;
    const origWebhookFindOne = PaymentWebhookEvent.findOne;
    const origWebhookCreate = PaymentWebhookEvent.create;
    const origTransaction = sequelize.transaction;

    t.after(async () => {
        process.env.RAZORPAY_KEY_ID = origKeyId || "";
        process.env.RAZORPAY_KEY_SECRET = origKeySecret || "";
        process.env.RAZORPAY_WEBHOOK_SECRET = origWebhookSecret || "";
        razorpayClient.setRazorpayClientForTest(null);

        Listing.findByPk = origListingFindByPk;
        Booking.findOne = origBookingFindOne;
        Booking.findByPk = origBookingFindByPk;
        Booking.create = origBookingCreate;
        Booking.update = origBookingUpdate;
        Payment.findOne = origPaymentFindOne;
        Payment.create = origPaymentCreate;
        Payment.update = origPaymentUpdate;
        Notification.create = origNotificationCreate;
        PaymentWebhookEvent.findOne = origWebhookFindOne;
        PaymentWebhookEvent.create = origWebhookCreate;
        sequelize.transaction = origTransaction;
    });

    process.env.RAZORPAY_KEY_ID = "rzp_test_unitkey123456";
    process.env.RAZORPAY_KEY_SECRET = "unit_secret_123456789";
    process.env.RAZORPAY_WEBHOOK_SECRET = "unit_webhook_secret_123";
    sequelize.transaction = async (fn) => fn({ fakeTx: true });
    Notification.create = async () => ({});

    const userId = "11111111-1111-4111-8111-111111111111";
    const listingId = "22222222-2222-4222-8222-222222222222";
    const bookingId = "33333333-3333-4333-8333-333333333333";

    // Case 6: Missing or live Razorpay credentials return 503 cleanly
    process.env.RAZORPAY_KEY_ID = "rzp_live_forbidden";
    let res = makeMockRes();
    await paymentController.createRazorpayOrder({ user: { id: userId }, body: {} }, res);
    assert.strictEqual(res.statusCode, 503);
    assert.match(res.body.error, /TEST MODE/i);

    delete process.env.RAZORPAY_KEY_ID;
    res = makeMockRes();
    await paymentController.verifyRazorpayPayment({ user: { id: userId }, body: {} }, res);
    assert.strictEqual(res.statusCode, 503);

    // Restore Test Mode keys
    process.env.RAZORPAY_KEY_ID = "rzp_test_unitkey123456";

    // Case 6b: Razorpay upstream 401 auth failure surfaces actionable non-secret error
    razorpayClient.setRazorpayClientForTest({
        orders: {
            create: async () => {
                const err = new Error("Auth failed");
                err.statusCode = 401;
                err.error = { description: "Authentication failed", code: "BAD_REQUEST_ERROR" };
                throw err;
            },
        },
        payments: { fetch: async () => null },
    });
    Listing.findByPk = async () => ({
        id: listingId,
        status: "APPROVED",
        maxGuests: 4,
        price: 2000,
        cleaningFee: 500,
        serviceFee: 300,
    });
    Booking.findOne = async () => null;
    res = makeMockRes();
    await paymentController.createRazorpayOrder(
        {
            user: { id: userId },
            body: {
                listingId,
                checkIn: futureDateStr(5),
                checkOut: futureDateStr(7),
                guestCount: 2,
                guestName: "Test Guest",
                guestEmail: "guest@example.com",
                guestPhone: "+919999999999",
            },
        },
        res
    );
    assert.strictEqual(res.statusCode, 502);
    assert.match(res.body.error, /authentication failed \(401\)/i);

    // Case 7a: Availability conflict during create-order returns 409 and never calls Razorpay API
    let rzpOrderCreatedCalled = false;
    razorpayClient.setRazorpayClientForTest({
        orders: {
            create: async () => {
                rzpOrderCreatedCalled = true;
                return { id: "order_should_not_exist" };
            },
        },
        payments: { fetch: async () => null },
    });
    Listing.findByPk = async () => ({
        id: listingId,
        status: "APPROVED",
        maxGuests: 4,
        price: 2000,
        cleaningFee: 500,
        serviceFee: 300,
    });
    Booking.findOne = async () => ({ id: "existing_confirmed" });

    res = makeMockRes();
    await paymentController.createRazorpayOrder(
        {
            user: { id: userId },
            body: {
                listingId,
                checkIn: futureDateStr(5),
                checkOut: futureDateStr(7),
                guestCount: 2,
                guestName: "Test Guest",
                guestEmail: "guest@example.com",
                guestPhone: "+919999999999",
            },
        },
        res
    );
    assert.strictEqual(res.statusCode, 409);
    assert.strictEqual(rzpOrderCreatedCalled, false);

    // Case 1 & 4 & 5: Successful order creation, invalid signature rejection, valid confirmation, and duplicate callback idempotency
    let storedBooking = null;
    let storedPayment = null;

    Booking.findOne = async () => null;
    Booking.create = async (data) => {
        storedBooking = {
            id: bookingId,
            ...data,
            listing: { id: listingId, title: "Test Villa", ownerId: "99999999-9999-4999-8999-999999999999" },
            async update(patch) {
                Object.assign(storedBooking, patch);
                return storedBooking;
            },
        };
        return storedBooking;
    };
    Payment.create = async (data) => {
        storedPayment = {
            id: "44444444-4444-4444-8444-444444444444",
            ...data,
            async update(patch) {
                Object.assign(storedPayment, patch);
                return storedPayment;
            },
        };
        return storedPayment;
    };
    Booking.findByPk = async (id) => (id === bookingId ? storedBooking : null);
    Payment.findOne = async () => storedPayment;
    Payment.update = async (patch) => {
        if (storedPayment) Object.assign(storedPayment, patch);
    };
    Booking.update = async (patch) => {
        if (storedBooking) Object.assign(storedBooking, patch);
    };

    razorpayClient.setRazorpayClientForTest({
        orders: {
            create: async ({ amount, currency }) => ({
                id: "order_unit_101",
                amount,
                currency,
            }),
        },
        payments: {
            fetch: async (paymentId) => ({
                id: paymentId,
                order_id: "order_unit_101",
                currency: "INR",
                status: "captured",
                amount: 480000, // (2000 * 2 + 500 + 300) * 100
            }),
        },
    });

    res = makeMockRes();
    await paymentController.createRazorpayOrder(
        {
            user: { id: userId },
            body: {
                listingId,
                checkIn: futureDateStr(10),
                checkOut: futureDateStr(12),
                guestCount: 2,
                guestName: "Unit Guest",
                guestEmail: "unit@example.com",
                guestPhone: "+919876543210",
            },
        },
        res
    );
    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(res.body.currency, "INR");
    assert.strictEqual(res.body.amountPaise, 480000);
    assert.strictEqual(storedBooking.status, "PENDING");
    assert.strictEqual(storedPayment.status, "CREATED");

    // Case 4: Invalid signature
    res = makeMockRes();
    await paymentController.verifyRazorpayPayment(
        {
            user: { id: userId },
            body: {
                bookingId,
                razorpay_order_id: "order_unit_101",
                razorpay_payment_id: "pay_unit_101",
                razorpay_signature: "0".repeat(64),
            },
        },
        res
    );
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(storedBooking.status, "PENDING");
    assert.strictEqual(storedPayment.status, "FAILED");

    // Reset payment status for Case 1: Successful verification
    storedPayment.status = "CREATED";
    const validSignature = crypto
        .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
        .update("order_unit_101|pay_unit_101")
        .digest("hex");

    res = makeMockRes();
    await paymentController.verifyRazorpayPayment(
        {
            user: { id: userId },
            body: {
                bookingId,
                razorpay_order_id: "order_unit_101",
                razorpay_payment_id: "pay_unit_101",
                razorpay_signature: validSignature,
            },
        },
        res
    );
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(res.body.duplicate, false);
    assert.strictEqual(storedBooking.status, "CONFIRMED");
    assert.strictEqual(storedPayment.status, "CAPTURED");

    // Case 5: Duplicate verification callback
    res = makeMockRes();
    await paymentController.verifyRazorpayPayment(
        {
            user: { id: userId },
            body: {
                bookingId,
                razorpay_order_id: "order_unit_101",
                razorpay_payment_id: "pay_unit_101",
                razorpay_signature: validSignature,
            },
        },
        res
    );
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.duplicate, true);

    // Case 2: Failed payment
    storedBooking.status = "PENDING";
    storedPayment.status = "CREATED";
    res = makeMockRes();
    await paymentController.markPaymentFailed(
        {
            user: { id: userId },
            body: {
                bookingId,
                razorpay_order_id: "order_unit_101",
                razorpay_payment_id: "pay_failed_101",
                reason: "Bank declined card",
            },
        },
        res
    );
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(storedBooking.status, "FAILED");
    assert.strictEqual(storedPayment.status, "FAILED");

    // Case 3: Cancelled checkout
    storedBooking.status = "PENDING";
    storedPayment.status = "CREATED";
    res = makeMockRes();
    await paymentController.markPaymentCancelled(
        { user: { id: userId }, body: { bookingId } },
        res
    );
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(storedBooking.status, "CANCELLED");
    assert.strictEqual(storedPayment.status, "CANCELLED");

    // Case 7b: Race overlap right at confirmation -> 409 refund required
    storedBooking.status = "PENDING";
    storedPayment.status = "CREATED";
    Booking.findOne = async () => ({ id: "concurrent_confirmed" });
    res = makeMockRes();
    await paymentController.verifyRazorpayPayment(
        {
            user: { id: userId },
            body: {
                bookingId,
                razorpay_order_id: "order_unit_101",
                razorpay_payment_id: "pay_unit_101",
                razorpay_signature: validSignature,
            },
        },
        res
    );
    assert.strictEqual(res.statusCode, 409);
    assert.strictEqual(storedBooking.status, "FAILED");
    assert.strictEqual(storedPayment.status, "FAILED");

    // Case 8: Payment succeeded at Razorpay, but Booking.update fails in DB
    Booking.findOne = async () => null;
    storedBooking.status = "PENDING";
    storedBooking.paymentStatus = "PENDING";
    storedPayment.status = "CREATED";
    storedBooking.update = async () => {
        throw new Error("Simulated DB failure while updating booking row");
    };
    res = makeMockRes();
    await paymentController.verifyRazorpayPayment(
        {
            user: { id: userId },
            body: {
                bookingId,
                razorpay_order_id: "order_unit_101",
                razorpay_payment_id: "pay_unit_101",
                razorpay_signature: validSignature,
            },
        },
        res
    );
    assert.strictEqual(res.statusCode, 500);
    assert.match(res.body.error, /booking confirmation failed/i);
    assert.strictEqual(storedBooking.status, "FAILED");
    assert.strictEqual(storedPayment.status, "FAILED");

    // Webhook idempotency + signature check
    const whPayload = {
        event: "payment.captured",
        payload: {
            payment: {
                entity: {
                    id: "pay_wh_1",
                    order_id: "order_unit_101",
                    amount: 480000,
                },
            },
        },
    };
    const rawBody = Buffer.from(JSON.stringify(whPayload), "utf8");
    const whSig = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest("hex");

    res = makeMockRes();
    await paymentController.handleRazorpayWebhook(
        {
            headers: { "x-razorpay-signature": "bad".padEnd(64, "0") },
            rawBody,
            body: whPayload,
        },
        res
    );
    assert.strictEqual(res.statusCode, 400);

    PaymentWebhookEvent.findOne = async () => ({ id: "existing_evt" });
    res = makeMockRes();
    await paymentController.handleRazorpayWebhook(
        {
            headers: {
                "x-razorpay-signature": whSig,
                "x-razorpay-event-id": "evt_dup_1",
            },
            rawBody,
            body: whPayload,
        },
        res
    );
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.duplicate, true);
});
