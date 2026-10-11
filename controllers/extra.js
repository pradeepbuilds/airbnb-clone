const { Op } = require("sequelize");
const User = require("../models/user.js");
const Listing = require("../models/listings.js");
const Message = require("../models/message.js");
const Notification = require("../models/notification.js");
const { Wishlist } = require("../models/db.js");

// Wishlist
module.exports.toggleWishlist = async (req, res) => {
    const { id } = req.params;
    const existing = await Wishlist.findOne({
        where: {
            userId: req.user.id,
            listingId: id,
        },
    });

    let saved = false;
    if (existing) {
        await existing.destroy();
        saved = false;
        req.flash("success", "Removed from your Wishlist.");
    } else {
        await Wishlist.create({
            userId: req.user.id,
            listingId: id,
        });
        saved = true;
        req.flash("success", "Added to your Wishlist!");
    }

    if (req.xhr || req.headers.accept?.indexOf("json") > -1) {
        return res.json({ success: true, saved });
    }
    res.redirect(req.get("referer") || "/listings");
};

module.exports.renderWishlist = async (req, res) => {
    const items = await Wishlist.findAll({
        where: { userId: req.user.id },
        include: [{ model: Listing, as: "listing" }],
    });
    const wishlist = items.map((w) => w.listing).filter(Boolean);
    res.render("extra/wishlist.ejs", { wishlist });
};

// Messages / Chat
module.exports.renderMessages = async (req, res) => {
    const { listingId } = req.params;
    let listing = null;
    let otherUser = null;

    if (listingId) {
        listing = await Listing.findByPk(listingId, {
            include: [{ model: User, as: "owner" }],
        });
        if (listing && listing.owner) {
            otherUser = listing.owner.id === req.user.id ? null : listing.owner;
        }
    }

    // Find all messages involving current user
    const messages = await Message.findAll({
        where: {
            [Op.or]: [{ senderId: req.user.id }, { receiverId: req.user.id }],
        },
        include: [
            { model: User, as: "sender" },
            { model: User, as: "receiver" },
            { model: Listing, as: "listing" },
        ],
        order: [["createdAt", "ASC"]],
    });

    res.render("extra/messages.ejs", {
        messages,
        listing,
        otherUser,
    });
};

module.exports.sendMessage = async (req, res) => {
    const { listingId, receiverId, text } = req.body;
    if (!text || text.trim() === "") {
        req.flash("error", "Message cannot be empty!");
        return res.redirect(req.get("referer") || "/messages");
    }

    await Message.create({
        listingId,
        senderId: req.user.id,
        receiverId,
        text: text.trim(),
    });

    // Notify receiver
    await Notification.create({
        recipientId: receiverId,
        senderId: req.user.id,
        type: "message",
        title: "New Message",
        message: `${req.user.username}: ${text.substring(0, 60)}...`,
        link: `/messages/${listingId}`,
    });

    req.flash("success", "Message sent!");
    res.redirect(`/messages/${listingId}`);
};

// Notifications
module.exports.renderNotifications = async (req, res) => {
    const notifications = await Notification.findAll({
        where: { recipientId: req.user.id },
        include: [{ model: User, as: "sender" }],
        order: [["createdAt", "DESC"]],
    });

    // Mark unread notifications as read
    await Notification.update(
        { read: true },
        { where: { recipientId: req.user.id, read: false } }
    );

    res.render("extra/notifications.ejs", { notifications });
};
