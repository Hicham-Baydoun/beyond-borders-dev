// What a file really is, from its first bytes (never from its name or the browser's type), for every upload:
// destination photos (FR-CAT-01) and travel documents (FR-DOC-01). A renamed .exe is refused (TC-DOC-01-03).
const SIGNATURES = {
  pdf: { ext: '.pdf', mime: 'application/pdf', test: (b) => b.length > 4 && b.subarray(0, 5).toString('latin1') === '%PDF-' },
  jpg: { ext: '.jpg', mime: 'image/jpeg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  png: { ext: '.png', mime: 'image/png', test: (b) => b.length > 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v) },
};

// { ext, mime } when the buffer is one of the allowed kinds ('pdf' | 'jpg' | 'png'), otherwise null.
function sniffFileType(buffer, allowed) {
  if (!Buffer.isBuffer(buffer)) return null;
  for (const kind of allowed) {
    const sig = SIGNATURES[kind];
    if (sig.test(buffer)) return { ext: sig.ext, mime: sig.mime };
  }
  return null;
}

module.exports = { sniffFileType };
