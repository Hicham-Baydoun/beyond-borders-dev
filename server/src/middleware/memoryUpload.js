// File uploads kept in memory until their type is checked (lib/fileType.js), with one set of error messages.
//   router.post('/x', memoryUpload({ field: 'file', maxMb: 10, tooBig: 'A document can be at most 10 MB.' }), handler)
// maxFiles 1 uses multer's single(); more uses array().
const multer = require('multer');
const { badRequest } = require('../lib/errors');

function memoryUpload({ field, maxMb, maxFiles = 1, tooBig, tooMany }) {
  const m = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxMb * 1024 * 1024, files: maxFiles } });
  const upload = maxFiles === 1 ? m.single(field) : m.array(field, maxFiles);
  return (req, res, next) =>
    upload(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') return next(badRequest(tooBig, { [field]: [tooBig] }));
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return next(badRequest(tooMany));
      next(err);
    });
}

module.exports = memoryUpload;
