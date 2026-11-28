if (process.env.NODE_ENV !== "production") {
    require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
}
process.env.NODE_ENV = "test";

const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");

const { app } = require("../index.js");
const {
    sequelize,
    User,
    Listing,
    Booking,
    Payment,
    PaymentWebhookEvent,
    Notification,
} = require("../models/db.js");
const razorpayClient = require("../utils/razorpayClient.js");

function createClient(baseUrl) {
    const cookies = new Map();
    function getCookieHeader() {
        return Array.from(cookies.entries())
            .map(([k, v]) => `${k}=${v}`)
            .join("; ");
    }
    function storeCookies(setCookieHeaders) {
        if (!setCookieHeaders) return;
        const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
        for (const raw of list) {
            const pair = raw.split(";")[0];
            const eq = pair.indexOf("=");
            if (eq > 0) {
                const name = pair.slice(0, eq).trim();
                const val = pair.slice(eq + 1).trim();
                if (val) cookies.set(name, val);
                else cookies.delete(name);
            }
        }
    }
    async function request(reqPath, { method = "GET", headers = {}, body = null } = {}) {
        const url = new URL(reqPath, baseUrl);
        return new Promise((resolve, reject) => {
            const reqHeaders = { ...headers };
            const cookieStr = getCookieHeader();
            if (cookieStr) reqHeaders.Cookie = cookieStr;
            const req = http.request(url, { method, headers: reqHeaders }, (res) => {
                storeCookies(res.headers["set-cookie"]);
                const chunks = [];
                res.on("data", (d) => chunks.push(d));
                res.on("end", () => {
                    const text = Buffer.concat(chunks).toString("utf8");
                    let json = null;
                    try {
                        json = JSON.parse(text);
                    } catch (_e) {
                        json = null;
                    }
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        text,
                        json,
                    });
                });
            });
            req.on("error", reject);
            if (body) req.write(body);
            req.end();
        });
    }
    return { request };
}

async function login(client, email, password) {
    const form = new URLSearchParams({ email, password }).toString();
    const res = await client.request("/login", {
        method: "POST",
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "Content-Length": String(Buffer.byteLength(form)),
        },
        body: form,
    });
    assert.strictEqual(res.status, 302);
    return res;
}

function futureDateStr(days) {
    const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    return d.toISOString().split("T")[0];
}

test("Phase 5 Integration: Map Removal + Live Neon & Razorpay Test Mode Checkout Lifecycle", async (t) => {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const stamp = `${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const hostEmail = `p5host_${stamp}@example.com`;
    const guestEmail = `p5guest_${stamp}@example.com`;
    const testPassword = "TestPassword#555";
    const createdBookingIds = [];
    const createdWebhookIds = [];
    let hostUser = null;
    let guestUser = null;
    let testListing = null;

    const origWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

    t.after(async () => {
        razorpayClient.setRazorpayClientForTest(null);
        process.env.RAZORPAY_WEBHOOK_SECRET = origWebhookSecret || "";
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
        try {
            if (createdWebhookIds.length > 0) {
                await PaymentWebhookEvent.destroy({ where: { eventId: createdWebhookIds } });
            }
            if (testListing) {
                await Notification.destroy({ where: { recipientId: hostUser.id } });
                await Payment.destroy({ where: { bookingId: createdBookingIds } });
                await Booking.destroy({ where: { listingId: testListing.id } });
                await Listing.destroy({ where: { id: testListing.id } });
            }
            const userIds = [hostUser?.id, guestUser?.id].filter(Boolean);
            if (userIds.length > 0) {
                await User.destroy({ where: { id: userIds } });
            }
        } catch (cleanupErr) {
            console.error("Cleanup warning:", cleanupErr.message);
        }
        await sequelize.close();
    });

    const hash = await bcrypt.hash(testPassword, 10);
    hostUser = await User.create({
        username: `p5host_${stamp}`,
        email: hostEmail,
        password: hash,
        role: "HOST",
        hostStatus: "APPROVED",
        accountStatus: "ACTIVE",
        isVerified: true,
    });
    guestUser = await User.create({
        username: `p5guest_${stamp}`,
        email: guestEmail,
        password: hash,
        role: "GUEST",
        hostStatus: "NONE",
        accountStatus: "ACTIVE",
    });

    testListing = await Listing.create({
        title: `Phase5 Sea View Villa ${stamp}`,
        description: "Test property for Razorpay Phase 5 verification.",
        image: { filename: "p5", url: "https://images.unsplash.com/photo-1501785888041-af3ef285b470?w=800" },
        price: 2500,
        location: "Goa",
        country: "India",
        category: "Beaches",
        maxGuests: 4,
        cleaningFee: 500,
        serviceFee: 300,
        ownerId: hostUser.id,
        status: "APPROVED",
    });

    const guestClient = createClient(baseUrl);
    await login(guestClient, guestEmail, testPassword);

    // 1. Verify Map Removal
    const listingsRes = await guestClient.request("/listings");
    assert.strictEqual(listingsRes.status, 200);
    assert.doesNotMatch(listingsRes.text, /leaflet/i);
    assert.doesNotMatch(listingsRes.text, /listingsMapContainer/);
    assert.doesNotMatch(listingsRes.text, /map-utils\.js/);

    const showRes = await guestClient.request(`/listings/${testListing.id}`);
    assert.strictEqual(showRes.status, 200);
    assert.doesNotMatch(showRes.text, /singleListingMap/);

    const geocodeRes = await guestClient.request("/api/geocode/search?q=Goa");
    assert.strictEqual(geocodeRes.status, 404);

    // 1b. Verify public trust pages, robots.txt, and clean WanderLust branding
    assert.match(listingsRes.text, /href="\/privacy"/);
    assert.match(listingsRes.text, /href="\/terms"/);
    assert.doesNotMatch(listingsRes.text, /Anywhere\s*•\s*Any week/i);
    assert.doesNotMatch(listingsRes.text, /WanderCover/i);
    assert.doesNotMatch(listingsRes.text, /airbnbproject/i);

    assert.doesNotMatch(showRes.text, /WanderCover/i);
    assert.doesNotMatch(showRes.text, /airbnbproject/i);

    const privacyRes = await guestClient.request("/privacy");
    assert.strictEqual(privacyRes.status, 200);
    assert.match(privacyRes.text, /Privacy Policy/i);
    assert.match(privacyRes.text, /WanderLust/);

    const termsRes = await guestClient.request("/terms");
    assert.strictEqual(termsRes.status, 200);
    assert.match(termsRes.text, /Terms of Service/i);
    assert.match(termsRes.text, /WanderLust/);

    const robotsRes = await guestClient.request("/robots.txt");
    assert.strictEqual(robotsRes.status, 200);
    assert.match(robotsRes.text, /Disallow:\s*\/admin/);

    // 2. Reject Direct Unpaid POST /bookings Bypass
    const bypassBody = new URLSearchParams({
        "booking[listingId]": testListing.id,
        "booking[checkIn]": futureDateStr(20),
        "booking[checkOut]": futureDateStr(22),
        "booking[guestCount]": "2",
    }).toString();
    const bypassRes = await guestClient.request("/bookings", {
        method: "POST",
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
            "Content-Length": String(Buffer.byteLength(bypassBody)),
        },
        body: bypassBody,
    });
    assert.strictEqual(bypassRes.status, 400);
    assert.match(bypassRes.text, /Razorpay/i);
    assert.strictEqual(await Booking.count({ where: { listingId: testListing.id } }), 0);

    // 3. Checkout Page validation & UI checks (no fake 4242 card form)
    const checkInA = futureDateStr(30);
    const checkOutA = futureDateStr(32); // 2 nights => 2500*2 + 500 + 300 = 5800 INR (580000 paise)
    const checkoutPageRes = await guestClient.request(
        `/bookings/listings/${testListing.id}/checkout?checkIn=${checkInA}&checkOut=${checkOutA}&guests=2`
    );
    assert.strictEqual(checkoutPageRes.status, 200);
    assert.strictEqual(checkoutPageRes.headers["cross-origin-opener-policy"], "same-origin-allow-popups");
    assert.doesNotMatch(checkoutPageRes.text, /4242 4242/);
    assert.match(checkoutPageRes.text, /checkout\.razorpay\.com\/v1\/checkout\.js/);
    assert.match(checkoutPageRes.text, /Razorpay Test Mode/);

    // 4. Real Razorpay Test Mode Order Creation (rzp_test_*)
    const cfg = razorpayClient.getRazorpayConfig();
    assert.strictEqual(cfg.configured, true, cfg.reason || "Razorpay test keys must exist");
    assert.ok(cfg.keyId.startsWith("rzp_test_"));

    const createOrderPayload = JSON.stringify({
        listingId: testListing.id,
        checkIn: checkInA,
        checkOut: checkOutA,
        guestCount: 2,
        guestName: "Integration Guest",
        guestEmail,
        guestPhone: "+919876543210",
        specialRequests: "Late evening arrival",
    });
    const orderRes = await guestClient.request("/payments/razorpay/create-order", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "Content-Length": String(Buffer.byteLength(createOrderPayload)),
        },
        body: createOrderPayload,
    });
    assert.strictEqual(orderRes.status, 201, orderRes.text);
    assert.ok(orderRes.json.orderId.startsWith("order_"));
    assert.strictEqual(orderRes.json.currency, "INR");
    assert.strictEqual(orderRes.json.amountPaise, 580000);
    createdBookingIds.push(orderRes.json.bookingId);

    const dbBookingPending = await Booking.findByPk(orderRes.json.bookingId);
    const dbPaymentCreated = await Payment.findOne({ where: { bookingId: orderRes.json.bookingId } });
    assert.strictEqual(dbBookingPending.status, "PENDING");
    assert.strictEqual(dbPaymentCreated.status, "CREATED");
    assert.strictEqual(dbPaymentCreated.razorpayOrderId, orderRes.json.orderId);

    // 5. Invalid Signature Verification Rejected (400)
    const badVerifyBody = JSON.stringify({
        bookingId: orderRes.json.bookingId,
        razorpay_order_id: orderRes.json.orderId,
        razorpay_payment_id: `pay_bad_${stamp}`,
        razorpay_signature: "f".repeat(64),
    });
    const badVerifyRes = await guestClient.request("/payments/razorpay/verify", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(badVerifyBody)),
        },
        body: badVerifyBody,
    });
    assert.strictEqual(badVerifyRes.status, 400);

    // Reset payment back to CREATED and verify Case 1 + Case 5 (success + duplicate callback)
    await dbPaymentCreated.update({ status: "CREATED", failureReason: null });
    const simPayId = `pay_int_${stamp}`;
    const validSig = crypto
        .createHmac("sha256", cfg.keySecret)
        .update(`${orderRes.json.orderId}|${simPayId}`)
        .digest("hex");

    // Stub only payments.fetch so Razorpay amount/currency cross-check works deterministically offline from browser UI
    const realRzp = razorpayClient.getRazorpayClient();
    razorpayClient.setRazorpayClientForTest({
        orders: realRzp.orders,
        payments: {
            fetch: async () => ({
                id: simPayId,
                order_id: orderRes.json.orderId,
                currency: "INR",
                status: "captured",
                amount: 580000,
            }),
        },
    });

    const goodVerifyBody = JSON.stringify({
        bookingId: orderRes.json.bookingId,
        razorpay_order_id: orderRes.json.orderId,
        razorpay_payment_id: simPayId,
        razorpay_signature: validSig,
    });
    const goodVerifyRes = await guestClient.request("/payments/razorpay/verify", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(goodVerifyBody)),
        },
        body: goodVerifyBody,
    });
    assert.strictEqual(goodVerifyRes.status, 200, goodVerifyRes.text);
    assert.strictEqual(goodVerifyRes.json.success, true);
    assert.strictEqual(goodVerifyRes.json.duplicate, false);

    // Duplicate callback check
    const dupVerifyRes = await guestClient.request("/payments/razorpay/verify", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(goodVerifyBody)),
        },
        body: goodVerifyBody,
    });
    assert.strictEqual(dupVerifyRes.status, 200);
    assert.strictEqual(dupVerifyRes.json.duplicate, true);

    // Invoice page renders PAID & Razorpay (no Stripe text)
    const invoiceRes = await guestClient.request(`/payments/invoices/${orderRes.json.bookingId}`);
    assert.strictEqual(invoiceRes.status, 200);
    assert.match(invoiceRes.text, /Razorpay/);
    assert.doesNotMatch(invoiceRes.text, /Stripe Checkout/);
    assert.match(invoiceRes.text, /PAID/);

    // 6. Availability Overlap Blocked & Back-to-Back Turnover Allowed
    const overlapPayload = JSON.stringify({
        listingId: testListing.id,
        checkIn: futureDateStr(31),
        checkOut: futureDateStr(33),
        guestCount: 2,
        guestName: "Overlap Guest",
        guestEmail,
        guestPhone: "+919876543210",
    });
    const overlapRes = await guestClient.request("/payments/razorpay/create-order", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(overlapPayload)),
        },
        body: overlapPayload,
    });
    assert.strictEqual(overlapRes.status, 409);

    // Back-to-back check-in on previous checkOut day (day 32 -> day 34) MUST succeed
    const b2bPayload = JSON.stringify({
        listingId: testListing.id,
        checkIn: checkOutA,
        checkOut: futureDateStr(34),
        guestCount: 2,
        guestName: "Back To Back Guest",
        guestEmail,
        guestPhone: "+919876543210",
    });
    const b2bRes = await guestClient.request("/payments/razorpay/create-order", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(b2bPayload)),
        },
        body: b2bPayload,
    });
    assert.strictEqual(b2bRes.status, 201, b2bRes.text);
    createdBookingIds.push(b2bRes.json.bookingId);

    // 7. Cancelled & Failed Checkout Flows + Webhook Confirmation & Idempotency
    const cancelPayload = JSON.stringify({ bookingId: b2bRes.json.bookingId });
    const cancelRes = await guestClient.request("/payments/razorpay/cancel", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(cancelPayload)),
        },
        body: cancelPayload,
    });
    assert.strictEqual(cancelRes.status, 200);
    assert.strictEqual((await Booking.findByPk(b2bRes.json.bookingId)).status, "CANCELLED");

    const failPayload = JSON.stringify({
        bookingId: b2bRes.json.bookingId,
        razorpay_order_id: b2bRes.json.orderId,
        razorpay_payment_id: `pay_fail_${stamp}`,
        reason: "Insufficient funds",
    });
    const failRes = await guestClient.request("/payments/razorpay/fail", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(failPayload)),
        },
        body: failPayload,
    });
    assert.strictEqual(failRes.status, 200);
    assert.strictEqual((await Booking.findByPk(b2bRes.json.bookingId)).status, "FAILED");

    // 8. Webhook Verification & Idempotent Replay
    process.env.RAZORPAY_WEBHOOK_SECRET = `wh_int_${stamp}`;
    const b2bOrderPayload = JSON.stringify({
        listingId: testListing.id,
        checkIn: futureDateStr(40),
        checkOut: futureDateStr(42),
        guestCount: 2,
        guestName: "Webhook Guest",
        guestEmail,
        guestPhone: "+919876543210",
    });
    const whOrderRes = await guestClient.request("/payments/razorpay/create-order", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(b2bOrderPayload)),
        },
        body: b2bOrderPayload,
    });
    assert.strictEqual(whOrderRes.status, 201);
    createdBookingIds.push(whOrderRes.json.bookingId);

    const whEventId = `evt_int_${stamp}`;
    createdWebhookIds.push(whEventId);
    const whBody = JSON.stringify({
        event: "payment.captured",
        payload: {
            payment: {
                entity: {
                    id: `pay_wh_${stamp}`,
                    order_id: whOrderRes.json.orderId,
                    amount: 580000,
                },
            },
        },
    });
    const whSig = crypto
        .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET)
        .update(whBody)
        .digest("hex");

    const badWhRes = await createClient(baseUrl).request("/payments/razorpay/webhook", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "x-razorpay-signature": "0".repeat(64),
            "x-razorpay-event-id": whEventId,
            "Content-Length": String(Buffer.byteLength(whBody)),
        },
        body: whBody,
    });
    assert.strictEqual(badWhRes.status, 400);

    const goodWhRes = await createClient(baseUrl).request("/payments/razorpay/webhook", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "x-razorpay-signature": whSig,
            "x-razorpay-event-id": whEventId,
            "Content-Length": String(Buffer.byteLength(whBody)),
        },
        body: whBody,
    });
    assert.strictEqual(goodWhRes.status, 200);
    assert.strictEqual(goodWhRes.json.confirmed, true);
    assert.strictEqual((await Booking.findByPk(whOrderRes.json.bookingId)).status, "CONFIRMED");

    // Replay webhook -> duplicate: true
    const replayWhRes = await createClient(baseUrl).request("/payments/razorpay/webhook", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "x-razorpay-signature": whSig,
            "x-razorpay-event-id": whEventId,
            "Content-Length": String(Buffer.byteLength(whBody)),
        },
        body: whBody,
    });
    assert.strictEqual(replayWhRes.status, 200);
    assert.strictEqual(replayWhRes.json.duplicate, true);

    // 9. PostgreSQL Trigger Blocks Direct Overlapping CONFIRMED Booking Insert
    await assert.rejects(
        async () =>
            Booking.create({
                listingId: testListing.id,
                guestId: guestUser.id,
                checkIn: new Date(`${futureDateStr(31)}T00:00:00.000Z`),
                checkOut: new Date(`${futureDateStr(33)}T00:00:00.000Z`),
                totalNights: 2,
                guestCount: 2,
                basePrice: 5000,
                cleaningFee: 500,
                serviceFee: 300,
                totalPrice: 5800,
                currency: "INR",
                status: "CONFIRMED",
                paymentStatus: "PAID",
            }),
        (err) => /overlap/i.test(err.message) || err?.parent?.code === "P0001"
    );
});
