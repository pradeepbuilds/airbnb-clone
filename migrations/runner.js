if (process.env.NODE_ENV !== "production") {
    require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
}

const fs = require("fs");
const path = require("path");
const { sequelize, Sequelize } = require("../models/db.js");

const MIGRATIONS_TABLE = "wanderlust_migrations";

async function ensureMigrationsTable() {
    await sequelize.query(`
        CREATE TABLE IF NOT EXISTS "${MIGRATIONS_TABLE}" (
            "name" VARCHAR(255) PRIMARY KEY,
            "appliedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
        );
    `);
}

function getMigrationFiles() {
    return fs
        .readdirSync(__dirname)
        .filter((file) => /^\d+_.*\.js$/.test(file))
        .sort();
}

async function getAppliedMigrations() {
    const [rows] = await sequelize.query(
        `SELECT "name" FROM "${MIGRATIONS_TABLE}" ORDER BY "name" ASC;`
    );
    return new Set(rows.map((r) => r.name));
}

async function migrateUp() {
    await sequelize.authenticate();
    await ensureMigrationsTable();

    const queryInterface = sequelize.getQueryInterface();
    const applied = await getAppliedMigrations();
    const files = getMigrationFiles();
    const executed = [];

    for (const file of files) {
        if (applied.has(file)) continue;
        const migration = require(path.join(__dirname, file));
        await sequelize.transaction(async (transaction) => {
            await migration.up(queryInterface, Sequelize, transaction);
            await sequelize.query(
                `INSERT INTO "${MIGRATIONS_TABLE}" ("name") VALUES (:name);`,
                { replacements: { name: file }, transaction }
            );
        });
        executed.push(file);
        console.log(`Applied migration: ${file}`);
    }

    if (executed.length === 0) {
        console.log("All WanderLust migrations are already up to date.");
    }
    return executed;
}

async function migrateDown(targetCount = 1) {
    await sequelize.authenticate();
    await ensureMigrationsTable();

    const queryInterface = sequelize.getQueryInterface();
    const [rows] = await sequelize.query(
        `SELECT "name" FROM "${MIGRATIONS_TABLE}" ORDER BY "name" DESC LIMIT :limit;`,
        { replacements: { limit: Number(targetCount) || 1 } }
    );

    const reverted = [];
    for (const row of rows) {
        const filePath = path.join(__dirname, row.name);
        if (!fs.existsSync(filePath)) {
            throw new Error(`Migration file missing for rollback: ${row.name}`);
        }
        const migration = require(filePath);
        await sequelize.transaction(async (transaction) => {
            await migration.down(queryInterface, Sequelize, transaction);
            await sequelize.query(
                `DELETE FROM "${MIGRATIONS_TABLE}" WHERE "name" = :name;`,
                { replacements: { name: row.name }, transaction }
            );
        });
        reverted.push(row.name);
        console.log(`Reverted migration: ${row.name}`);
    }
    return reverted;
}

if (require.main === module) {
    const command = process.argv[2] || "up";
    const arg = process.argv[3];

    const run =
        command === "down"
            ? () => migrateDown(arg ? Number(arg) : 1)
            : () => migrateUp();

    run()
        .then(() => process.exit(0))
        .catch((err) => {
            console.error("Migration error:", err);
            process.exit(1);
        });
}

module.exports = { migrateUp, migrateDown, getMigrationFiles, getAppliedMigrations };
