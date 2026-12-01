const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const { z } = require('zod');
const validate = require('../../middleware/validate');
const { handle } = require('../../lib/http');
const env = require('../../config/env');
const { packageDetails } = require('./service');
const { photoFile, visiblePackage, publicListings } = require('../m02-catalog/service');
const { packageMeta, render, sitemap } = require('./previewHtml');

const idRoute = validate({ params: z.object({ id: z.coerce.number().int().min(1).max(2147483647) }) });
const searchRoute = validate({ query: z.object({ destination: z.preprocess(v => typeof v === 'string' ? v.trim().slice(0, 80) : '', z.string()) }) });

// Share images: each picture is cropped once and kept 10 minutes, and only one ImageMagick runs at a time. Starting
// ImageMagick on every request let a burst of requests use up the small server's memory. When ImageMagick is missing
// or fails, the original picture is sent as it is: the preview still shows it, only not cropped to 1200x630.
const SHARE_IMAGE_MS = 600_000;
const MAX_CACHED = 32;
const MAX_WAITING = 3; // crops queued or running; beyond that the original is sent at once
const shareImages = new Map(); // key -> { until, settled, image: Promise<Buffer | null> }
let converting = Promise.resolve();
let waiting = 0;

function crop(file) {
  waiting += 1;
  const decoder = path.extname(file).toLowerCase() === '.png' ? 'png:' : 'jpeg:';
  const run = () =>
    execFile(process.platform === 'win32' ? 'magick' : 'convert', [
      '-limit', 'thread', '1', '-limit', 'memory', '64MiB', '-limit', 'map', '64MiB', '-limit', 'disk', '0',
      decoder + file, '-auto-orient', '-thumbnail', '1200x630^', '-gravity', 'center', '-extent', '1200x630',
      '-background', 'white', '-alpha', 'remove', '-strip', '-quality', '82', 'jpeg:-',
    ], { encoding: 'buffer', timeout: 8000, maxBuffer: 4 * 1024 * 1024 }).then(({ stdout }) => stdout);
  const next = converting.then(run, run);
  converting = next.catch(() => {});
  return next.finally(() => {
    waiting -= 1;
  });
}

// null: send the original picture.
function shareImage(key, file) {
  const hit = shareImages.get(key);
  if (hit && hit.until > Date.now()) return hit.image; // also a crop still running: it is never made twice
  if (waiting >= MAX_WAITING) return Promise.resolve(null); // busy: not cached, so it is cropped later
  const entry = { until: Date.now() + SHARE_IMAGE_MS, settled: false };
  entry.image = crop(file)
    .catch(() => null)
    .finally(() => {
      entry.settled = true;
    });
  // Make room by dropping the oldest finished picture; one still being made is kept.
  if (shareImages.size >= MAX_CACHED) {
    const done = [...shareImages].find(([, e]) => e.settled);
    if (done) shareImages.delete(done[0]);
  }
  if (shareImages.size < MAX_CACHED) shareImages.set(key, entry);
  return entry.image;
}

function mountPublicPages(app, dist) {
  // CLIENT_URL already falls back to Render's own address (RENDER_EXTERNAL_URL), and wins for a custom domain.
  const origin = new URL(env.CLIENT_URL).origin;
  const template = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  const cache = new Map();
  async function details(id) {
    // Recheck visibility on every request, including cache hits and after an archive in another process.
    const visible = await visiblePackage(id);
    if (!visible) { cache.delete(id); return null; }
    const hit = cache.get(id);
    if (hit && hit.until > Date.now()) return hit.pkg;
    const pkg = await packageDetails(id);
    if (cache.size >= 256) cache.delete(cache.keys().next().value);
    cache.set(id, { pkg, until: Date.now() + 300000 });
    return pkg;
  }
  app.get('/packages/:id', idRoute, handle(async (req, res) => {
    if (req.session?.user) return res.set('Cache-Control', 'private, no-store').send(template);
    const pkg = await details(req.params.id);
    if (!pkg) return res.status(404).set('Cache-Control', 'no-store').send(template);
    res.set('Cache-Control', 'private, no-cache').send(render(template, packageMeta(pkg, origin)));
  }));
  app.get('/share-images/packages/:id.jpg', idRoute, handle(async (req, res) => {
    const pkg = await details(req.params.id);
    if (!pkg) return res.sendStatus(404);
    const photo = pkg.photos[0];
    const file = path.resolve(photo ? await photoFile(photo.id) : path.join(dist, 'brand', 'beyond-borders-logo.png'));
    const image = await shareImage(photo ? `photo:${photo.id}` : 'logo', file);
    res.set('Cache-Control', 'public, max-age=300');
    if (image) return res.type('jpeg').send(image);
    res.type(path.extname(file).toLowerCase() === '.png' ? 'png' : 'jpeg').sendFile(file);
  }));
  app.get('/search', searchRoute, (req, res, next) => {
    if (req.session?.user) return next();
    const destination = req.query.destination;
    const url = new URL('/search', origin);
    if (destination) url.searchParams.set('destination', destination);
    res.set('Cache-Control', 'private, no-cache').send(render(template, {
      title: (destination ? 'Trips to ' + destination : 'Find a trip') + ' | Beyond Borders',
      description: 'Explore packages, compare prices and find upcoming departures' + (destination ? ' for ' + destination : '') + '.',
      url: url.href, image: origin + '/brand/beyond-borders-logo.png',
    }));
  });
  app.get('/sitemap.xml', handle(async (_req, res) => {
    const [packages, destinations] = await publicListings();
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
