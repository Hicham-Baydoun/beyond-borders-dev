// PM2 for the pilot server (NFR-REL-01, KAN-78): restarts Node by itself after a crash, and starts it again after
// a reboot (`pm2 startup` + `pm2 save`). Nginx (deploy/nginx.conf) sends traffic to 127.0.0.1:4000.
//
//   cd /srv/beyond-borders && pm2 start deploy/ecosystem.config.js && pm2 save
//   sudo env PATH=$PATH pm2 startup systemd -u bbtms --hp /home/bbtms     (once: start PM2 at boot)
//
// One instance only: the M12 jobs (expire holds, backups...) guard against running twice with an in-memory flag,
// which a second process would not see. Use a Postgres advisory lock before adding instances.
module.exports = {
  apps: [
    {
      name: 'beyond-borders',
      cwd: `${__dirname}/../server`,
      script: 'src/index.js',
      exec_mode: 'fork',
      instances: 1,
      // TC-REL-01-01: after `kill -9`, PM2 starts a new process within about a second.
      autorestart: true,
      restart_delay: 1000,
      // A crash loop (a bad .env, the database unreachable at start) stops after 10 quick restarts instead of
      // spinning forever; `pm2 logs` shows why. A process that ran 30 s counts as started.
      max_restarts: 10,
      min_uptime: '30s',
      // Exponential back-off when it keeps failing: 1 s, 1.5 s, 2.25 s... up to 15 s.
      exp_backoff_restart_delay: 1000,
      // src/index.js finishes running requests and closes the database on SIGTERM; give it its 10 s.
      kill_timeout: 12000,
      max_memory_restart: '400M',
      env: {
        NODE_ENV: 'production',
        PORT: 4000,
      },
      // Secrets stay in server/.env (loaded by the app), never in this file.
      out_file: '/var/log/beyond-borders/out.log',
      error_file: '/var/log/beyond-borders/error.log',
      time: true,
    },
  ],
};
