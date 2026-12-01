const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const prisma = require('../../lib/prisma');
const { handle } = require('../../lib/http');
const env = require('../../config/env');
const { packageDetails } = require('./service');
const { photoFile } = require('../m02-catalog/service');
const { packageMeta, render, sitemap } = require('./previewHtml');

const active = { status: 'ACTIVE', destination: { status: 'ACTIVE' } };

function mountPublicPages(app, dist) {
  const origin = new URL(process.env.RENDER_EXTERNAL_URL || env.CLIENT_URL).origin;
  const template = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  const cache = new Map();
  async function details(value) {
    const id = Number(value);
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) return null;
    // Recheck visibility on every request, including cache hits and after an archive in another process.
    const visible = await prisma.package.findFirst({ where: { id, ...active }, select: { id: true } });
    if (!visible) { cache.delete(id); return null; }
    const hit = cache.get(id);
    if (hit && hit.until > Date.now()) return hit.pkg;
    const pkg = await packageDetails(id);
    if (cache.size >= 256) cache.delete(cache.keys().next().value);
    cache.set(id, { pkg, until: Date.now() + 300000 });
    return pkg;
  }
  app.get('/packages/:id', handle(async (req, res) => {
    if (req.session?.user) return res.set('Cache-Control', 'private, no-store').send(template);
    const pkg = await details(req.params.id);
    if (!pkg) return res.status(404).set('Cache-Control', 'no-store').send(template);
    res.set('Cache-Control', 'private, no-cache').send(render(template, packageMeta(pkg, origin)));
  }));
  app.get('/share-images/packages/:id.jpg', handle(async (req, res) => {
    const pkg = await details(req.params.id);
    if (!pkg) return res.sendStatus(404);
    const file = pkg.photos.length ? await photoFile(pkg.photos[0].id) : path.join(dist, 'brand', 'beyond-borders-logo.png');
    const decoder = path.extname(file).toLowerCase() === '.png' ? 'png:' : 'jpeg:';
    const { stdout } = await execFile(process.platform === 'win32' ? 'magick' : 'convert', [
      '-limit', 'thread', '1', '-limit', 'memory', '64MiB', '-limit', 'map', '64MiB', '-limit', 'disk', '0',
      decoder + file, '-auto-orient', '-thumbnail', '1200x630^', '-gravity', 'center', '-extent', '1200x630',
      '-background', 'white', '-alpha', 'remove', '-strip', '-quality', '82', 'jpeg:-',
    ], { encoding: 'buffer', timeout: 8000, maxBuffer: 4 * 1024 * 1024 });
    res.type('jpeg').set('Cache-Control', 'public, max-age=300').send(stdout);
  }));
  app.get('/search', (req, res, next) => {
    if (req.session?.user) return next();
    const destination = typeof req.query.destination === 'string' ? req.query.destination.trim().slice(0, 80) : '';
    const url = new URL('/search', origin);
    if (destination) url.searchParams.set('destination', destination);
    res.set('Cache-Control', 'private, no-cache').send(render(template, {
      title: (destination ? 'Trips to ' + destination : 'Find a trip') + ' | Beyond Borders',
      description: 'Explore packages, compare prices and find upcoming departures' + (destination ? ' for ' + destination : '') + '.',
      url: url.href, image: origin + '/brand/beyond-borders-logo.png',
    }));
  });
  app.get('/sitemap.xml', handle(async (_req, res) => {
    const [packages, destinations] = await Promise.all([
      prisma.package.findMany({ where: active, select: { id: true }, orderBy: { id: 'asc' } }),
      prisma.destination.findMany({ where: { status: 'ACTIVE' }, select: { name: true }, orderBy: { name: 'asc' } }),
    ]);
    const urls = new Set([origin + '/search', ...packages.map(p => origin + '/packages/' + p.id)]);
    for (const d of destinations) {
      const url = new URL('/search', origin);
      url.searchParams.set('destination', d.name);
      urls.add(url.href);
    }
    res.type('application/xml').set('Cache-Control', 'no-cache').send(sitemap([...urls]));
  }));
  app.get('/robots.txt', (_req, res) => res.type('text').send(
    ['User-agent: *', ...['/admin', '/agent', '/bookings', '/my-bookings', '/pay'].map(p => 'Disallow: ' + p), 'Sitemap: ' + origin + '/sitemap.xml', ''].join('\n')
  ));
}

module.exports = { mountPublicPages };
