if (process.env.NODE_ENV !== "production") {
    require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
}

const fs = require("fs");
const path = require("path");
const { sequelize } = require("../models/db.js");

const WANDERLUST_TABLES = [
    "Users",
    "Listings",
    "Bookings",
    "Payments",
    "Reviews",
    "Notifications",
    "Messages",
    "Wishlists",
];

async function runBackup() {
    await sequelize.authenticate();

    const backupsDir = path.resolve(__dirname, "../backups");
    fs.mkdirSync(backupsDir, { recursive: true });

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const outPath = path.join(backupsDir, `wanderlust-backup-${timestamp}.json`);

    const snapshot = {
        createdAt: new Date().toISOString(),
        tables: {},
        counts: {},
    };

    for (const table of WANDERLUST_TABLES) {
        const [existsRows] = await sequelize.query(
            `SELECT to_regclass('public."${table}"') AS reg;`
        );
        if (!existsRows[0] || !existsRows[0].reg) {
            snapshot.tables[table] = [];
            snapshot.counts[table] = 0;
            continue;
        }
        const [rows] = await sequelize.query(`SELECT * FROM "${table}";`);
        snapshot.tables[table] = rows;
        snapshot.counts[table] = rows.length;
    }

    fs.writeFileSync(outPath, JSON.stringify(snapshot, null, 2), "utf8");
    console.log("Backup created:", outPath);
    console.log("Table row counts:", JSON.stringify(snapshot.counts));
    return outPath;
}

if (require.main === module) {
    runBackup()
        .then(() => process.exit(0))
        .catch((err) => {
            console.error("Backup failed:", err.message);
            process.exit(1);
        });
}

module.exports = { runBackup, WANDERLUST_TABLES };
