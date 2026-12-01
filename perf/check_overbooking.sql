-- NFR-PER-01 (KAN-70), TC-PER-01-02: after the mixed load test, no departure may have more places held or
-- confirmed than its total. Run against the LOAD database:
--   psql postgresql://bbtms:...@localhost:5432/bbtms_load -f perf/check_overbooking.sql
-- Pass: "overbooked_departures" is 0.
SELECT count(*) AS overbooked_departures
FROM (
  SELECT d.id
  FROM departure d
  JOIN booking b ON b."departureId" = d.id
  JOIN traveler t ON t."bookingId" = b.id
  WHERE b.status = 'CONFIRMED' OR (b.status = 'PENDING' AND b."holdUntil" > now() AT TIME ZONE 'UTC')
  GROUP BY d.id, d."totalPlaces"
  HAVING count(t.id) > d."totalPlaces"
) over;
