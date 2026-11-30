#!/usr/bin/env sh
# NFR-REL-02: delete backups older than 30 days (never the newest full one). The app also runs it at 02:30
# (M12 job backup-cleanup).
set -e
exec node "$(dirname "$0")/retention.js" cleanup
