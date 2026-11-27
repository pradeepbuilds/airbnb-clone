const { Review, Listing, Notification } = require("../models/db.js");
const { isSuperAdminUser } = require("../middleware.js");

module.exports.createReview = async (req, res) => {
    const listing = await Listing.findByPk(req.params.id);
    if (!listing) {
        req.flash("error", "Listing not found!");
        return res.redirect("/listings");
    }

    const newReview = await Review.create({
        ...req.body.review,
        authorId: req.user.id,
        listingId: listing.id,
    });

    // Send notification to listing owner if owner is not the reviewer
    if (listing.ownerId && !listing.ownerId.equals(req.user.id)) {
        await Notification.create({
            recipientId: listing.ownerId,
            senderId: req.user.id,
            type: "review",
            title: "New Review Received",
            message: `${req.user.username} left a ${newReview.rating}-star review on "${listing.title}".`,
            link: `/listings/${listing.id}`,
        });
    }

    req.flash("success", "Review added successfully!");
    res.redirect(`/listings/${listing.id}`);
};

module.exports.replyReview = async (req, res) => {
    const { id, reviewId } = req.params;
    const { replyComment } = req.body;

    const listing = await Listing.findByPk(id);
    if (!listing) {
        req.flash("error", "Listing not found!");
        return res.redirect("/listings");
    }

    // Only host/owner can reply
    const isOwner = listing.ownerId && listing.ownerId.equals(req.user.id);
    if (!isOwner && !isSuperAdminUser(req.user)) {
        req.flash("error", "Only the host can reply to this review!");
        return res.redirect(`/listings/${id}`);
    }

    const review = await Review.findByPk(reviewId);
    if (!review) {
        req.flash("error", "Review not found!");
        return res.redirect(`/listings/${id}`);
    }

    review.hostReply = {
        comment: replyComment,
        repliedAt: new Date(),
    };
    await review.save();

    // Notify reviewer of host reply
    if (review.authorId) {
        await Notification.create({
            recipientId: review.authorId,
            senderId: req.user.id,
            type: "review",
            title: "Host Replied to Your Review",
            message: `The host replied to your review on "${listing.title}".`,
            link: `/listings/${listing.id}`,
        });
    }

    req.flash("success", "Reply submitted successfully!");
    res.redirect(`/listings/${id}`);
};

module.exports.destroyReview = async (req, res) => {
    const { id, reviewId } = req.params;
    await Review.destroy({ where: { id: reviewId } });

    req.flash("success", "Review deleted successfully!");
    res.redirect(`/listings/${id}`);
};
