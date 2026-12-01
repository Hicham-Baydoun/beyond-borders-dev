#!/usr/bin/env sh
# NFR-REL-02 restore drill: restores the newest backup into a SCRATCH database and prints row counts.
#   sh server/scripts/restore-drill.sh postgresql://bbtms:bbtms@localhost:5432/bbtms_drill [backup file]
# Refuses to restore into the database the app uses (DATABASE_URL). Record the output in docs/test-results/.
set -e
exec node "$(dirname "$0")/retention.js" drill "$@"
