const test = require("node:test");
const assert = require("node:assert");
const { listingSchema, reviewSchema, bookingSchema } = require("../schema.js");
const { getCoordinates } = require("../utils/geocoder.js");
const cache = require("../utils/cache.js");

test("Health check & Geocoder utility tests", async (t) => {
    await t.test("Geocoder returns valid lat/lng coordinates for known cities", () => {
        const coords = getCoordinates("Malibu", "United States");
        assert.ok(Array.isArray(coords));
        assert.strictEqual(coords.length, 2);
        assert.ok(typeof coords[0] === "number");
        assert.ok(typeof coords[1] === "number");
    });

    await t.test("Geocoder falls back gracefully on unknown locations", () => {
        const coords = getCoordinates("RandomUnknownPlace123", "Atlantis");
        assert.ok(Array.isArray(coords));
        assert.strictEqual(coords.length, 2);
    });
});

test("Cache utility tests", async (t) => {
    await t.test("Sets and retrieves cached values within TTL", () => {
        cache.set("test_key", { data: 123 }, 5);
        const val = cache.get("test_key");
        assert.deepStrictEqual(val, { data: 123 });
    });

    await t.test("Flushes keys by prefix", () => {
        cache.set("listings_test1", "item1", 10);
        cache.set("listings_test2", "item2", 10);
        cache.flushPrefix("listings_");
        assert.strictEqual(cache.get("listings_test1"), null);
        assert.strictEqual(cache.get("listings_test2"), null);
    });
});

test("Joi validation schemas tests", async (t) => {
    await t.test("Listing schema accepts valid listing input", () => {
        const validListing = {
            listing: {
                title: "Seaside Villa",
                description: "A wonderful stay right by the sea with stunning views.",
                price: 2500,
                location: "Goa",
                country: "India",
                category: "Beachfront",
                amenities: ["Wifi", "Kitchen"],
            },
        };
        const { error } = listingSchema.validate(validListing);
        assert.strictEqual(error, undefined);
    });

    await t.test("Listing schema rejects negative price", () => {
        const invalidListing = {
            listing: {
                title: "Invalid Price Stay",
                description: "Sample description text here for testing.",
                price: -100,
                location: "Goa",
                country: "India",
            },
        };
        const { error } = listingSchema.validate(invalidListing);
        assert.ok(error !== undefined);
    });

    await t.test("Review schema enforces rating bounds (1 to 5)", () => {
        const validReview = {
            review: {
                rating: 5,
                comment: "Great experience!",
            },
        };
        const invalidReview = {
            review: {
                rating: 6,
                comment: "Rating too high",
            },
        };
        assert.strictEqual(reviewSchema.validate(validReview).error, undefined);
        assert.ok(reviewSchema.validate(invalidReview).error !== undefined);
    });

    await t.test("Booking schema validates checkIn and checkOut order", () => {
        const validBooking = {
            booking: {
                listingId: "650000000000000000000000",
                checkIn: "2026-11-01",
                checkOut: "2026-11-05",
                guestCount: 2,
            },
        };
        const invalidDatesBooking = {
            booking: {
                listingId: "650000000000000000000000",
                checkIn: "2026-11-05",
                checkOut: "2026-11-01",
                guestCount: 2,
            },
        };
        assert.strictEqual(bookingSchema.validate(validBooking).error, undefined);
        assert.ok(bookingSchema.validate(invalidDatesBooking).error !== undefined);
    });
});
