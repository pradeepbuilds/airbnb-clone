if (process.env.NODE_ENV !== "production") {
    require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
}

const { sequelize, User, Listing, Review, Booking, Payment, Notification } = require("../models/db.js");
const initData = require("./data.js");
const { getCoordinates } = require("../utils/geocoder.js");

const CATEGORIES = [
    "Trending", "Beachfront", "Rooms", "Iconic Cities", "Mountains",
    "Castles", "Amazing Pools", "Camping", "Farms", "Arctic", "Villas", "Cabins"
];

const seedDB = async () => {
    try {
        console.log("Connecting to PostgreSQL and synchronizing schema...");
        await sequelize.authenticate();
        console.log("PostgreSQL connection authenticated successfully.");

        // Force recreation of tables for clean seed
        await sequelize.sync({ force: true });
        console.log("PostgreSQL tables recreated successfully.");

        console.log("Creating default role accounts...");

        // 1. Admin account
        const registeredAdmin = await User.register(
            {
                username: "admin",
                email: "admin@wanderlust.com",
                role: "admin",
                name: "Platform Administrator",
                avatar: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80",
                bio: "WanderLust Global Operations Team",
            },
            "admin123"
        );

        // 2. Host account
        const registeredHost = await User.register(
            {
                username: "host_john",
                email: "host_john@wanderlust.com",
                role: "host",
                name: "John Miller (Superhost)",
                avatar: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=200&q=80",
                bio: "Passionate traveler and host of unique, boutique stay experiences worldwide.",
            },
            "password123"
        );

        // 3. Guest account
        const registeredGuest = await User.register(
            {
                username: "guest_sarah",
                email: "guest_sarah@wanderlust.com",
                role: "guest",
                name: "Sarah Jenkins",
                avatar: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=200&q=80",
                bio: "Digital nomad and adventure seeker exploring hidden gems.",
            },
            "password123"
        );

        console.log("Seeding listings into PostgreSQL...");
        const listingsToInsert = initData.data.map((item, idx) => {
            const coords = getCoordinates(item.location, item.country);
            const category = CATEGORIES[idx % CATEGORIES.length];
            return {
                title: item.title,
                description: item.description,
                image: item.image || {
                    url: "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=800&q=60",
                    filename: "defaultimage",
                },
                images: item.image ? [item.image] : [],
                price: item.price || 2500,
                location: item.location,
                country: item.country,
                category,
                amenities: ["Wifi", "Air conditioning", "Kitchen", "Free parking", "Dedicated workspace"],
                maxGuests: 4,
                bedrooms: 2,
                bathrooms: 1,
                cleaningFee: 500,
                serviceFee: 300,
                geometry: {
                    type: "Point",
                    coordinates: [coords[1], coords[0]], // [lng, lat]
                },
                ownerId: registeredHost.id,
            };
        });

        const createdListings = await Listing.bulkCreate(listingsToInsert, { returning: true });
        console.log(`Successfully seeded ${createdListings.length} listings in PostgreSQL!`);

        // Seed sample review for first listing
        if (createdListings.length > 0) {
            const firstListing = createdListings[0];

            await Review.create({
                comment: "Absolutely breathtaking stay! The views were spectacular, and John was an exceptional host.",
                rating: 5,
                authorId: registeredGuest.id,
                listingId: firstListing.id,
                hostReply: {
                    comment: "Thank you so much Sarah! You're welcome back anytime.",
                    repliedAt: new Date(),
                },
            });

            // Seed sample confirmed booking
            const booking = await Booking.create({
                listingId: firstListing.id,
                guestId: registeredGuest.id,
                checkIn: new Date(Date.now() + 86400000 * 2),
                checkOut: new Date(Date.now() + 86400000 * 5),
                totalNights: 3,
                guestCount: 2,
                basePrice: firstListing.price * 3,
                cleaningFee: 500,
                serviceFee: 300,
                totalPrice: firstListing.price * 3 + 800,
                status: "confirmed",
                paymentStatus: "paid",
                paymentMethod: "Razorpay Checkout",
                transactionId: "TXN_SEEDDEMO123",
                specialRequests: "Early check-in around 1 PM if possible.",
            });

            // Seed sample payment record
            await Payment.create({
                bookingId: booking.id,
                userId: registeredGuest.id,
                amount: booking.totalPrice,
                currency: "INR",
                status: "succeeded",
                paymentMethod: "Razorpay Checkout",
                transactionId: "TXN_SEEDDEMO123",
                invoiceNumber: "INV-2026-881923",
            });

            // Seed sample notification
            await Notification.create({
                recipientId: registeredHost.id,
                senderId: registeredGuest.id,
                type: "booking",
                title: "New Reservation Confirmed!",
                message: `${registeredGuest.username} booked "${firstListing.title}" for 3 nights.`,
                link: "/dashboard",
            });
        }

        console.log("PostgreSQL seeding completed successfully!");
        console.log("\n================ DEMO ACCOUNTS CREATED ================");
        console.log("1. Admin:  Username: admin       | Password: admin123");
        console.log("2. Host:   Username: host_john   | Password: password123");
        console.log("3. Guest:  Username: guest_sarah  | Password: password123");
        console.log("========================================================\n");

        process.exit(0);
    } catch (err) {
        console.error("Seeding error:", err);
        process.exit(1);
    }
};

seedDB();