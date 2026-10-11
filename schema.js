const Joi = require("joi");

module.exports.listingSchema = Joi.object({
    listing: Joi.object({
        title: Joi.string().required().min(3).max(100),
        description: Joi.string().required().min(10).max(3000),
        price: Joi.number().required().min(0),
        location: Joi.string().required().min(2).max(100),
        country: Joi.string().required().min(2).max(100),
        category: Joi.string().valid(
            "Trending",
            "Rooms",
            "Iconic Cities",
            "Mountains",
            "Castles",
            "Amazing Pools",
            "Camping",
            "Farms",
            "Arctic",
            "Beachfront",
            "Villas",
            "Cabins"
        ).default("Trending"),
        amenities: Joi.alternatives().try(
            Joi.array().items(Joi.string()),
            Joi.string()
        ),
        maxGuests: Joi.number().min(1).max(30).default(4),
        bedrooms: Joi.number().min(1).max(20).default(2),
        bathrooms: Joi.number().min(1).max(20).default(1),
        cleaningFee: Joi.number().min(0).default(500),
        serviceFee: Joi.number().min(0).default(300),
        image: Joi.object({
            url: Joi.string().allow("", null),
            filename: Joi.string().allow("", null),
        }).optional(),
        images: Joi.array().items(
            Joi.object({
                url: Joi.string().allow("", null),
                filename: Joi.string().allow("", null),
            })
        ).optional(),
    }).required(),
});

module.exports.reviewSchema = Joi.object({
    review: Joi.object({
        rating: Joi.number().required().min(1).max(5),
        comment: Joi.string().required().min(3).max(1000),
    }).required(),
});

module.exports.bookingSchema = Joi.object({
    booking: Joi.object({
        listingId: Joi.string().required(),
        checkIn: Joi.date().iso().required(),
        checkOut: Joi.date().iso().greater(Joi.ref("checkIn")).required(),
        guestCount: Joi.number().min(1).max(20).default(1),
        specialRequests: Joi.string().allow("", null).max(500),
    }).required(),
});

module.exports.userSchema = Joi.object({
    username: Joi.string().alphanum().min(3).max(30).required(),
    email: Joi.string().email().required(),
    password: Joi.string().min(6).required(),
    role: Joi.string().valid("guest", "host", "admin").optional(),
});