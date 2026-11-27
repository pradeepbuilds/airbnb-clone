const express = require("express");
const router = express.Router();
const wrapAsync = require("../utils/wrapAsync.js");
const { isLoggedIn } = require("../middleware.js");
const paymentController = require("../controllers/payments.js");

// Razorpay Test Mode Order, Verification & Lifecycle Endpoints
router.post("/razorpay/create-order", isLoggedIn, wrapAsync(paymentController.createRazorpayOrder));
router.post("/razorpay/verify", isLoggedIn, wrapAsync(paymentController.verifyRazorpayPayment));
router.post("/razorpay/fail", isLoggedIn, wrapAsync(paymentController.markPaymentFailed));
router.post("/razorpay/cancel", isLoggedIn, wrapAsync(paymentController.markPaymentCancelled));

// Razorpay Webhook (authenticated strictly via HMAC-SHA256 x-razorpay-signature)
router.post("/razorpay/webhook", wrapAsync(paymentController.handleRazorpayWebhook));

// View / print official tax invoice for booking
router.get("/invoices/:id", isLoggedIn, wrapAsync(paymentController.viewInvoice));

module.exports = router;
