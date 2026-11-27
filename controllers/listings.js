const { Listing, User, Review, Booking, Op } = require("../models/db.js");
const cache = require("../utils/cache.js");
const { isSuperAdminUser, isApprovedHostUser } = require("../middleware.js");

module.exports.renderLanding = async (req, res) => {
    const featuredListings = await Listing.findAll({
        where: { status: "APPROVED" },
        include: [{ model: User, as: "owner", attributes: ["id", "username", "name"] }],
        order: [["createdAt", "DESC"]],
        limit: 8,
    });

    res.render("pages/landing.ejs", {
        featuredListings,
        searchQuery: "",
    });
};

module.exports.renderHome = async (req, res) => {
    const featuredListings = await Listing.findAll({
        where: { status: "APPROVED" },
        include: [{ model: User, as: "owner", attributes: ["id", "username", "name"] }],
        order: [["createdAt", "DESC"]],
        limit: 8,
    });

    let upcomingBookings = [];
    if (req.user) {
        upcomingBookings = await Booking.findAll({
            where: { guestId: req.user.id },
            include: [{ model: Listing, as: "listing" }],
            order: [["createdAt", "DESC"]],
            limit: 3,
        });
    }

    res.render("pages/home.ejs", {
        featuredListings,
        upcomingBookings,
        searchQuery: "",
    });
};

module.exports.index = async (req, res) => {
    const { category, search, minPrice, maxPrice } = req.query;
    const where = { status: "APPROVED" };

    if (category && category !== "All") {
        where.category = category;
    }

    if (search && search.trim() !== "") {
        const queryTerm = `%${search.trim()}%`;
        where[Op.or] = [
            { title: { [Op.iLike]: queryTerm } },
            { location: { [Op.iLike]: queryTerm } },
            { city: { [Op.iLike]: queryTerm } },
            { state: { [Op.iLike]: queryTerm } },
            { address: { [Op.iLike]: queryTerm } },
            { country: { [Op.iLike]: queryTerm } },
            { description: { [Op.iLike]: queryTerm } },
        ];
    }

    if (minPrice || maxPrice) {
        where.price = {};
        if (minPrice) where.price[Op.gte] = Number(minPrice);
        if (maxPrice) where.price[Op.lte] = Number(maxPrice);
    }

    // Cache key for filter
    const cacheKey = `listings_${JSON.stringify(where)}`;
    let allListings = cache.get(cacheKey);

    if (!allListings) {
        allListings = await Listing.findAll({
            where,
            include: [{ model: User, as: "owner" }],
            order: [["createdAt", "DESC"]],
        });
        cache.set(cacheKey, allListings, 60);
    }

    res.render("listings/index.ejs", {
        allListings,
        currentCategory: category || "All",
        searchQuery: search || "",
        minPrice: minPrice || "",
        maxPrice: maxPrice || "",
    });
};

module.exports.renderNewForm = (req, res) => {
    res.render("listings/new.ejs");
};

module.exports.createListing = async (req, res) => {
    if (!isSuperAdminUser(req.user) && !isApprovedHostUser(req.user)) {
        req.flash("error", "Host verification approval is required before creating a listing.");
        return res.status(403).redirect("/host/verification-pending");
    }

    const listingData = { ...req.body.listing };
    delete listingData.status;
    delete listingData.reviewedBy;
    delete listingData.reviewedAt;
    delete listingData.rejectionReason;
    delete listingData.latitude;
    delete listingData.longitude;
    delete listingData.geocodeSource;

    // Owner and moderation status assignment
    listingData.ownerId = req.user.id;
    listingData.status = isSuperAdminUser(req.user) ? "APPROVED" : "PENDING";

    // Handle single or multiple images
    if (listingData.image && listingData.image.url) {
        listingData.images = [
            {
                url: listingData.image.url,
                filename: listingData.image.filename || "listingimage",
            },
        ];
    }

    // Default image fallback if blank
    if (!listingData.image || !listingData.image.url) {
        listingData.image = {
            url: "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=800&q=60",
            filename: "defaultimage",
        };
        listingData.images = [listingData.image];
    }

    const newListing = await Listing.create(listingData);

    cache.flushPrefix("listings_");
    req.flash("success", "Successfully created a new listing!");
    res.redirect(`/listings/${newListing.id}`);
};

module.exports.showListing = async (req, res) => {
    const { id } = req.params;
    const listing = await Listing.findByPk(id, {
        include: [
            {
                model: Review,
                as: "reviews",
                include: [{ model: User, as: "author" }],
            },
            {
                model: User,
                as: "owner",
            },
        ],
        order: [[{ model: Review, as: "reviews" }, "createdAt", "DESC"]],
    });

    if (!listing) {
        req.flash("error", "The requested listing does not exist!");
        return res.redirect("/listings");
    }

    const isOwnerOrAdmin =
        req.user &&
        (isSuperAdminUser(req.user) || (listing.ownerId && String(listing.ownerId) === String(req.user.id)));
    if (listing.status !== "APPROVED" && !isOwnerOrAdmin) {
        req.flash("error", "This property is currently not available for public viewing.");
        return res.status(404).redirect("/listings");
    }

    // Calculate rating statistics
    let avgRating = 0;
    const reviewsList = listing.reviews || [];
    if (reviewsList.length > 0) {
        const sum = reviewsList.reduce((acc, rev) => acc + (rev.rating || 0), 0);
        avgRating = (sum / reviewsList.length).toFixed(1);
    }

    res.render("listings/show.ejs", {
        listing,
        avgRating,
        totalReviews: reviewsList.length,
    });
};

module.exports.renderEditForm = async (req, res) => {
    const { id } = req.params;
    const listing = await Listing.findByPk(id);
    if (!listing) {
        req.flash("error", "Listing not found!");
        return res.redirect("/listings");
    }
    res.render("listings/edit.ejs", { listing });
};

module.exports.updateListing = async (req, res) => {
    const { id } = req.params;
    const updatedData = { ...req.body.listing };
    delete updatedData.ownerId;
    delete updatedData.status;
    delete updatedData.reviewedBy;
    delete updatedData.reviewedAt;
    delete updatedData.rejectionReason;

    const listing = await Listing.findByPk(id);
    if (!listing) {
        req.flash("error", "Listing not found!");
        return res.redirect("/listings");
    }

    if (isSuperAdminUser(req.user)) {
        updatedData.reviewedBy = req.user.id;
    }

    delete updatedData.latitude;
    delete updatedData.longitude;
    delete updatedData.geocodeSource;

    await listing.update(updatedData);

    cache.flushPrefix("listings_");
    req.flash("success", "Listing updated successfully!");
    res.redirect(`/listings/${id}`);
};

module.exports.destroyListing = async (req, res) => {
    const { id } = req.params;
    await Listing.destroy({ where: { id } });

    cache.flushPrefix("listings_");
    req.flash("success", "Listing deleted successfully!");
    res.redirect("/listings");
};
