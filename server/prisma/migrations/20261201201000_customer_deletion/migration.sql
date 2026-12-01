ALTER TABLE customer ADD COLUMN "deletedAt" TIMESTAMP(3);
-- Share the account lock with deletion, including requests authenticated before closure.
CREATE FUNCTION guard_closed_customer_booking() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed_at TIMESTAMP;
BEGIN
  SELECT "deletedAt" INTO closed_at FROM customer WHERE id = NEW."customerId" FOR KEY SHARE;
  IF closed_at IS NOT NULL THEN RAISE EXCEPTION 'Customer account is closed'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER booking_open_customer BEFORE INSERT OR UPDATE OF "customerId" ON booking
FOR EACH ROW EXECUTE FUNCTION guard_closed_customer_booking();
