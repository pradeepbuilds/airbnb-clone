const express = require("express");
const router = express.Router();
const wrapAsync = require("../utils/wrapAsync.js");
const { isLoggedIn, validateBooking } = require("../middleware.js");
const bookingController = require("../controllers/bookings.js");

// Checkout page for a listing
router.get("/listings/:id/checkout", isLoggedIn, wrapAsync(bookingController.renderCheckout));

// My bookings list
router.get("/", isLoggedIn, wrapAsync(bookingController.myBookings));

// Process booking submission
router.post("/", isLoggedIn, validateBooking, wrapAsync(bookingController.createBooking));

// Booking confirmation page
router.get("/:id/confirmation", isLoggedIn, wrapAsync(bookingController.showConfirmation));

// Cancel booking
router.post("/:id/cancel", isLoggedIn, wrapAsync(bookingController.cancelBooking));

module.exports = router;
