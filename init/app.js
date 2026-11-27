if (process.env.NODE_ENV !== "production") {
    require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
}

const { sequelize } = require("../models/db.js");
const { migrateUp } = require("../migrations/runner.js");

const safeInit = async () => {
    try {
        console.log("Connecting to PostgreSQL...");
        await sequelize.authenticate();
        console.log("PostgreSQL connection authenticated.");

        // Non-destructive migration runner only.
        // sequelize.sync({ force: true }) and hardcoded demo account creation have been removed
        // to protect existing data and unrelated tables in the shared Neon database.
        await migrateUp();
        console.log("Database schema is up to date. Demo account seeding is disabled.");
        process.exit(0);
    } catch (err) {
        console.error("Initialization error:", err.message);
        process.exit(1);
    }
};

safeInit();
