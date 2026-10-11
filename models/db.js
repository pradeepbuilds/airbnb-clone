const { Sequelize, DataTypes, Op } = require("sequelize");
const bcrypt = require("bcryptjs");

// Fallback to local postgres or Neon connection string
const dbUrl = process.env.DB_URL;
if (!dbUrl) {
    throw new Error("DB_URL environment variable is required.");
}

const isProduction = process.env.NODE_ENV === "production" || dbUrl.includes("neon.tech") || dbUrl.includes("sslmode=require");

const sequelize = new Sequelize(dbUrl, {
    dialect: "postgres",
    dialectOptions: isProduction
        ? {
              ssl: {
                  require: true,
                  rejectUnauthorized: false,
              },
          }
        : {},
    logging: false,
});

// Polyfill String.prototype.equals so legacy template checks like listing.owner._id.equals(currUser._id) work smoothly
if (!String.prototype.equals) {
    String.prototype.equals = function (other) {
        if (!other) return false;
        const otherVal = (other.id || other._id || other).toString();
        return this.toString() === otherVal;
    };
}

// -----------------------------------------------------------------------------
// 1. User Model
// -----------------------------------------------------------------------------
const User = sequelize.define(
    "User",
    {
        id: {
            type: DataTypes.UUID,
            defaultValue: DataTypes.UUIDV4,
            primaryKey: true,
        },
        username: {
            type: DataTypes.STRING,
            allowNull: false,
            unique: true,
        },
        email: {
            type: DataTypes.STRING,
            allowNull: false,
            unique: true,
        },
        password: {
            type: DataTypes.STRING,
            allowNull: false,
        },
        role: {
            type: DataTypes.STRING,
            defaultValue: "guest",
        },
        name: {
            type: DataTypes.STRING,
            defaultValue: "",
        },
        bio: {
            type: DataTypes.TEXT,
            defaultValue: "",
        },
        phone: {
            type: DataTypes.STRING,
            defaultValue: "",
        },
        avatar: {
            type: DataTypes.STRING,
            defaultValue: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80",
        },
        isVerified: {
            type: DataTypes.BOOLEAN,
            defaultValue: false,
        },
        preferredCurrency: {
            type: DataTypes.STRING,
            defaultValue: "INR",
        },
        _id: {
            type: DataTypes.VIRTUAL,
            get() {
                return this.id;
            },
        },
    },
    {
        timestamps: true,
    }
);

// Password validation instance method
User.prototype.validPassword = async function (password) {
    if (!this.password) return false;
    return await bcrypt.compare(password, this.password);
};

// Password helper for equality checks
User.prototype.equals = function (other) {
    if (!other) return false;
    return this.id.toString() === (other.id || other._id || other).toString();
};

// Static registration method (replaces passport-local-mongoose User.register)
User.register = async function (userData, plainPassword) {
    const hashedPassword = await bcrypt.hash(plainPassword, 12);
    const data = userData.dataValues ? userData.dataValues : userData;
    return await User.create({
        ...data,
        password: hashedPassword,
    });
};

// -----------------------------------------------------------------------------
// 2. Listing Model
// -----------------------------------------------------------------------------
const Listing = sequelize.define(
    "Listing",
    {
        id: {
            type: DataTypes.UUID,
            defaultValue: DataTypes.UUIDV4,
            primaryKey: true,
        },
        title: {
            type: DataTypes.STRING,
            allowNull: false,
        },
        description: {
            type: DataTypes.TEXT,
            defaultValue: "",
        },
        image: {
            type: DataTypes.JSONB,
            defaultValue: {
                url: "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=800&q=60",
                filename: "defaultimage",
            },
        },
        images: {
            type: DataTypes.JSONB,
            defaultValue: [],
        },
        price: {
            type: DataTypes.INTEGER,
            allowNull: false,
            defaultValue: 1000,
        },
        location: {
            type: DataTypes.STRING,
            allowNull: false,
        },
        country: {
            type: DataTypes.STRING,
            allowNull: false,
        },
        category: {
            type: DataTypes.STRING,
            defaultValue: "Trending",
        },
        amenities: {
            type: DataTypes.JSONB,
            defaultValue: ["Wifi", "Air Conditioning", "Free Parking", "Kitchen"],
        },
        geometry: {
            type: DataTypes.JSONB,
            defaultValue: {
                type: "Point",
                coordinates: [77.209, 28.6139],
            },
        },
        maxGuests: {
            type: DataTypes.INTEGER,
            defaultValue: 4,
        },
        bedrooms: {
            type: DataTypes.INTEGER,
            defaultValue: 2,
        },
        bathrooms: {
            type: DataTypes.INTEGER,
            defaultValue: 1,
        },
        cleaningFee: {
            type: DataTypes.INTEGER,
            defaultValue: 500,
        },
        serviceFee: {
            type: DataTypes.INTEGER,
            defaultValue: 300,
        },
        ownerId: {
            type: DataTypes.UUID,
            allowNull: true,
        },
        _id: {
            type: DataTypes.VIRTUAL,
            get() {
                return this.id;
            },
        },
    },
    {
        timestamps: true,
    }
);

Listing.prototype.equals = function (other) {
    if (!other) return false;
    return this.id.toString() === (other.id || other._id || other).toString();
};

// -----------------------------------------------------------------------------
// 3. Review Model
// -----------------------------------------------------------------------------
const Review = sequelize.define(
    "Review",
    {
        id: {
            type: DataTypes.UUID,
            defaultValue: DataTypes.UUIDV4,
            primaryKey: true,
        },
        comment: {
            type: DataTypes.TEXT,
            allowNull: false,
        },
        rating: {
            type: DataTypes.INTEGER,
            allowNull: false,
            validate: { min: 1, max: 5 },
        },
        authorId: {
            type: DataTypes.UUID,
            allowNull: true,
        },
        listingId: {
            type: DataTypes.UUID,
            allowNull: false,
        },
        hostReply: {
            type: DataTypes.JSONB,
            defaultValue: null,
        },
        _id: {
            type: DataTypes.VIRTUAL,
            get() {
                return this.id;
            },
        },
    },
    {
        timestamps: true,
    }
);

Review.prototype.equals = function (other) {
    if (!other) return false;
    return this.id.toString() === (other.id || other._id || other).toString();
};

// -----------------------------------------------------------------------------
// 4. Booking Model
// -----------------------------------------------------------------------------
const Booking = sequelize.define(
    "Booking",
    {
        id: {
            type: DataTypes.UUID,
            defaultValue: DataTypes.UUIDV4,
            primaryKey: true,
        },
        listingId: {
            type: DataTypes.UUID,
            allowNull: false,
        },
        guestId: {
            type: DataTypes.UUID,
            allowNull: false,
        },
        checkIn: {
            type: DataTypes.DATE,
            allowNull: false,
        },
        checkOut: {
            type: DataTypes.DATE,
            allowNull: false,
        },
        totalNights: {
            type: DataTypes.INTEGER,
            allowNull: false,
            defaultValue: 1,
        },
        guestCount: {
            type: DataTypes.INTEGER,
            defaultValue: 1,
        },
        basePrice: {
            type: DataTypes.INTEGER,
            allowNull: false,
        },
        cleaningFee: {
            type: DataTypes.INTEGER,
            defaultValue: 500,
        },
        serviceFee: {
            type: DataTypes.INTEGER,
            defaultValue: 300,
        },
        totalPrice: {
            type: DataTypes.INTEGER,
            allowNull: false,
        },
        currency: {
            type: DataTypes.STRING,
            defaultValue: "INR",
        },
        status: {
            type: DataTypes.STRING,
            defaultValue: "confirmed",
        },
        paymentStatus: {
            type: DataTypes.STRING,
            defaultValue: "paid",
        },
        paymentMethod: {
            type: DataTypes.STRING,
            defaultValue: "Razorpay Checkout",
        },
        transactionId: {
            type: DataTypes.STRING,
            allowNull: false,
        },
        specialRequests: {
            type: DataTypes.TEXT,
            defaultValue: "",
        },
        _id: {
            type: DataTypes.VIRTUAL,
            get() {
                return this.id;
            },
        },
    },
    {
        timestamps: true,
    }
);

Booking.prototype.equals = function (other) {
    if (!other) return false;
    return this.id.toString() === (other.id || other._id || other).toString();
};

// -----------------------------------------------------------------------------
// 5. Payment Model
// -----------------------------------------------------------------------------
const Payment = sequelize.define(
    "Payment",
    {
        id: {
            type: DataTypes.UUID,
            defaultValue: DataTypes.UUIDV4,
            primaryKey: true,
        },
        bookingId: {
            type: DataTypes.UUID,
            allowNull: false,
        },
        userId: {
            type: DataTypes.UUID,
            allowNull: false,
        },
        amount: {
            type: DataTypes.INTEGER,
            allowNull: false,
        },
        currency: {
            type: DataTypes.STRING,
            defaultValue: "INR",
        },
        status: {
            type: DataTypes.STRING,
            defaultValue: "succeeded",
        },
        paymentMethod: {
            type: DataTypes.STRING,
            defaultValue: "Razorpay",
        },
        transactionId: {
            type: DataTypes.STRING,
            allowNull: false,
        },
        invoiceNumber: {
            type: DataTypes.STRING,
            allowNull: false,
            unique: true,
        },
        receiptUrl: {
            type: DataTypes.STRING,
            defaultValue: "",
        },
        _id: {
            type: DataTypes.VIRTUAL,
            get() {
                return this.id;
            },
        },
    },
    {
        timestamps: true,
    }
);

// -----------------------------------------------------------------------------
// 6. Notification Model
// -----------------------------------------------------------------------------
const Notification = sequelize.define(
    "Notification",
    {
        id: {
            type: DataTypes.UUID,
            defaultValue: DataTypes.UUIDV4,
            primaryKey: true,
        },
        recipientId: {
            type: DataTypes.UUID,
            allowNull: false,
        },
        senderId: {
            type: DataTypes.UUID,
            allowNull: true,
        },
        type: {
            type: DataTypes.STRING,
            defaultValue: "system",
        },
        title: {
            type: DataTypes.STRING,
            allowNull: false,
        },
        message: {
            type: DataTypes.TEXT,
            allowNull: false,
        },
        link: {
            type: DataTypes.STRING,
            defaultValue: "/",
        },
        read: {
            type: DataTypes.BOOLEAN,
            defaultValue: false,
        },
        _id: {
            type: DataTypes.VIRTUAL,
            get() {
                return this.id;
            },
        },
    },
    {
        timestamps: true,
    }
);

// -----------------------------------------------------------------------------
// 7. Message Model
// -----------------------------------------------------------------------------
const Message = sequelize.define(
    "Message",
    {
        id: {
            type: DataTypes.UUID,
            defaultValue: DataTypes.UUIDV4,
            primaryKey: true,
        },
        listingId: {
            type: DataTypes.UUID,
            allowNull: false,
        },
        senderId: {
            type: DataTypes.UUID,
            allowNull: false,
        },
        receiverId: {
            type: DataTypes.UUID,
            allowNull: false,
        },
        text: {
            type: DataTypes.TEXT,
            allowNull: false,
        },
        read: {
            type: DataTypes.BOOLEAN,
            defaultValue: false,
        },
        _id: {
            type: DataTypes.VIRTUAL,
            get() {
                return this.id;
            },
        },
    },
    {
        timestamps: true,
    }
);

// -----------------------------------------------------------------------------
// 8. Wishlist Model
// -----------------------------------------------------------------------------
const Wishlist = sequelize.define(
    "Wishlist",
    {
        id: {
            type: DataTypes.UUID,
            defaultValue: DataTypes.UUIDV4,
            primaryKey: true,
        },
        userId: {
            type: DataTypes.UUID,
            allowNull: false,
        },
        listingId: {
            type: DataTypes.UUID,
            allowNull: false,
        },
        _id: {
            type: DataTypes.VIRTUAL,
            get() {
                return this.id;
            },
        },
    },
    {
        timestamps: true,
    }
);

// -----------------------------------------------------------------------------
// Associations & Relationships
// -----------------------------------------------------------------------------
User.hasMany(Listing, { as: "listings", foreignKey: "ownerId", onDelete: "CASCADE" });
Listing.belongsTo(User, { as: "owner", foreignKey: "ownerId" });

Listing.hasMany(Review, { as: "reviews", foreignKey: "listingId", onDelete: "CASCADE" });
Review.belongsTo(Listing, { as: "listing", foreignKey: "listingId" });

User.hasMany(Review, { as: "reviews", foreignKey: "authorId", onDelete: "SET NULL" });
Review.belongsTo(User, { as: "author", foreignKey: "authorId" });

Listing.hasMany(Booking, { as: "bookings", foreignKey: "listingId", onDelete: "CASCADE" });
Booking.belongsTo(Listing, { as: "listing", foreignKey: "listingId" });

User.hasMany(Booking, { as: "bookings", foreignKey: "guestId", onDelete: "CASCADE" });
Booking.belongsTo(User, { as: "guest", foreignKey: "guestId" });

Booking.hasOne(Payment, { as: "payment", foreignKey: "bookingId", onDelete: "CASCADE" });
Payment.belongsTo(Booking, { as: "booking", foreignKey: "bookingId" });
Payment.belongsTo(User, { as: "user", foreignKey: "userId" });

User.hasMany(Notification, { as: "notifications", foreignKey: "recipientId", onDelete: "CASCADE" });
Notification.belongsTo(User, { as: "recipient", foreignKey: "recipientId" });
Notification.belongsTo(User, { as: "sender", foreignKey: "senderId" });

Message.belongsTo(Listing, { as: "listing", foreignKey: "listingId", onDelete: "CASCADE" });
Message.belongsTo(User, { as: "sender", foreignKey: "senderId" });
Message.belongsTo(User, { as: "receiver", foreignKey: "receiverId" });

Wishlist.belongsTo(User, { as: "user", foreignKey: "userId", onDelete: "CASCADE" });
Wishlist.belongsTo(Listing, { as: "listing", foreignKey: "listingId", onDelete: "CASCADE" });

// Compatibility helper on models for Mongoose methods
[User, Listing, Review, Booking, Payment, Notification, Message, Wishlist].forEach((model) => {
    model.findById = (id, options) => model.findByPk(id, options);
    model.deleteMany = (where) => model.destroy({ where: where || {} });
    model.countDocuments = (where) => model.count({ where: where || {} });
});

module.exports = {
    sequelize,
    Sequelize,
    Op,
    User,
    Listing,
    Review,
    Booking,
    Payment,
    Notification,
    Message,
    Wishlist,
};
