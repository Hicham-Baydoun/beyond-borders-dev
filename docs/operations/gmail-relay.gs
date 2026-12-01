// Beyond Borders mail relay: a Google Apps Script web app that sends the site's emails from this Gmail account.
// The live site posts each email here over HTTPS (Render's free plan blocks the usual mail ports).
// Setup: docs/operations/email.md, "Option 1". Gmail lets a script send to 100 recipients a day.
//
// Request (POST, JSON): { secret, to, subject, text, html, name, attachments: [{ filename, contentType, base64 }] }
// Reply (JSON): { ok: true } or { ok: false, error }

// The same value as MAIL_RELAY_SECRET on the site. Anyone who has both the link and this value can send email from
// this account, so keep it out of the repository.
const SECRET = 'PASTE-THE-SECRET-HERE';

function doPost(e) {
  let mail;
  try {
    mail = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply({ ok: false, error: 'The request is not JSON.' });
  }
  // Never send with the sample value: it is public in the repository.
  if (SECRET === 'PASTE-THE-SECRET-HERE' || SECRET.length < 16) return reply({ ok: false, error: 'Set SECRET in the script to a long random value first.' });
  if (mail.secret !== SECRET) return reply({ ok: false, error: 'Wrong secret: MAIL_RELAY_SECRET differs from SECRET in the script.' });
  try {
    const options = { name: mail.name || 'Beyond Borders' };
    if (mail.html) options.htmlBody = mail.html;
    if (mail.attachments && mail.attachments.length) {
      options.attachments = mail.attachments.map((a) =>
        Utilities.newBlob(Utilities.base64Decode(a.base64), a.contentType || 'application/octet-stream', a.filename),
      );
    }
    MailApp.sendEmail(mail.to, mail.subject, mail.text || '', options);
    return reply({ ok: true });
  } catch (err) {
    // For example "Service invoked too many times for one day: email." once the daily limit is reached.
    return reply({ ok: false, error: String((err && err.message) || err) });
  }
}

// Opening the link in a browser shows that the deployment works. It sends nothing.
function doGet() {
  return ContentService.createTextOutput('Beyond Borders mail relay is running.');
}

function reply(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
