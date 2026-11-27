module.exports = {
    async up(queryInterface, Sequelize, transaction) {
        // Default existing preserved listings to 'APPROVED' when adding the column,
        // then switch column default to 'PENDING' for newly created listings.
        await queryInterface.sequelize.query(
            `
            ALTER TABLE "Listings"
                ADD COLUMN IF NOT EXISTS "status" VARCHAR(32) NOT NULL DEFAULT 'APPROVED',
                ADD COLUMN IF NOT EXISTS "rejectionReason" TEXT,
                ADD COLUMN IF NOT EXISTS "reviewedBy" UUID REFERENCES "Users"("id") ON DELETE SET NULL,
                ADD COLUMN IF NOT EXISTS "reviewedAt" TIMESTAMP WITH TIME ZONE;

            ALTER TABLE "Listings"
                ALTER COLUMN "status" SET DEFAULT 'PENDING';

            ALTER TABLE "Listings"
                DROP CONSTRAINT IF EXISTS "chk_listings_status";

            ALTER TABLE "Listings"
                ADD CONSTRAINT "chk_listings_status"
                    CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'));

            CREATE INDEX IF NOT EXISTS "idx_listings_status" ON "Listings" ("status");
            CREATE INDEX IF NOT EXISTS "idx_listings_owner_id" ON "Listings" ("ownerId");
            `,
            { transaction }
        );

        // PostgreSQL trigger: prevents unapproved/suspended hosts from inserting listings
        // or activating listings directly at the database layer.
        await queryInterface.sequelize.query(
            `
            CREATE OR REPLACE FUNCTION enforce_approved_host_for_listings()
            RETURNS TRIGGER AS $$
            DECLARE
                owner_role VARCHAR(32);
                owner_host_status VARCHAR(32);
                owner_account_status VARCHAR(32);
                reviewer_role VARCHAR(32);
            BEGIN
                IF NEW."ownerId" IS NULL THEN
                    RAISE EXCEPTION 'Property listing must belong to an approved host or super admin.';
                END IF;

                SELECT "role", "hostStatus", "accountStatus"
                INTO owner_role, owner_host_status, owner_account_status
                FROM "Users"
                WHERE "id" = NEW."ownerId";

                IF NOT FOUND THEN
                    RAISE EXCEPTION 'Listing owner does not exist.';
                END IF;

                IF TG_OP = 'INSERT' THEN
                    IF owner_account_status <> 'ACTIVE' OR NOT (
                        owner_role = 'SUPER_ADMIN' OR
                        (owner_role = 'HOST' AND owner_host_status = 'APPROVED')
                    ) THEN
                        RAISE EXCEPTION 'Host verification is required before creating a property listing.';
                    END IF;
                    RETURN NEW;
                END IF;

                -- On UPDATE, allow Super Admin moderation transitions (REJECTED / SUSPENDED / APPROVED)
                IF NEW."reviewedBy" IS NOT NULL THEN
                    SELECT "role" INTO reviewer_role FROM "Users" WHERE "id" = NEW."reviewedBy";
                    IF reviewer_role = 'SUPER_ADMIN' THEN
                        RETURN NEW;
                    END IF;
                END IF;

                IF NEW."status" IN ('REJECTED', 'SUSPENDED') AND OLD."status" IS DISTINCT FROM NEW."status" THEN
                    RETURN NEW;
                END IF;

                IF owner_account_status <> 'ACTIVE' OR NOT (
                    owner_role = 'SUPER_ADMIN' OR
                    (owner_role = 'HOST' AND owner_host_status = 'APPROVED')
                ) THEN
                    RAISE EXCEPTION 'Only active approved hosts may modify or publish property listings.';
                END IF;

                RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;

            DROP TRIGGER IF EXISTS "trg_enforce_approved_host_for_listings" ON "Listings";
            CREATE TRIGGER "trg_enforce_approved_host_for_listings"
                BEFORE INSERT OR UPDATE ON "Listings"
                FOR EACH ROW
                EXECUTE FUNCTION enforce_approved_host_for_listings();
            `,
            { transaction }
        );
    },

    async down(queryInterface, Sequelize, transaction) {
        await queryInterface.sequelize.query(
            `
            DROP TRIGGER IF EXISTS "trg_enforce_approved_host_for_listings" ON "Listings";
            DROP FUNCTION IF EXISTS enforce_approved_host_for_listings();
            DROP INDEX IF EXISTS "idx_listings_owner_id";
            DROP INDEX IF EXISTS "idx_listings_status";

            ALTER TABLE "Listings"
                DROP CONSTRAINT IF EXISTS "chk_listings_status";

            ALTER TABLE "Listings"
                DROP COLUMN IF EXISTS "reviewedAt",
                DROP COLUMN IF EXISTS "reviewedBy",
                DROP COLUMN IF EXISTS "rejectionReason",
                DROP COLUMN IF EXISTS "status";
            `,
            { transaction }
        );
    },
};
