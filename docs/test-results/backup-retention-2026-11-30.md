# Backup retention and restore drill (NFR-REL-02, KAN-79), 30 November 2026

**Where:** a development laptop (Windows 11, PostgreSQL 16 local server). Source: the local development database
`bbtms`. Restored into the scratch database `bbtms_drill`. Never the shared Neon database.

## Restore drill (by hand)

```
$ sh server/scripts/restore-drill.sh postgresql://bbtms:***@localhost:5432/bbtms_drill
{
  "file": "bbtms_hourly_2026-11-30_2200.dump",
  "restoredAt": "2026-11-30T20:11:46.849Z",
  "counts": { "customer": 2, "booking": 0, "traveler": 0, "payment": 0, "review": 0, "audit_log_entry": 0 }
}
real 0m0.568s
```

The counts match the source database (2 customers, no bookings yet on this laptop's development data).

```
$ sh server/scripts/restore-drill.sh "$DATABASE_URL"
Refusing to restore into the database the app uses. Give a scratch database.     (exit code 1)
```

## TC-REL-02-01: only changes after the last hourly backup are lost (automated)

`server/src/ops/__tests__/retention.test.js`, against the test database: rows written at 13:50, 14:20 and 14:55,
the 15:00 hourly backup, then a change at 15:20. After restoring `bbtms_hourly_2027-03-02_1500.dump` into
`bbtms_drill`, the three earlier rows are present and the 15:20 change is not. **Pass.**

## TC-REL-02-02: with 35 days of files, exactly the last 30 days are kept (automated)

Same test file: 35 days x (full + hourly) files dated 25 February to 31 March 2027. The clean-up deletes the 10
files of the 5 oldest days and keeps 2 to 31 March. A second case checks that the newest full backup is kept even
when it is older than 30 days. **Pass.**

```
$ sh server/scripts/backup-cleanup.sh
{ "job": "backup-cleanup", "deleted": [], "kept": 2 }
```

## Still to do on the pilot server

Run the drill against the server's own backups after 24 hours of hourly files, and record it here (also proves
TC-ADM-03-02).
