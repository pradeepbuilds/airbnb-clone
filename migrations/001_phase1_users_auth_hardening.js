module.exports = {
    async up(queryInterface, Sequelize, transaction) {
        const superAdminEmail = (process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase();

        await queryInterface.sequelize.query(
            `
            ALTER TABLE "Users"
                ADD COLUMN IF NOT EXISTS "hostStatus" VARCHAR(32) NOT NULL DEFAULT 'NONE',
                ADD COLUMN IF NOT EXISTS "accountStatus" VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
                ADD COLUMN IF NOT EXISTS "avatarUrl" TEXT,
                ADD COLUMN IF NOT EXISTS "avatarKey" TEXT,
                ADD COLUMN IF NOT EXISTS "storageProvider" VARCHAR(32),
                ADD COLUMN IF NOT EXISTS "passwordResetTokenHash" VARCHAR(128),
                ADD COLUMN IF NOT EXISTS "passwordResetExpiresAt" TIMESTAMP WITH TIME ZONE,
                ADD COLUMN IF NOT EXISTS "lastLoginAt" TIMESTAMP WITH TIME ZONE;
            `,
            { transaction }
        );

        // Remove hardcoded fake portrait default on legacy avatar column
        await queryInterface.sequelize.query(
            `ALTER TABLE "Users" ALTER COLUMN "avatar" DROP DEFAULT;`,
            { transaction }
        );
        await queryInterface.sequelize.query(
            `ALTER TABLE "Users" ALTER COLUMN "avatar" DROP NOT NULL;`,
            { transaction }
        );

        // Normalize roles safely: only SUPER_ADMIN_EMAIL can hold SUPER_ADMIN
        await queryInterface.sequelize.query(
            `
            UPDATE "Users"
            SET "role" = CASE
                WHEN LOWER("email") = :superAdminEmail AND :superAdminEmail <> '' THEN 'SUPER_ADMIN'
                WHEN UPPER("role") = 'HOST' THEN 'HOST'
                ELSE 'GUEST'
            END,
            "hostStatus" = CASE
                WHEN LOWER("email") = :superAdminEmail AND :superAdminEmail <> '' THEN 'NONE'
                WHEN UPPER("role") = 'HOST' AND "hostStatus" = 'NONE' THEN 'PENDING'
                ELSE "hostStatus"
            END,
            "accountStatus" = COALESCE(NULLIF("accountStatus", ''), 'ACTIVE');
            `,
            {
                replacements: { superAdminEmail },
                transaction,
            }
        );

        await queryInterface.sequelize.query(
            `
            ALTER TABLE "Users"
                DROP CONSTRAINT IF EXISTS "chk_users_role",
                DROP CONSTRAINT IF EXISTS "chk_users_host_status",
                DROP CONSTRAINT IF EXISTS "chk_users_account_status";

            ALTER TABLE "Users"
                ADD CONSTRAINT "chk_users_role"
                    CHECK ("role" IN ('SUPER_ADMIN', 'GUEST', 'HOST')),
                ADD CONSTRAINT "chk_users_host_status"
                    CHECK ("hostStatus" IN ('NONE', 'PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
                ADD CONSTRAINT "chk_users_account_status"
                    CHECK ("accountStatus" IN ('ACTIVE', 'SUSPENDED'));
            `,
            { transaction }
        );

        await queryInterface.sequelize.query(
            `
            CREATE UNIQUE INDEX IF NOT EXISTS "idx_users_email_lower_unique"
            ON "Users" (LOWER("email"));
            `,
            { transaction }
        );
    },

    async down(queryInterface, Sequelize, transaction) {
        await queryInterface.sequelize.query(
            `DROP INDEX IF EXISTS "idx_users_email_lower_unique";`,
            { transaction }
        );

        await queryInterface.sequelize.query(
            `
            ALTER TABLE "Users"
                DROP CONSTRAINT IF EXISTS "chk_users_role",
                DROP CONSTRAINT IF EXISTS "chk_users_host_status",
                DROP CONSTRAINT IF EXISTS "chk_users_account_status";
            `,
            { transaction }
        );

        await queryInterface.sequelize.query(
            `
            UPDATE "Users"
            SET "role" = CASE
                WHEN "role" = 'SUPER_ADMIN' THEN 'admin'
                WHEN "role" = 'HOST' THEN 'host'
                ELSE 'guest'
            END;
            `,
            { transaction }
        );

        await queryInterface.sequelize.query(
            `
            ALTER TABLE "Users"
                DROP COLUMN IF EXISTS "lastLoginAt",
                DROP COLUMN IF EXISTS "passwordResetExpiresAt",
                DROP COLUMN IF EXISTS "passwordResetTokenHash",
                DROP COLUMN IF EXISTS "storageProvider",
                DROP COLUMN IF EXISTS "avatarKey",
                DROP COLUMN IF EXISTS "avatarUrl",
                DROP COLUMN IF EXISTS "accountStatus",
                DROP COLUMN IF EXISTS "hostStatus";
            `,
            { transaction }
        );
    },
};
