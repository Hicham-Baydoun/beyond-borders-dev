# Database backups (FR-ADM-03, KAN-68)

**Target:** a full backup of the database every day and a backup every hour, so no more than **1 hour** of
bookings and payments is lost after a failure (NFR-REL-02). Backups are kept for **30 days** (clean-up: KAN-79).

## 1. What runs, and when

| Job (M12) | When (agency time) | Command by hand | File |
| --- | --- | --- | --- |
| `backup-full` | every day at 02:00 | `sh server/scripts/backup-full.sh` | `full/bbtms_full_YYYY-MM-DD.dump` |
| `backup-hourly` | every hour, on the hour | `sh server/scripts/backup-incremental.sh` | `hourly/bbtms_hourly_YYYY-MM-DD_HH00.dump` |

- Both are `pg_dump --format=custom --no-owner --no-privileges`. A file is written under a `.partial` name and renamed
  only when complete, so a crash never leaves a file that looks finished.
- Each run is logged by M12: start, end, status, file name and size in bytes
  (`[job] backup-full done in 310 ms { file, bytes, startedAt, finishedAt }`). A failed run logs `failed` with
  pg_dump's error.
- The password is passed through `PGPASSWORD`, never on the command line (where `ps` would show it).
- Without `BACKUP_DIR` the jobs make no backup and log `skipped` with the reason (development laptops).

## 2. The hourly option we chose

The ticket offers WAL archiving (pgBackRest / WAL-G) or a lighter hourly `pg_dump`. **We chose the hourly
`pg_dump`, and each hourly file is a complete dump** rather than only the rows changed since the last run:

- At our size (under 1 MB today, a few MB with a year of bookings) a complete dump takes well under a second.
- A restore needs **one file**: the latest hourly dump. Nothing has to be replayed in order.
- The recovery point is the last full hour, which is what NFR-REL-02 asks.

**Upgrade path** if the database grows past a few hundred MB: switch the hourly job to WAL-G
(`archive_mode=on`, `archive_command='wal-g wal-push %p'`) and keep the daily full backup as the base backup.

## 3. Where the files go

`BACKUP_DIR` in `server/.env` must point to storage **separate from the app server** (SRS Section 5.6): a second
disk, or a mounted S3-compatible bucket (for example Backblaze B2 or Cloudflare R2 with `rclone mount`).

```
BACKUP_DIR=/mnt/backups/bbtms
PG_BIN=            # only when pg_dump is not on PATH (Windows: C:\Program Files\PostgreSQL\16\bin)
```

`pg_dump` and `pg_restore` must be the **same major version as the server** (`apt install postgresql-client-16` for
PostgreSQL 16). A newer pg_dump can read an older server, but its files hold settings the older server refuses on
restore (for example `transaction_timeout` from version 17).

## 4. On Neon (development and the course demo)

Neon keeps the database's history continuously and can restore it to any moment inside the history window
(point-in-time restore). That is our hourly recovery point on Neon; the window is set in the Neon dashboard
(**Settings > Storage > History retention**, 1 day on the free plan, up to 30 days on paid plans).

- **Restore on Neon:** Dashboard > Branches > *main* > **Restore** > choose the time > restore into a new branch,
  check it, then make it the primary branch.
- The daily and hourly `pg_dump` files above can also be taken from Neon (set `BACKUP_DIR` on the server that runs
  the app), which gives copies outside Neon.

## 5. Checking a backup

```bash
pg_restore --list /mnt/backups/bbtms/full/bbtms_full_2027-03-02.dump | grep "TABLE DATA"
```

Every BBTMS table must be listed (TC-ADM-03-01). Restoring a server from scratch is described in
`docs/recovery.md` (KAN-78).

## 6. Keeping 30 days (NFR-REL-02, KAN-79)

The M12 job `backup-cleanup` runs every day at 02:30, after the full backup (by hand: `sh server/scripts/backup-cleanup.sh`):

- It deletes `bbtms_full_*` and `bbtms_hourly_*` files **dated more than 30 days ago**, using the date in the file
  name (the agency day the backup was made), not the file's modified time, which copies and syncs change.
- It **never deletes the newest full backup**, even when it is older than 30 days (for example after the backups
  stopped for a while).
- Other files in the folders are left alone. Each deleted file is logged:
  `[backup-cleanup] deleted bbtms_full_2027-02-01.dump`.

## 7. Restore drill

Restores the newest backup (or a given file) into a **scratch** database and counts the main tables:

```bash
createdb bbtms_drill                    # once
sh server/scripts/restore-drill.sh postgresql://bbtms:PASSWORD@localhost:5432/bbtms_drill
sh server/scripts/restore-drill.sh postgresql://bbtms:PASSWORD@localhost:5432/bbtms_drill \
   /mnt/backups/bbtms/hourly/bbtms_hourly_2027-03-02_1500.dump
```

It refuses to restore into the database the app uses (`DATABASE_URL`). Run it after each release, and record the
output in `docs/test-results/`.
