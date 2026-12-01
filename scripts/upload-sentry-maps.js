const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assets = path.resolve(__dirname, '../client/dist/assets');
const maps = fs.readdirSync(assets).filter(f => f.endsWith('.map'));
if (maps.length) {
  try {
    const release = process.env.RENDER_GIT_COMMIT || process.env.SENTRY_RELEASE;
    if (!/^[a-f\d]{7,64}$/i.test(release || '')) throw new Error('Configure a git commit as SENTRY_RELEASE.');
    execFileSync('npx', ['--yes', '--package=@sentry/cli@2.50.2', 'sentry-cli', 'sourcemaps', 'upload', '--release', release, '--url-prefix', '~/assets', assets], { stdio: 'inherit' });
  } finally {
    for (const file of maps) fs.unlinkSync(path.join(assets, file));
  }
}
