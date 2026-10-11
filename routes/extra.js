const express = require("express");
const router = express.Router();
const wrapAsync = require("../utils/wrapAsync.js");
const { isLoggedIn } = require("../middleware.js");
const extraController = require("../controllers/extra.js");

// Wishlist
router.get("/wishlist", isLoggedIn, wrapAsync(extraController.renderWishlist));
router.post("/wishlist/:id", isLoggedIn, wrapAsync(extraController.toggleWishlist));

// Messages / Chat
router.get("/messages", isLoggedIn, wrapAsync(extraController.renderMessages));
router.get("/messages/:listingId", isLoggedIn, wrapAsync(extraController.renderMessages));
router.post("/messages", isLoggedIn, wrapAsync(extraController.sendMessage));

// Notifications
router.get("/notifications", isLoggedIn, wrapAsync(extraController.renderNotifications));

module.exports = router;
