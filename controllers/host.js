const { User, Listing, Booking, HostVerification, Notification, sequelize, Op } = require("../models/db.js");
const { hostVerificationSchema } = require("../schema.js");
const { validateUploadedFile, storageDriver } = require("../utils/objectStorage.js");
const { isSuperAdminUser } = require("../middleware.js");

module.exports.renderHostDashboard = async (req, res) => {
    const hostedListings = await Listing.findAll({
        where: { ownerId: req.user.id },
        order: [["createdAt", "DESC"]],
    });
    const listingIds = hostedListings.map((l) => l.id);

    let receivedBookings = [];
    let totalHostEarnings = 0;

    if (listingIds.length > 0) {
        receivedBookings = await Booking.findAll({
            where: { listingId: { [Op.in]: listingIds } },
            include: [
                { model: User, as: "guest", attributes: ["id", "username", "name", "email"] },
                { model: Listing, as: "listing", attributes: ["id", "title", "location", "country"] },
            ],
            order: [["createdAt", "DESC"]],
        });

        totalHostEarnings = receivedBookings
            .filter((b) => {
                const s = String(b.status || "").toUpperCase();
                return s === "CONFIRMED" || s === "COMPLETED";
            })
            .reduce((sum, b) => sum + (Number(b.totalPrice) || 0), 0);
    }

    res.render("host/dashboard.ejs", {
        user: req.user,
        hostedListings,
        receivedBookings,
        totalHostEarnings,
    });
};

module.exports.renderHostListings = async (req, res) => {
    const hostedListings = await Listing.findAll({
        where: { ownerId: req.user.id },
        order: [["createdAt", "DESC"]],
    });

    res.render("host/listings.ejs", {
        user: req.user,
        hostedListings,
    });
};

module.exports.renderHostBookings = async (req, res) => {
    const hostedListings = await Listing.findAll({
        where: { ownerId: req.user.id },
        attributes: ["id"],
    });
    const listingIds = hostedListings.map((l) => l.id);

    const receivedBookings =
        listingIds.length > 0
            ? await Booking.findAll({
                  where: { listingId: { [Op.in]: listingIds } },
                  include: [
                      { model: User, as: "guest", attributes: ["id", "username", "name", "email"] },
                      { model: Listing, as: "listing", attributes: ["id", "title", "location", "country"] },
                  ],
                  order: [["createdAt", "DESC"]],
              })
            : [];

    res.render("host/bookings.ejs", {
        user: req.user,
        receivedBookings,
    });
};

async function getLatestVerification(userId) {
    return HostVerification.findOne({
        where: { userId },
        order: [["createdAt", "DESC"]],
    });
}

module.exports.renderVerificationForm = async (req, res) => {
    if (req.user.hostStatus === "APPROVED") {
        return res.redirect("/dashboard");
    }
    const latest = await getLatestVerification(req.user.id);
    if (latest && req.user.hostStatus === "PENDING") {
        return res.redirect("/host/verification-pending");
    }
    res.render("host/verification-form.ejs", {
        user: req.user,
        verification: latest,
    });
};

module.exports.submitVerification = async (req, res) => {
    if (req.user.role !== "HOST") {
        req.flash("error", "Only Host accounts can submit host verification.");
        return res.redirect("/listings");
    }
    if (req.user.hostStatus === "APPROVED") {
        return res.redirect("/dashboard");
    }
    if (req.user.hostStatus === "SUSPENDED") {
        req.flash("error", "Suspended host accounts cannot resubmit verification without admin review.");
        return res.redirect("/host/verification-status");
    }

    const { error, value } = hostVerificationSchema.validate(req.body);
    if (error) {
        req.flash("error", error.details.map((d) => d.message).join(", "));
        return res.redirect("/host/verification");
    }

    const files = Array.isArray(req.files) ? req.files : [];
    const existingLatest = await getLatestVerification(req.user.id);

    if (files.length === 0 && (!existingLatest || !existingLatest.documents || existingLatest.documents.length === 0)) {
        req.flash("error", "Please upload at least one verification document (JPG, PNG, WebP, or PDF).");
        return res.redirect("/host/verification");
    }

    const storedDocs = [];
    try {
        for (const file of files) {
            const { detectedMime, ext } = validateUploadedFile(file, {
                allowPdf: true,
                maxBytes: 10 * 1024 * 1024,
            });
            const stored = await storageDriver.putObject({
                folder: "verifications",
                buffer: file.buffer,
                ext,
                isPublic: false,
            });
            storedDocs.push({
                key: stored.key,
                provider: stored.provider,
                originalName: String(file.originalname || "document").slice(0, 120),
                mimeType: detectedMime,
                size: file.size,
                uploadedAt: new Date().toISOString(),
            });
        }
    } catch (uploadErr) {
        for (const doc of storedDocs) {
            await storageDriver.deleteObject(doc.key);
        }
        req.flash("error", uploadErr.message);
        return res.redirect("/host/verification");
    }

    const cleanId = value.idNumber.replace(/\s+/g, "");
    const idNumberLast4 = cleanId.slice(-4);

    await sequelize.transaction(async (transaction) => {
        const documents = storedDocs.length > 0 ? storedDocs : existingLatest.documents;
        await HostVerification.create(
            {
                userId: req.user.id,
                legalName: value.legalName,
                businessName: value.businessName || "",
                phone: value.phone,
                address: value.address,
                idType: value.idType,
                idNumberLast4,
                documents,
                notes: value.notes || "",
                status: "PENDING",
                submittedAt: new Date(),
                resubmissionCount: existingLatest ? existingLatest.resubmissionCount + 1 : 0,
            },
            { transaction }
        );

        await User.update(
            {
                name: value.legalName,
                phone: value.phone,
                hostStatus: "PENDING",
            },
            { where: { id: req.user.id }, transaction }
        );

        const superAdminEmail = (process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase();
        if (superAdminEmail) {
            const adminUser = await User.findOne({
                where: sequelize.where(sequelize.fn("LOWER", sequelize.col("email")), superAdminEmail),
                transaction,
            });
            if (adminUser) {
                await Notification.create(
                    {
                        recipientId: adminUser.id,
                        senderId: req.user.id,
                        type: "system",
                        title: "New Host Verification Request",
                        message: `${value.legalName} (${req.user.email}) submitted host verification documents.`,
                        link: "/admin",
                    },
                    { transaction }
                );
            }
        }
    });

    req.flash("success", "Verification request submitted. An administrator will review your profile shortly.");
    res.redirect("/host/verification-pending");
};

module.exports.renderVerificationPending = async (req, res) => {
    if (req.user.role !== "HOST") {
        return res.redirect("/listings");
    }
    if (req.user.hostStatus === "APPROVED") {
        return res.redirect("/dashboard");
    }
    if (req.user.hostStatus === "REJECTED" || req.user.hostStatus === "SUSPENDED") {
        return res.redirect("/host/verification-status");
    }
    const latest = await getLatestVerification(req.user.id);
    if (!latest) {
        return res.redirect("/host/verification");
    }
    res.render("host/verification-pending.ejs", {
        user: req.user,
        verification: latest,
    });
};

module.exports.renderVerificationStatus = async (req, res) => {
    if (req.user.role !== "HOST") {
        return res.redirect("/listings");
    }
    const latest = await getLatestVerification(req.user.id);
    res.render("host/verification-status.ejs", {
        user: req.user,
        verification: latest,
    });
};

module.exports.streamVerificationDocument = async (req, res) => {
    const { verificationId, docIndex } = req.params;
    const verification = await HostVerification.findByPk(verificationId);
    if (!verification) {
        return res.status(404).send("Document not found.");
    }

    const isOwner = String(verification.userId) === String(req.user.id);
    if (!isOwner && !isSuperAdminUser(req.user)) {
        return res.status(403).send("Access denied.");
    }

    const idx = Number(docIndex);
    const docs = Array.isArray(verification.documents) ? verification.documents : [];
    if (!Number.isInteger(idx) || idx < 0 || idx >= docs.length) {
        return res.status(404).send("Document not found.");
    }

    const doc = docs[idx];
    const stream = await storageDriver.getObjectStream(doc.key);
    if (!stream) {
        return res.status(404).send("Stored document not found.");
    }

    res.setHeader("Content-Type", doc.mimeType || "application/octet-stream");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader(
        "Content-Disposition",
        `inline; filename="${String(doc.originalName || "verification-document").replace(/[^a-zA-Z0-9._-]/g, "_")}"`
    );
    stream.pipe(res);
};
