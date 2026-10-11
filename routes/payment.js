const express = require("express");
const router = express.Router();
const wrapAsync = require("../utils/wrapAsync.js");
const { isLoggedIn } = require("../middleware.js");
const paymentController = require("../controllers/payments.js");

// View / print official tax invoice for booking
router.get("/invoices/:id", isLoggedIn, wrapAsync(paymentController.viewInvoice));

module.exports = router;
