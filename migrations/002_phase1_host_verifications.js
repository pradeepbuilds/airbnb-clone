module.exports = {
    async up(queryInterface, Sequelize, transaction) {
        await queryInterface.sequelize.query(
            `
            CREATE TABLE IF NOT EXISTS "HostVerifications" (
                "id" UUID PRIMARY KEY,
                "userId" UUID NOT NULL REFERENCES "Users"("id") ON DELETE CASCADE,
                "legalName" VARCHAR(160) NOT NULL,
                "businessName" VARCHAR(160) DEFAULT '',
                "phone" VARCHAR(40) NOT NULL,
                "address" TEXT NOT NULL,
                "idType" VARCHAR(60) NOT NULL,
                "idNumberLast4" VARCHAR(16) NOT NULL,
                "documents" JSONB NOT NULL DEFAULT '[]'::jsonb,
                "notes" TEXT DEFAULT '',
                "status" VARCHAR(32) NOT NULL DEFAULT 'PENDING',
                "rejectionReason" TEXT,
                "reviewedBy" UUID REFERENCES "Users"("id") ON DELETE SET NULL,
                "reviewedAt" TIMESTAMP WITH TIME ZONE,
                "submittedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                "resubmissionCount" INTEGER NOT NULL DEFAULT 0,
                "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                CONSTRAINT "chk_host_verifications_status"
                    CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'))
            );

            CREATE INDEX IF NOT EXISTS "idx_host_verifications_user_id"
                ON "HostVerifications" ("userId");
            CREATE INDEX IF NOT EXISTS "idx_host_verifications_status"
                ON "HostVerifications" ("status");
            `,
            { transaction }
        );
    },

    async down(queryInterface, Sequelize, transaction) {
        await queryInterface.sequelize.query(
            `DROP TABLE IF EXISTS "HostVerifications";`,
            { transaction }
        );
    },
};
