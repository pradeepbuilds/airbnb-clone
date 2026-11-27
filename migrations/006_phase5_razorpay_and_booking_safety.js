module.exports = {
    async up(queryInterface, Sequelize, transaction) {
        await queryInterface.sequelize.query(
            `
            ALTER TABLE "Bookings"
                ADD COLUMN IF NOT EXISTS "guestName" VARCHAR(160) DEFAULT '',
                ADD COLUMN IF NOT EXISTS "guestEmail" VARCHAR(180) DEFAULT '',
                ADD COLUMN IF NOT EXISTS "guestPhone" VARCHAR(40) DEFAULT '',
                ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP WITH TIME ZONE,
                ADD COLUMN IF NOT EXISTS "cancellationReason" TEXT,
                ADD COLUMN IF NOT EXISTS "refundAmount" INTEGER DEFAULT 0,
                ADD COLUMN IF NOT EXISTS "expiresAt" TIMESTAMP WITH TIME ZONE;

            ALTER TABLE "Bookings"
                ALTER COLUMN "transactionId" DROP NOT NULL;

            ALTER TABLE "Payments"
                ADD COLUMN IF NOT EXISTS "razorpayOrderId" VARCHAR(120),
                ADD COLUMN IF NOT EXISTS "razorpayPaymentId" VARCHAR(120),
                ADD COLUMN IF NOT EXISTS "razorpaySignature" VARCHAR(256),
                ADD COLUMN IF NOT EXISTS "gateway" VARCHAR(40) NOT NULL DEFAULT 'razorpay',
                ADD COLUMN IF NOT EXISTS "failureReason" TEXT,
                ADD COLUMN IF NOT EXISTS "verifiedAt" TIMESTAMP WITH TIME ZONE,
                ADD COLUMN IF NOT EXISTS "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb;

            ALTER TABLE "Payments"
                ALTER COLUMN "transactionId" DROP NOT NULL;

            CREATE UNIQUE INDEX IF NOT EXISTS "idx_payments_rzp_order_unique"
                ON "Payments" ("razorpayOrderId") WHERE "razorpayOrderId" IS NOT NULL;
            CREATE UNIQUE INDEX IF NOT EXISTS "idx_payments_rzp_payment_unique"
                ON "Payments" ("razorpayPaymentId") WHERE "razorpayPaymentId" IS NOT NULL;
            CREATE UNIQUE INDEX IF NOT EXISTS "idx_payments_txn_unique"
                ON "Payments" ("transactionId") WHERE "transactionId" IS NOT NULL;

            CREATE TABLE IF NOT EXISTS "PaymentWebhookEvents" (
                "id" UUID PRIMARY KEY,
                "eventId" VARCHAR(160) NOT NULL UNIQUE,
                "eventType" VARCHAR(80) NOT NULL,
                "razorpayOrderId" VARCHAR(120),
                "razorpayPaymentId" VARCHAR(120),
                "payload" JSONB NOT NULL DEFAULT '{}'::jsonb,
                "processedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
            );

            CREATE OR REPLACE FUNCTION prevent_overlapping_confirmed_bookings()
            RETURNS TRIGGER AS $$
            BEGIN
                IF UPPER(COALESCE(NEW."status", '')) = 'CONFIRMED' THEN
                    IF NEW."checkOut" <= NEW."checkIn" THEN
                        RAISE EXCEPTION 'Check-out date must be after check-in date.';
                    END IF;

                    IF EXISTS (
                        SELECT 1 FROM "Bookings" b
                        WHERE b."listingId" = NEW."listingId"
                          AND b."id" <> NEW."id"
                          AND UPPER(COALESCE(b."status", '')) = 'CONFIRMED'
                          AND b."checkIn" < NEW."checkOut"
                          AND b."checkOut" > NEW."checkIn"
                    ) THEN
                        RAISE EXCEPTION 'Selected dates overlap with an existing confirmed reservation.';
                    END IF;
                END IF;
                RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;

            DROP TRIGGER IF EXISTS "trg_prevent_overlapping_confirmed_bookings" ON "Bookings";
            CREATE TRIGGER "trg_prevent_overlapping_confirmed_bookings"
                BEFORE INSERT OR UPDATE ON "Bookings"
                FOR EACH ROW
                EXECUTE FUNCTION prevent_overlapping_confirmed_bookings();
            `,
            { transaction }
        );
    },

    async down(queryInterface, Sequelize, transaction) {
        await queryInterface.sequelize.query(
            `
            DROP TRIGGER IF EXISTS "trg_prevent_overlapping_confirmed_bookings" ON "Bookings";
            DROP FUNCTION IF EXISTS prevent_overlapping_confirmed_bookings();
            DROP TABLE IF EXISTS "PaymentWebhookEvents";
            DROP INDEX IF EXISTS "idx_payments_txn_unique";
            DROP INDEX IF EXISTS "idx_payments_rzp_payment_unique";
            DROP INDEX IF EXISTS "idx_payments_rzp_order_unique";

            ALTER TABLE "Payments"
                DROP COLUMN IF EXISTS "metadata",
                DROP COLUMN IF EXISTS "verifiedAt",
                DROP COLUMN IF EXISTS "failureReason",
                DROP COLUMN IF EXISTS "gateway",
                DROP COLUMN IF EXISTS "razorpaySignature",
                DROP COLUMN IF EXISTS "razorpayPaymentId",
                DROP COLUMN IF EXISTS "razorpayOrderId";

            ALTER TABLE "Bookings"
                DROP COLUMN IF EXISTS "expiresAt",
                DROP COLUMN IF EXISTS "refundAmount",
                DROP COLUMN IF EXISTS "cancellationReason",
                DROP COLUMN IF EXISTS "cancelledAt",
                DROP COLUMN IF EXISTS "guestPhone",
                DROP COLUMN IF EXISTS "guestEmail",
                DROP COLUMN IF EXISTS "guestName";
            `,
            { transaction }
        );
    },
};
