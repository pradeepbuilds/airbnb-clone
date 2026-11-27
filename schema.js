const Joi = require("joi");

module.exports.listingSchema = Joi.object({
    listing: Joi.object({
        title: Joi.string().required().min(3).max(100),
        description: Joi.string().required().min(10).max(3000),
        price: Joi.number().required().min(0),
        location: Joi.string().required().min(2).max(120),
        country: Joi.string().required().min(2).max(100),
        address: Joi.string().allow("", null).max(400).optional(),
        city: Joi.string().allow("", null).max(120).optional(),
        state: Joi.string().allow("", null).max(120).optional(),
        postalCode: Joi.string().allow("", null).max(40).optional(),
        latitude: Joi.number().min(-90).max(90).allow(null, "").optional(),
        longitude: Joi.number().min(-180).max(180).allow(null, "").optional(),
        geocodeSource: Joi.string().valid("photon", "nominatim", "manual_pin", "manual").default("photon"),
        category: Joi.string()
            .valid(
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
            )
            .default("Trending"),
        amenities: Joi.alternatives().try(Joi.array().items(Joi.string()), Joi.string()),
        maxGuests: Joi.number().min(1).max(30).default(4),
        bedrooms: Joi.number().min(1).max(20).default(2),
        bathrooms: Joi.number().min(1).max(20).default(1),
        cleaningFee: Joi.number().min(0).default(500),
        serviceFee: Joi.number().min(0).default(300),
        image: Joi.object({
            url: Joi.string().allow("", null),
            filename: Joi.string().allow("", null),
        }).optional(),
        images: Joi.array()
            .items(
                Joi.object({
                    url: Joi.string().allow("", null),
                    filename: Joi.string().allow("", null),
                })
            )
            .optional(),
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
        guestCount: Joi.number().min(1).max(30).default(1),
        guestName: Joi.string().trim().min(2).max(160).allow("", null).optional(),
        guestEmail: Joi.string().email({ tlds: { allow: false } }).allow("", null).optional(),
        guestPhone: Joi.string().trim().min(7).max(30).allow("", null).optional(),
        specialRequests: Joi.string().allow("", null).max(500),
    }).required(),
});

module.exports.razorpayOrderSchema = Joi.object({
    listingId: Joi.string().uuid().required(),
    checkIn: Joi.date().iso().required(),
    checkOut: Joi.date().iso().greater(Joi.ref("checkIn")).required(),
    guestCount: Joi.number().integer().min(1).max(30).required(),
    guestName: Joi.string().trim().min(2).max(160).required(),
    guestEmail: Joi.string().email({ tlds: { allow: false } }).trim().lowercase().required(),
    guestPhone: Joi.string().trim().min(7).max(30).required(),
    specialRequests: Joi.string().trim().max(500).allow("", null).optional(),
});

module.exports.razorpayVerifySchema = Joi.object({
    bookingId: Joi.string().uuid().required(),
    razorpay_order_id: Joi.string().trim().min(6).required(),
    razorpay_payment_id: Joi.string().trim().min(6).required(),
    razorpay_signature: Joi.string().trim().min(16).required(),
});

module.exports.signupSchema = Joi.object({
    username: Joi.string()
        .pattern(/^[a-zA-Z0-9_]{3,30}$/)
        .required()
        .messages({
            "string.pattern.base": "Username must be 3-30 characters using letters, numbers, or underscores.",
        }),
    email: Joi.string().email({ tlds: { allow: false } }).trim().lowercase().required(),
    name: Joi.string().trim().min(2).max(100).allow("", null).optional(),
    phone: Joi.string().trim().min(7).max(30).allow("", null).optional(),
    password: Joi.string().min(8).max(128).required(),
    role: Joi.string().valid("GUEST", "HOST", "guest", "host").default("GUEST"),
});

module.exports.profileUpdateSchema = Joi.object({
    name: Joi.string().trim().min(2).max(100).allow("", null).optional(),
    phone: Joi.string().trim().min(7).max(30).allow("", null).optional(),
    bio: Joi.string().trim().max(1000).allow("", null).optional(),
    preferredCurrency: Joi.string().valid("INR", "USD", "EUR", "GBP").default("INR"),
});

module.exports.hostVerificationSchema = Joi.object({
    legalName: Joi.string().trim().min(2).max(160).required(),
    businessName: Joi.string().trim().max(160).allow("", null).optional(),
    phone: Joi.string().trim().min(7).max(30).required(),
    address: Joi.string().trim().min(10).max(500).required(),
    idType: Joi.string()
        .valid("PASSPORT", "DRIVING_LICENSE", "NATIONAL_ID", "PAN", "OTHER")
        .required(),
    idNumber: Joi.string().trim().min(4).max(32).required(),
    notes: Joi.string().trim().max(1000).allow("", null).optional(),
});

module.exports.forgotPasswordSchema = Joi.object({
    email: Joi.string().email({ tlds: { allow: false } }).trim().lowercase().required(),
});

module.exports.resetPasswordSchema = Joi.object({
    password: Joi.string().min(8).max(128).required(),
    confirmPassword: Joi.any().valid(Joi.ref("password")).required().messages({
        "any.only": "Passwords do not match.",
    }),
});

// Backwards-compatible alias
module.exports.userSchema = module.exports.signupSchema;
