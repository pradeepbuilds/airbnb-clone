module.exports = {
    async up(queryInterface, Sequelize, transaction) {
        await queryInterface.sequelize.query(
            `
            CREATE TABLE IF NOT EXISTS "AdminAuditLogs" (
                "id" UUID PRIMARY KEY,
                "adminId" UUID NOT NULL REFERENCES "Users"("id") ON DELETE RESTRICT,
                "action" VARCHAR(80) NOT NULL,
                "targetType" VARCHAR(60) NOT NULL,
                "targetId" VARCHAR(120) NOT NULL,
                "reason" TEXT,
                "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
                "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
            );

            CREATE INDEX IF NOT EXISTS "idx_admin_audit_logs_admin_id"
                ON "AdminAuditLogs" ("adminId");
            CREATE INDEX IF NOT EXISTS "idx_admin_audit_logs_created_at"
                ON "AdminAuditLogs" ("createdAt" DESC);
            `,
            { transaction }
        );
    },

    async down(queryInterface, Sequelize, transaction) {
        await queryInterface.sequelize.query(
            `DROP TABLE IF EXISTS "AdminAuditLogs";`,
            { transaction }
        );
    },
};
