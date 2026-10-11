const express = require("express");
const router = express.Router();
const wrapAsync = require("../utils/wrapAsync.js");
const { isLoggedIn, isOwner, isHost, validateListing } = require("../middleware.js");
const listingController = require("../controllers/listings.js");

// Index route (List all + search + filter) and Create route
router.route("/")
    .get(wrapAsync(listingController.index))
    .post(
        isLoggedIn,
        isHost,
        validateListing,
        wrapAsync(listingController.createListing)
    );

// Render new listing form
router.get("/new", isLoggedIn, isHost, listingController.renderNewForm);

// Show, Update, Delete route
router.route("/:id")
    .get(wrapAsync(listingController.showListing))
    .put(
        isLoggedIn,
        isOwner,
        validateListing,
        wrapAsync(listingController.updateListing)
    )
    .delete(
        isLoggedIn,
        isOwner,
        wrapAsync(listingController.destroyListing)
    );

// Edit form
router.get("/:id/edit", isLoggedIn, isOwner, wrapAsync(listingController.renderEditForm));

module.exports = router;