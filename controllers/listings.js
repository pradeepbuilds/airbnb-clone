const { Listing, User, Review, Op } = require("../models/db.js");
const { getCoordinates } = require("../utils/geocoder.js");
const cache = require("../utils/cache.js");

module.exports.index = async (req, res) => {
    const { category, search, minPrice, maxPrice } = req.query;
    const where = {};

    if (category && category !== "All") {
        where.category = category;
    }

    if (search && search.trim() !== "") {
        const queryTerm = `%${search.trim()}%`;
        where[Op.or] = [
            { title: { [Op.iLike]: queryTerm } },
            { location: { [Op.iLike]: queryTerm } },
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
    const listingData = { ...req.body.listing };

    // Geocode coordinates
    const coords = getCoordinates(listingData.location, listingData.country);
    listingData.geometry = {
        type: "Point",
        coordinates: [coords[1], coords[0]], // [lng, lat]
    };

    // Owner assignment
    listingData.ownerId = req.user.id;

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

    // Calculate rating statistics
    let avgRating = 0;
    const reviewsList = listing.reviews || [];
    if (reviewsList.length > 0) {
        const sum = reviewsList.reduce((acc, rev) => acc + (rev.rating || 0), 0);
        avgRating = (sum / reviewsList.length).toFixed(1);
    }

    // Coordinates for Leaflet map
    const coords =
        listing.geometry && listing.geometry.coordinates && listing.geometry.coordinates.length === 2
            ? [listing.geometry.coordinates[1], listing.geometry.coordinates[0]] // [lat, lng]
            : getCoordinates(listing.location, listing.country);

    res.render("listings/show.ejs", {
        listing,
        avgRating,
        totalReviews: reviewsList.length,
        coords,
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

    if (updatedData.location) {
        const coords = getCoordinates(updatedData.location, updatedData.country);
        updatedData.geometry = {
            type: "Point",
            coordinates: [coords[1], coords[0]],
        };
    }

    const listing = await Listing.findByPk(id);
    if (listing) {
        await listing.update(updatedData);
    }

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
