-- Immutable refund events for historical cash-flow reporting.
-- Apply only through the coordinated release after isolated QA verification.
-- No production migration is authorized by this commit.

CREATE TABLE IF NOT EXISTS "PaymentRefund" (
  "id" TEXT NOT NULL,
  "campusId" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "amount" DOUBLE PRECISION NOT NULL,
  "refundedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actorId" TEXT NOT NULL,
  "actorName" TEXT NOT NULL,
  "reason" VARCHAR(300) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentRefund_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PaymentRefund_campusId_fkey"
    FOREIGN KEY ("campusId") REFERENCES "Campus"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PaymentRefund_paymentId_fkey"
    FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PaymentRefund_studentId_fkey"
    FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PaymentRefund_amount_positive" CHECK ("amount" > 0)
);

CREATE INDEX IF NOT EXISTS "PaymentRefund_campusId_refundedAt_idx"
  ON "PaymentRefund"("campusId", "refundedAt");
CREATE INDEX IF NOT EXISTS "PaymentRefund_paymentId_refundedAt_idx"
  ON "PaymentRefund"("paymentId", "refundedAt");
CREATE INDEX IF NOT EXISTS "PaymentRefund_studentId_refundedAt_idx"
  ON "PaymentRefund"("studentId", "refundedAt");

-- Refund events are append-only. Correct mistakes with a compensating event,
-- never by editing or deleting the historical record.
CREATE OR REPLACE FUNCTION prevent_payment_refund_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'PaymentRefund rows are immutable; append a compensating event instead';
END;
$$;

DROP TRIGGER IF EXISTS "PaymentRefund_immutable" ON "PaymentRefund";
CREATE TRIGGER "PaymentRefund_immutable"
  BEFORE UPDATE OR DELETE ON "PaymentRefund"
  FOR EACH ROW EXECUTE FUNCTION prevent_payment_refund_mutation();

ALTER TABLE "PaymentRefund" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentRefund" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "PaymentRefund_tenant_isolation" ON "PaymentRefund";
CREATE POLICY "PaymentRefund_tenant_isolation" ON "PaymentRefund"
  USING ("campusId" = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK ("campusId" = NULLIF(current_setting('app.tenant_id', true), ''));
