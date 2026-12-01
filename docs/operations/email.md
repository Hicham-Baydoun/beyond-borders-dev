# Email on the live site

Every email the site sends goes through one mail connection ([server/src/lib/mailer.js](../../server/src/lib/mailer.js)):
account confirmation, password links, staff invitations, booking confirmations with the invoice, receipts, refund
notices and departure reminders. Each one waits in the outbox (admins see it at `/admin/emails`) and is tried again
every 10 minutes until it is sent.

Without an email account connected nothing reaches anyone. The log then shows `Email could not be sent` with
`code: 'ESOCKET'` and `reason: 'connect ECONNREFUSED 127.0.0.1:1025'`: the site is still pointing to the
development mail catcher.

## Render's free plan blocks the usual mail ports

Since 26 September 2025, free Render web services cannot connect to ports 25, 465 and 587
([Render changelog](https://render.com/changelog/free-web-services-will-no-longer-allow-outbound-traffic-to-smtp-ports)).
Gmail's mail server only offers 465 and 587. So on the free plan the site sends through the **Gmail relay**: it posts
each email over HTTPS (port 443, not blocked) to a small Google Apps Script in the agency's Google account, and Gmail
sends it from that account.

## Option 1, free: the Gmail relay (what the live site uses)

1. Open [script.google.com](https://script.google.com), signed in with the Gmail account the emails should come from,
   and click **New project**. Rename "Untitled project" to `Beyond Borders mail`.
2. Replace the code with [gmail-relay.gs](gmail-relay.gs). In `SECRET`, put a long random value, for example from
   `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"`. Never commit that value.
3. **Deploy > New deployment**, gear next to "Select type" > **Web app**. **Execute as: Me**, **Who has access:
   Anyone**. **Deploy**.
4. **Authorize access** and pick the account. Google says it has not verified the app (it is your own script):
   **Advanced > Go to Beyond Borders mail (unsafe) > Allow**.
5. Copy the **Web app URL** (it ends with `/exec`). Opening it in a browser shows "Beyond Borders mail relay is running."
6. In Render, open the `beyond-borders` service, then **Environment**, and set:

   | Key | Value |
   | --- | --- |
   | `MAIL_RELAY_URL` | the Web app URL |
   | `MAIL_RELAY_SECRET` | the same value as `SECRET` in the script |

   Save. Render redeploys in a few minutes. The relay is used instead of SMTP; `MAIL_FROM` only gives the sender's
   name ("Beyond Borders"), because Gmail always sends from its own address.
7. Test: on the live site, use **Forgot password?** with your own account. The email arrives within a minute. Every
   email the site sends also appears in the Gmail account's **Sent** folder.
8. If the site ran without email confirmation (`REQUIRE_EMAIL_CONFIRMATION=false`, see below), decide whether new
   customers should confirm their email again: set it to `true`, then test with a new sign-up.

Limits: Gmail lets a script send to 100 recipients a day. After a change to the script, publish it with **Deploy >
Manage deployments > Edit > Version: New version**; the link stays the same.

## Option 2: Gmail over SMTP, on a paid Render instance ($7 a month)

1. On the Google account, turn on 2-Step Verification, then create an app password at
   [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).
2. In Render, change the instance type to Starter, remove `MAIL_RELAY_URL` and `MAIL_RELAY_SECRET`, then set
   `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER=` the Gmail address, `SMTP_PASS=` the 16-character app
   password and `MAIL_FROM=Beyond Borders <the Gmail address>`.

About 500 emails a day. A paid instance also never sleeps. On the free plan,
[.github/workflows/keep-awake.yml](../../.github/workflows/keep-awake.yml) pings the site every 5 minutes for the
same effect.

## Option 3, free: Brevo on port 2525

About 300 emails a day, and port 2525 is not blocked. But Brevo may hold a new account for manual approval before it
sends transactional email, and may ask for a domain of your own
([Brevo help](https://help.brevo.com/hc/en-us/articles/115000188150)).

1. Create an account at [brevo.com](https://www.brevo.com).
2. **Senders, Domains & Dedicated IPs > Senders > Add a sender**: the address the emails come from. Brevo emails a
   6-digit code to it; enter the code.
3. **SMTP & API > SMTP > Generate a new SMTP key**. Copy the key, and the login shown on the same page (it ends with
   `@smtp-brevo.com`). Use the SMTP key, not an API key.
4. In Render, remove `MAIL_RELAY_URL` and `MAIL_RELAY_SECRET`, then set `SMTP_HOST=smtp-relay.brevo.com`,
   `SMTP_PORT=2525`, `SMTP_USER=` the SMTP login (not your own email), `SMTP_PASS=` the SMTP key and
   `MAIL_FROM=Beyond Borders <the sender from step 2>`.

## Without email: sign-up without the confirmation email

New customers confirm their email address before they can log in (FR-ACC-02). Without email that link never arrives,
so nobody could ever log in. A site without email runs with `REQUIRE_EMAIL_CONFIRMATION=false` (Render,
**Environment**):

- a new account is active at once, and the customer is logged in straight after signing up;
- an account that was still waiting for its link logs in with its password and becomes active;
- no confirmation email is sent.

The price: anyone can sign up with an email address that is not theirs. Once emails arrive, you can set
`REQUIRE_EMAIL_CONFIRMATION=true` again. Accounts made while it was off stay active: their address was never checked,
so their password links and booking emails go to whatever address was typed at sign-up.

## When an email still does not arrive

In Render, open **Logs** and search for `Email could not be sent`. The `reason` says what to fix:

| Reason | Fix |
| --- | --- |
| `connect ECONNREFUSED 127.0.0.1:1025` | No email account is connected: do one of the options above. |
| `Wrong secret: ...` | `MAIL_RELAY_SECRET` in Render differs from `SECRET` in the script: make them the same. |
| `HTTP 401`, `HTTP 403`, `HTTP 404` or a page of HTML | Wrong relay link, or the deployment is not open to **Anyone**: check **Deploy > Manage deployments**. |
| `Service invoked too many times for one day: email.` | Gmail's daily limit is reached. The outbox tries again; the limit resets after 24 hours. |
| `fetch failed`, `The operation was aborted due to timeout` | Google did not answer. The outbox tries again in 10 minutes. |
| `Connection timeout` | The SMTP port is blocked: on the free plan use the relay or port 2525. |
| `Invalid login` | Wrong `SMTP_USER` or `SMTP_PASS`: copy them again from the provider. |
| a refusal that mentions the sender | `MAIL_FROM` is not a verified sender: verify it with the provider. |

Emails that failed while no email account was connected are tried again on their own, every 10 minutes. Account links
stop being retried when the link expires; the customer can press "Send a new link" on the login or sign-up page.

`npm run check:safety -w server` warns when production has no email account connected, uses a `.test` sender over
SMTP, or skips the confirmation email. It fails when only one of `SMTP_USER` and `SMTP_PASS`, or only one of
`MAIL_RELAY_URL` and `MAIL_RELAY_SECRET`, is set, and when new customers must confirm their email but no email
account is connected.

## Development

Mailpit catches every email on your machine: run `mailpit` and open the inbox at http://localhost:8025. It needs no
login, so leave `SMTP_USER`, `SMTP_PASS`, `MAIL_RELAY_URL` and `MAIL_RELAY_SECRET` empty.
