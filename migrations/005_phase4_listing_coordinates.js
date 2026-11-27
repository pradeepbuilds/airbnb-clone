module.exports = {
    async up(queryInterface, Sequelize, transaction) {
        await queryInterface.sequelize.query(
            `
            ALTER TABLE "Listings"
                ADD COLUMN IF NOT EXISTS "address" TEXT DEFAULT '',
                ADD COLUMN IF NOT EXISTS "city" VARCHAR(120) DEFAULT '',
                ADD COLUMN IF NOT EXISTS "state" VARCHAR(120) DEFAULT '',
                ADD COLUMN IF NOT EXISTS "postalCode" VARCHAR(40) DEFAULT '',
                ADD COLUMN IF NOT EXISTS "latitude" DOUBLE PRECISION,
                ADD COLUMN IF NOT EXISTS "longitude" DOUBLE PRECISION,
                ADD COLUMN IF NOT EXISTS "geocodeSource" VARCHAR(32) DEFAULT 'manual';

            ALTER TABLE "Listings"
                DROP CONSTRAINT IF EXISTS "chk_listings_latitude",
                DROP CONSTRAINT IF EXISTS "chk_listings_longitude";

            ALTER TABLE "Listings"
                ADD CONSTRAINT "chk_listings_latitude"
                    CHECK ("latitude" IS NULL OR ("latitude" >= -90 AND "latitude" <= 90)),
                ADD CONSTRAINT "chk_listings_longitude"
                    CHECK ("longitude" IS NULL OR ("longitude" >= -180 AND "longitude" <= 180));

            CREATE INDEX IF NOT EXISTS "idx_listings_coords"
                ON "Listings" ("latitude", "longitude");
            `,
            { transaction }
        );
    },

    async down(queryInterface, Sequelize, transaction) {
        await queryInterface.sequelize.query(
            `
            DROP INDEX IF EXISTS "idx_listings_coords";

            ALTER TABLE "Listings"
                DROP CONSTRAINT IF EXISTS "chk_listings_latitude",
                DROP CONSTRAINT IF EXISTS "chk_listings_longitude";

            ALTER TABLE "Listings"
                DROP COLUMN IF EXISTS "geocodeSource",
                DROP COLUMN IF EXISTS "longitude",
                DROP COLUMN IF EXISTS "latitude",
                DROP COLUMN IF EXISTS "postalCode",
                DROP COLUMN IF EXISTS "state",
                DROP COLUMN IF EXISTS "city",
                DROP COLUMN IF EXISTS "address";
            `,
            { transaction }
        );
    },
};
