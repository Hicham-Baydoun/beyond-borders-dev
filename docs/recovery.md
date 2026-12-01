# Recovery procedure (NFR-REL-01, KAN-78)

**Target:** after a failure, the system works again **within 4 hours**. With hourly backups (FR-ADM-03), no
more than 1 hour of bookings and payments is lost (NFR-REL-02).

Pick the case that matches what happened.

| What failed | What to do | Time |
| --- | --- | --- |
| The Node process crashed | Nothing: PM2 restarts it (section 1) | seconds |
| The server rebooted | Nothing: PM2 starts at boot (section 1) | about 1 minute |
| The database lost data or is corrupted | Restore the latest backup (section 3, steps 5-6, on the same server) | 15-30 minutes |
| The server is gone (disk, provider, hacked) | Rebuild on a new server (section 3) | 1-2 hours |
| Neon (free host) lost data | Point-in-time restore in the Neon dashboard (`docs/operations/backups.md` section 4) | 15 minutes |

Keep a timer running from the moment the failure is noticed, and write the times in the log at the end.

## 1. Automatic restart (PM2)

`deploy/ecosystem.config.js` runs the app under PM2 with `autorestart`, and `pm2 startup` makes PM2 itself start at
boot. Check:

```bash
pm2 status                      # beyond-borders: online, the restart count, the uptime
pm2 logs beyond-borders --lines 50
```

If PM2 stopped restarting (`errored` after 10 quick restarts), the app cannot start. Read the error in
`pm2 logs`, usually a bad `.env` value or the database not reachable, fix it, then `pm2 restart beyond-borders`.

## 2. What you need before starting

- **SSH access** to a new Ubuntu 22.04 server (2 vCPU, 4 GB RAM, the Appendix A minimum).
- **The secrets** from the team password manager: the `server/.env` values (`DATABASE_URL`, `SESSION_SECRET`,
  `ENCRYPTION_KEY`, SMTP and Stripe keys). **`ENCRYPTION_KEY` must be the same as before**, otherwise stored
  passport numbers cannot be read.
- **The backup storage** (`BACKUP_DIR`): the latest `full/bbtms_full_*.dump` and `hourly/bbtms_hourly_*.dump`.
- **DNS access** for the domain.

## 3. Rebuild on a clean server

### Step 1: system packages (about 10 minutes)

```bash
sudo apt update && sudo apt upgrade -y
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs nginx certbot python3-certbot-nginx postgresql-16 postgresql-client-16 git
sudo npm install -g pm2
sudo adduser --disabled-password --gecos "" bbtms
sudo mkdir -p /srv/beyond-borders /var/log/beyond-borders && sudo chown bbtms: /srv/beyond-borders /var/log/beyond-borders
```

(Skip `postgresql-16` when the database is hosted elsewhere, such as Neon; keep `postgresql-client-16` for
`pg_dump` and `pg_restore`.)

### Step 2: the code (5 minutes)

```bash
sudo -iu bbtms
git clone https://github.com/Hicham-Baydoun/beyond-borders.git /srv/beyond-borders
cd /srv/beyond-borders
git checkout <the release tag that was running>
npm ci --include=dev
npm run build -w client
```

### Step 3: the settings (5 minutes)

```bash
cp server/.env.example server/.env
nano server/.env          # paste the values from the password manager; NODE_ENV=production, ALLOW_CLOCK_CONTROL=false
chmod 600 server/.env
npm run check:safety      # must report no problems
```

### Step 4: the database (5 minutes, local PostgreSQL only)

```bash
sudo -u postgres createuser --pwprompt bbtms
sudo -u postgres createdb --owner=bbtms bbtms
```

### Step 5: restore the data (10-20 minutes)

Use the **newest** file: the latest hourly backup is a complete copy (see `docs/operations/backups.md` section 2),
so one file is enough. Use the latest full backup only when no hourly one is newer.

```bash
ls -t $BACKUP_DIR/hourly | head -3
ls -t $BACKUP_DIR/full | head -3
pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction \
  --dbname="postgresql://bbtms:PASSWORD@localhost:5432/bbtms" $BACKUP_DIR/hourly/bbtms_hourly_YYYY-MM-DD_HH00.dump
```

Check that the newest bookings are there:

```bash
psql "postgresql://bbtms:PASSWORD@localhost:5432/bbtms" -c 'SELECT max("createdAt"), count(*) FROM booking'
```

### Step 6: migrations and start (5 minutes)

```bash
cd server && npx prisma generate && npx prisma migrate deploy && cd ..
pm2 start deploy/ecosystem.config.js && pm2 save
sudo env PATH=$PATH pm2 startup systemd -u bbtms --hp /home/bbtms
curl -s http://127.0.0.1:4000/api/v1/health      # {"status":"ok","database":"up"}
```

`migrate deploy` only applies migrations newer than the backup; it never drops data.

### Step 7: HTTPS and DNS (10-30 minutes, mostly waiting for DNS)

1. Copy `deploy/nginx.conf` as in `docs/operations/https.md` (replace the domain), then
   `sudo nginx -t && sudo systemctl reload nginx`.
2. Point the domain's `A` record at the new server's address. With a short TTL (300 s) this takes minutes.
3. `sudo certbot --nginx -d <domain>`.

### Step 8: check, then tell people (10 minutes)

1. `curl -s https://<domain>/api/v1/health` answers `"database":"up"`, and `http://<domain>` redirects to HTTPS.
2. Smoke check by hand (the Playwright suite runs only against its own local test stack, never a live server):
   open the home page and search; log in as an administrator; open the audit log, the newest bookings, the
   alerts and the email outbox; open one booking's invoice PDF.
3. Turn the backups back on: `BACKUP_DIR` set in `server/.env`, then `pm2 restart beyond-borders`.
4. Card payments made during the outage: Stripe retries its webhooks for 3 days, so they are recorded by
   themselves once the site is back. Check the Stripe dashboard for any failed deliveries.
5. Tell staff what was lost: changes after the restored backup's hour.

## 4. Log of recovery practice runs (TC-REL-01-02)

Run the procedure once per release on the staging server, timed from "server off" to "the smoke check in section 3, step 8 passes".

| Date | Who | Case | Backup restored | Time to working | Notes |
| --- | --- | --- | --- | --- | --- |
| | | | | | |
