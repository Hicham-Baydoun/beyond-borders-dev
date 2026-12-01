const assert = require('node:assert/strict');
const check = global.test || require('node:test');
const { packageMeta, render, sitemap } = require('../previewHtml');

check('the public HTML contains a canonical price, social previews and safe JSON-LD', () => {
  const pkg = { id: 3, title: 'Beach $& </script>', description: 'Sea & sand', fromPrice: { pricePerPerson: '650.00' }, currency: 'USD', departures: [{ departureDate: '2027-06-04', returnDate: '2027-06-11' }] };
  const source = '<head><title>Default</title><meta property="og:title" content="Default" /></head><div id="root"></div>';
  const html = render(source, packageMeta(pkg, 'https://travel.example'));
  assert.match(html, /from \$650/);
  assert.equal(html.match(/property="og:title"/g).length, 1);
  assert.match(html, /Beach \$&amp; &lt;\/script&gt;/);
  const trip = JSON.parse(html.match(/application\/ld\+json">([^<]+)<\/script>/)[1]);
  assert.equal(trip.name, pkg.title);
  assert.equal(trip.offers.price, 650);
  assert.equal(trip.subTrip[0].departureTime, '2027-06-04');
  assert.equal(trip.image, 'https://travel.example/share-images/packages/3.jpg');
});

check('sitemap URLs are XML escaped', () => {
  assert.match(sitemap(['https://travel.example/search?a=1&b=2']), /a=1&amp;b=2/);
});
