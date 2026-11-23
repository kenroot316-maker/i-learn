-- Enforce the current full-refund contract at the database boundary.
-- The API changes Payment.status to REFUNDED before inserting the immutable
-- PaymentRefund event in the same transaction. A partial event would otherwise
-- leave the full receipt excluded from student balances while only part of the
-- cash reversal appears in collections.
CREATE OR REPLACE FUNCTION validate_payment_refund_insert()
RETURNS trigger LANGUAGE plpgsql AS $body$
DECLARE
  receipt RECORD;
BEGIN
  SELECT "campusId", "studentId", "amount", "status"
    INTO receipt
    FROM "Payment"
    WHERE "id" = NEW."paymentId"
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Refund receipt does not exist';
  END IF;
  IF receipt."campusId" <> NEW."campusId" OR receipt."studentId" <> NEW."studentId" THEN
    RAISE EXCEPTION 'Refund tenant/student scope must match its receipt';
  END IF;
  IF receipt."status" <> 'REFUNDED' THEN
    RAISE EXCEPTION 'Receipt must be marked REFUNDED before recording the refund event';
  END IF;
  IF NEW."amount" <= 0 OR ABS(NEW."amount" - receipt."amount") > 0.000001 THEN
    RAISE EXCEPTION 'Refund amount must equal the full receipt amount';
  END IF;
  RETURN NEW;
END;
$body$;
