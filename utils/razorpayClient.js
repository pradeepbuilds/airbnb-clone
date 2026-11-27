const crypto = require("crypto");
const Razorpay = require("razorpay");

let testClientOverride = null;

function getRazorpayConfig() {
    const keyId = String(process.env.RAZORPAY_KEY_ID || "").trim();
    const keySecret = String(process.env.RAZORPAY_KEY_SECRET || "").trim();
    const webhookSecret = String(process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();

    if (!keyId || !keySecret) {
        return {
            configured: false,
            isTestMode: false,
            reason: "Razorpay credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured.",
            keyId: "",
            hasWebhookSecret: Boolean(webhookSecret),
        };
    }

    if (!keyId.startsWith("rzp_test_")) {
        return {
            configured: false,
            isTestMode: false,
            reason: "Live Razorpay keys are blocked. Only Razorpay TEST MODE (rzp_test_*) is permitted.",
            keyId: "",
            hasWebhookSecret: Boolean(webhookSecret),
        };
    }

    return {
        configured: true,
        isTestMode: true,
        reason: null,
        keyId,
        keySecret,
        webhookSecret,
        hasWebhookSecret: Boolean(webhookSecret),
    };
}

function getRazorpayClient() {
    if (testClientOverride) return testClientOverride;
    const cfg = getRazorpayConfig();
    if (!cfg.configured) return null;
    return new Razorpay({
        key_id: cfg.keyId,
        key_secret: cfg.keySecret,
    });
}

function setRazorpayClientForTest(client) {
    testClientOverride = client || null;
}

function timingSafeHexEquals(expectedHex, providedHex) {
    if (!expectedHex || !providedHex || typeof expectedHex !== "string" || typeof providedHex !== "string") {
        return false;
    }
    const a = Buffer.from(expectedHex.trim().toLowerCase(), "utf8");
    const b = Buffer.from(providedHex.trim().toLowerCase(), "utf8");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

function verifyCheckoutSignature({ orderId, paymentId, signature, keySecret }) {
    const secret = keySecret || getRazorpayConfig().keySecret;
    if (!secret || !orderId || !paymentId || !signature) return false;
    const expected = crypto
        .createHmac("sha256", secret)
        .update(`${orderId}|${paymentId}`)
        .digest("hex");
    return timingSafeHexEquals(expected, signature);
}

function verifyWebhookSignature({ rawBody, signature, webhookSecret }) {
    const secret = webhookSecret || String(process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();
    if (!secret || !rawBody || !signature) return false;
    const payloadBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
    const expected = crypto
        .createHmac("sha256", secret)
        .update(payloadBuf)
        .digest("hex");
    return timingSafeHexEquals(expected, signature);
}

module.exports = {
    getRazorpayConfig,
    getRazorpayClient,
    setRazorpayClientForTest,
    verifyCheckoutSignature,
    verifyWebhookSignature,
};
