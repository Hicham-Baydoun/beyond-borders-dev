#!/usr/bin/env sh
# FR-ADM-03: hourly backup (a complete pg_dump each hour; see docs/operations/backups.md). M12 job backup-hourly.
set -e
exec node "$(dirname "$0")/backup.js" hourly
