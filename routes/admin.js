const express = require("express");
const router = express.Router();
const wrapAsync = require("../utils/wrapAsync.js");
const { isAdmin } = require("../middleware.js");
const adminController = require("../controllers/admin.js");

// Admin Dashboard
router.get("/", isAdmin, wrapAsync(adminController.dashboard));

// User Role Update
router.post("/users/:userId/role", isAdmin, wrapAsync(adminController.updateUserRole));

// Delete User
router.post("/users/:userId/delete", isAdmin, wrapAsync(adminController.deleteUser));

// Delete Listing
router.post("/listings/:listingId/delete", isAdmin, wrapAsync(adminController.deleteListing));

module.exports = router;
