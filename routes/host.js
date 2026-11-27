const express = require("express");
const multer = require("multer");
const router = express.Router();
const wrapAsync = require("../utils/wrapAsync.js");
const { isLoggedIn, isHost, isHostAccount } = require("../middleware.js");
const hostController = require("../controllers/host.js");

// Dedicated Approved Host Portal Routes
router.get("/dashboard", isLoggedIn, isHost, wrapAsync(hostController.renderHostDashboard));
router.get("/listings", isLoggedIn, isHost, wrapAsync(hostController.renderHostListings));
router.get("/bookings", isLoggedIn, isHost, wrapAsync(hostController.renderHostBookings));

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 10 * 1024 * 1024, // 10 MB per document
        files: 4,
    },
});

router.get("/verification", isLoggedIn, isHostAccount, wrapAsync(hostController.renderVerificationForm));

router.post(
    "/verification",
    isLoggedIn,
    isHostAccount,
    (req, res, next) => {
        upload.array("documents", 4)(req, res, (err) => {
            if (err) {
                req.flash("error", err.message || "Document upload failed.");
                return res.redirect("/host/verification");
            }
            next();
        });
    },
    wrapAsync(hostController.submitVerification)
);

router.get("/verification-pending", isLoggedIn, isHostAccount, wrapAsync(hostController.renderVerificationPending));
router.get("/verification-status", isLoggedIn, isHostAccount, wrapAsync(hostController.renderVerificationStatus));

// Private authenticated document endpoint (NEVER publicly accessible)
router.get(
    "/verification/documents/:verificationId/:docIndex",
    isLoggedIn,
    wrapAsync(hostController.streamVerificationDocument)
);

module.exports = router;
