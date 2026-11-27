const {
    User,
    Listing,
    Booking,
    Payment,
    HostVerification,
    AdminAuditLog,
    Notification,
    sequelize,
    Op,
} = require("../models/db.js");
const { getConfiguredSuperAdminEmail } = require("../middleware.js");

module.exports.dashboard = async (req, res) => {
    const locationFilter = String(req.query.location || "").trim();

    const totalUsers = await User.count();
    const totalHosts = await User.count({ where: { role: "HOST" } });
    const pendingVerificationsCount = await HostVerification.count({ where: { status: "PENDING" } });
    const totalListings = await Listing.count();
    const totalBookings = await Booking.count();

    const totalRevenue =
        (await Payment.sum("amount", { where: { status: ["succeeded", "CAPTURED"] } })) || 0;

    const recentBookings = await Booking.findAll({
        include: [
            { model: User, as: "guest" },
            { model: Listing, as: "listing" },
        ],
        order: [["createdAt", "DESC"]],
        limit: 8,
    });

    const users = await User.findAll({
        attributes: { exclude: ["password", "passwordResetTokenHash", "passwordResetExpiresAt"] },
        order: [["createdAt", "DESC"]],
        limit: 20,
    });

    const listingWhere = {};
    if (locationFilter) {
        const pattern = `%${locationFilter}%`;
        listingWhere[Op.or] = [
            { location: { [Op.iLike]: pattern } },
            { city: { [Op.iLike]: pattern } },
            { state: { [Op.iLike]: pattern } },
            { country: { [Op.iLike]: pattern } },
            { address: { [Op.iLike]: pattern } },
        ];
    }

    const listings = await Listing.findAll({
        where: listingWhere,
        include: [{ model: User, as: "owner" }],
        order: [["createdAt", "DESC"]],
        limit: 40,
    });

    const hostVerifications = await HostVerification.findAll({
        include: [{ model: User, as: "user", attributes: ["id", "username", "email", "hostStatus", "accountStatus"] }],
        order: [["submittedAt", "DESC"]],
        limit: 25,
    });

    res.render("admin/dashboard.ejs", {
        stats: {
            totalUsers,
            totalHosts,
            pendingVerificationsCount,
            totalListings,
            totalBookings,
            totalRevenue,
        },
        recentBookings,
        users,
        listings,
        hostVerifications,
        locationFilter,
    });
};

module.exports.approveHost = async (req, res) => {
    const { userId } = req.params;
    const targetUser = await User.findByPk(userId);
    if (!targetUser || targetUser.role !== "HOST") {
        req.flash("error", "Host account not found.");
        return res.redirect("/admin");
    }

    await sequelize.transaction(async (transaction) => {
        await targetUser.update(
            { hostStatus: "APPROVED", isVerified: true },
            { transaction }
        );

        const latestVerification = await HostVerification.findOne({
            where: { userId },
            order: [["createdAt", "DESC"]],
            transaction,
        });

        if (latestVerification) {
            await latestVerification.update(
                {
                    status: "APPROVED",
                    rejectionReason: null,
                    reviewedBy: req.user.id,
                    reviewedAt: new Date(),
                },
                { transaction }
            );
        }

        await AdminAuditLog.create(
            {
                adminId: req.user.id,
                action: "HOST_APPROVED",
                targetType: "User",
                targetId: String(userId),
                reason: "Host verification approved",
                metadata: { email: targetUser.email },
            },
            { transaction }
        );

        await Notification.create(
            {
                recipientId: userId,
                senderId: req.user.id,
                type: "system",
                title: "Host Verification Approved!",
                message: "Your host verification has been approved. You can now create and manage property listings.",
                link: "/dashboard",
            },
            { transaction }
        );
    });

    req.flash("success", `Host ${targetUser.email} approved.`);
    res.redirect("/admin");
};

module.exports.rejectHost = async (req, res) => {
    const { userId } = req.params;
    const reason = String(req.body.reason || "").trim();
    if (!reason || reason.length < 5) {
        req.flash("error", "Please provide a clear rejection reason (minimum 5 characters).");
        return res.redirect("/admin");
    }

    const targetUser = await User.findByPk(userId);
    if (!targetUser || targetUser.role !== "HOST") {
        req.flash("error", "Host account not found.");
        return res.redirect("/admin");
    }

    await sequelize.transaction(async (transaction) => {
        await targetUser.update(
            { hostStatus: "REJECTED", isVerified: false },
            { transaction }
        );

        const latestVerification = await HostVerification.findOne({
            where: { userId },
            order: [["createdAt", "DESC"]],
            transaction,
        });

        if (latestVerification) {
            await latestVerification.update(
                {
                    status: "REJECTED",
                    rejectionReason: reason,
                    reviewedBy: req.user.id,
                    reviewedAt: new Date(),
                },
                { transaction }
            );
        }

        await AdminAuditLog.create(
            {
                adminId: req.user.id,
                action: "HOST_REJECTED",
                targetType: "User",
                targetId: String(userId),
                reason,
                metadata: { email: targetUser.email },
            },
            { transaction }
        );

        await Notification.create(
            {
                recipientId: userId,
                senderId: req.user.id,
                type: "system",
                title: "Host Verification Rejected",
                message: `Your host verification requires updates: ${reason}`,
                link: "/host/verification-status",
            },
            { transaction }
        );
    });

    req.flash("success", `Host ${targetUser.email} rejected.`);
    res.redirect("/admin");
};

module.exports.suspendHost = async (req, res) => {
    const { userId } = req.params;
    const reason = String(req.body.reason || "Account suspended by administrator").trim();

    const targetUser = await User.findByPk(userId);
    if (!targetUser || targetUser.role !== "HOST") {
        req.flash("error", "Host account not found.");
        return res.redirect("/admin");
    }

    await sequelize.transaction(async (transaction) => {
        await targetUser.update(
            { hostStatus: "SUSPENDED", isVerified: false },
            { transaction }
        );

        const latestVerification = await HostVerification.findOne({
            where: { userId },
            order: [["createdAt", "DESC"]],
            transaction,
        });

        if (latestVerification) {
            await latestVerification.update(
                {
                    status: "SUSPENDED",
                    rejectionReason: reason,
                    reviewedBy: req.user.id,
                    reviewedAt: new Date(),
                },
                { transaction }
            );
        }

        await AdminAuditLog.create(
            {
                adminId: req.user.id,
                action: "HOST_SUSPENDED",
                targetType: "User",
                targetId: String(userId),
                reason,
                metadata: { email: targetUser.email },
            },
            { transaction }
        );
    });

    req.flash("success", `Host ${targetUser.email} suspended.`);
    res.redirect("/admin");
};

module.exports.updateUserRole = async (req, res) => {
    const { userId } = req.params;
    const requestedRole = String(req.body.role || "").trim().toUpperCase();
    const superAdminEmail = getConfiguredSuperAdminEmail();

    const targetUser = await User.findByPk(userId);
    if (!targetUser) {
        req.flash("error", "User not found.");
        return res.redirect("/admin");
    }

    if (String(targetUser.email || "").toLowerCase() === superAdminEmail) {
        req.flash("error", "The designated Super Admin account role cannot be altered.");
        return res.redirect("/admin");
    }

    if (!["GUEST", "HOST"].includes(requestedRole)) {
        req.flash("error", "Only GUEST or HOST roles may be assigned via governance.");
        return res.redirect("/admin");
    }

    await sequelize.transaction(async (transaction) => {
        const nextHostStatus =
            requestedRole === "HOST"
                ? targetUser.hostStatus === "APPROVED"
                    ? "APPROVED"
                    : "PENDING"
                : "NONE";

        await targetUser.update(
            { role: requestedRole, hostStatus: nextHostStatus },
            { transaction }
        );

        await AdminAuditLog.create(
            {
                adminId: req.user.id,
                action: "USER_ROLE_UPDATED",
                targetType: "User",
                targetId: String(userId),
                reason: `Updated role to ${requestedRole}`,
                metadata: { email: targetUser.email, role: requestedRole },
            },
            { transaction }
        );
    });

    req.flash("success", `User role updated to ${requestedRole}`);
    res.redirect("/admin");
};

module.exports.deleteUser = async (req, res) => {
    const { userId } = req.params;
    if (String(userId) === String(req.user.id)) {
        req.flash("error", "You cannot delete your own Super Admin account!");
        return res.redirect("/admin");
    }
    const targetUser = await User.findByPk(userId);
    if (!targetUser) {
        req.flash("error", "User not found.");
        return res.redirect("/admin");
    }
    if (targetUser.role === "SUPER_ADMIN") {
        req.flash("error", "Super Admin accounts cannot be deleted.");
        return res.redirect("/admin");
    }
    await targetUser.destroy();
    req.flash("success", "User account removed.");
    res.redirect("/admin");
};

module.exports.deleteListing = async (req, res) => {
    const { listingId } = req.params;
    await Listing.destroy({ where: { id: listingId } });
    req.flash("success", "Listing removed by administrator.");
    res.redirect("/admin");
};
