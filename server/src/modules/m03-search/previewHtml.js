const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (value) => String(value).replace(/[&<>"']/g, (c) => entities[c]);

function packageMeta(pkg, origin) {
  const price = Number(pkg.fromPrice.pricePerPerson);
  const formatted = new Intl.NumberFormat('en-US', { style: 'currency', currency: pkg.currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(price);
  const url = origin + '/packages/' + pkg.id;
  const title = pkg.title + ' | Beyond Borders';
  const description = pkg.title + ' from ' + formatted + '. ' + pkg.description;
  const image = origin + '/share-images/packages/' + pkg.id + '.jpg';
  const trip = {
    '@context': 'https://schema.org', '@type': 'TouristTrip', name: pkg.title,
    description: pkg.description, image, url,
    offers: { '@type': 'Offer', price, priceCurrency: pkg.currency, url },
    subTrip: pkg.departures.slice(0, 5).map(d => ({
      '@type': 'TouristTrip', name: pkg.title, departureTime: d.departureDate, arrivalTime: d.returnDate,
    })),
  };
  return { title, description, image, url, trip };
}

function render(template, { title, description, image, url, trip }) {
  const tags = [
    ['name', 'description', description], ['property', 'og:type', 'website'],
    ['property', 'og:title', title], ['property', 'og:description', description], ['property', 'og:url', url],
    ['property', 'og:image', image], ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'twitter:title', title], ['name', 'twitter:description', description], ['name', 'twitter:image', image],
  ];
  if (trip) tags.push(['property', 'og:image:width', '1200'], ['property', 'og:image:height', '630']);
  const head = [
    '<title>' + escape(title) + '</title>',
    '<link rel="canonical" href="' + escape(url) + '">',
    ...tags.map(([attr, key, value]) => '<meta ' + attr + '="' + key + '" content="' + escape(value) + '">'),
  ];
  if (trip) head.push('<script type="application/ld+json">' + JSON.stringify(trip).replace(/</g, '\\u003c') + '</script>');
  return template.replace(/<title>[^<]*<\/title>|<meta\s+(?:property="og:[^"]+"|name="description")[^>]*>/gi, '')
    .replace('</head>', () => head.join('\n') + '\n</head>')
    .replace('<div id="root"></div>', () => '<div id="root"><h1>' + escape(title) + '</h1><p>' + escape(description) + '</p></div>');
}

function sitemap(urls) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    urls.map(url => '<url><loc>' + escape(url) + '</loc></url>').join('\n') + '</urlset>';
}

module.exports = { packageMeta, render, sitemap };
