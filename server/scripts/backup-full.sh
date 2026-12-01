#!/usr/bin/env sh
# FR-ADM-03: daily full backup. Cron or PM2 can call this; the app also runs it at 02:00 (M12 job backup-full).
set -e
exec node "$(dirname "$0")/backup.js" full
