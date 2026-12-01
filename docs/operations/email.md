# Email on the live site

Every email the site sends goes through one mail connection ([server/src/lib/mailer.js](../../server/src/lib/mailer.js)):
account confirmation, password links, staff invitations, booking confirmations with the invoice, receipts, refund
notices and departure reminders. Each one waits in the outbox (admins see it at `/admin/emails`) and is tried again
every 10 minutes until it is sent.

Without a mail provider nothing reaches anyone. The log then shows `Email could not be sent` with
`code: 'ESOCKET'` and `reason: 'connect ECONNREFUSED 127.0.0.1:1025'`: the site is still pointing to the
development mail catcher.

## Until there is a mail provider: sign-up without the confirmation email

New customers confirm their email address before they can log in (FR-ACC-02). Without a mail provider that email
never arrives, so nobody could ever log in. Until a provider is set up, the live site runs with
`REQUIRE_EMAIL_CONFIRMATION=false` (Render, **Environment**):

- a new account is active at once, and the customer is logged in straight after signing up;
- an account that was still waiting for its link logs in with its password and becomes active;
- no confirmation email is sent.

The price: anyone can sign up with an email address that is not theirs. Once emails arrive (the steps below), set
`REQUIRE_EMAIL_CONFIRMATION=true` again. Accounts made while it was off stay active: their address was never checked,
so their password links and booking emails go to whatever address was typed at sign-up.

## Render's free plan blocks the usual mail ports

Since 26 September 2025, free Render web services cannot connect to ports 25, 465 and 587
([Render changelog](https://render.com/changelog/free-web-services-will-no-longer-allow-outbound-traffic-to-smtp-ports)).
Gmail only offers 465 and 587, so Gmail works only on a paid instance. Brevo also accepts port 2525, which is not
blocked, so it works on the free plan.

## Option 1, free: Brevo on port 2525

1. Create a free account at [brevo.com](https://www.brevo.com) (about 300 emails a day).
2. **Senders, Domains & Dedicated IPs > Senders > Add a sender**: the address the emails come from, for example the
   agency's Gmail. Brevo emails a 6-digit code to it; enter the code.
3. **SMTP & API > SMTP > Generate a new SMTP key**. Copy the key, and the login shown on the same page (it ends with
   `@smtp-brevo.com`). Use the SMTP key, not an API key.
4. In Render, open the `beyond-borders` service, then **Environment**, and set:

   | Key | Value |
   | --- | --- |
   | `SMTP_HOST` | `smtp-relay.brevo.com` |
   | `SMTP_PORT` | `2525` |
   | `SMTP_USER` | the SMTP login (`...@smtp-brevo.com`), not your own email |
   | `SMTP_PASS` | the SMTP key |
   | `MAIL_FROM` | `Beyond Borders <the sender from step 2>` |
   | `REQUIRE_EMAIL_CONFIRMATION` | `true` (new customers confirm their email again) |

   Save. Render redeploys in a few minutes.
5. Test: create an account on the live site. The confirmation arrives within a minute; the first time, also look in
   Spam. A sender on the agency's own domain (verified in Brevo) reaches the inbox more reliably than a Gmail address.

## Option 2: Gmail, on a paid Render instance ($7 a month)

1. On the Google account, turn on 2-Step Verification, then create an app password at
   [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).
2. In Render, change the instance type to Starter, then set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`,
   `SMTP_USER=` the Gmail address, `SMTP_PASS=` the 16-character app password,
   `MAIL_FROM=Beyond Borders <the Gmail address>` and `REQUIRE_EMAIL_CONFIRMATION=true`.

A paid instance also never sleeps. On the free plan,
[.github/workflows/keep-awake.yml](../../.github/workflows/keep-awake.yml) pings the site every 5 minutes for the
same effect.

## When an email still does not arrive

In Render, open **Logs** and search for `Email could not be sent`. The `reason` says what to fix:

| Reason | Fix |
| --- | --- |
| `connect ECONNREFUSED 127.0.0.1:1025` | No provider is set: do the steps above. |
| `Connection timeout` | The port is blocked: on the free plan use 2525. |
| `Invalid login` | Wrong `SMTP_USER` or `SMTP_PASS`: copy them again from the provider. |
| a refusal that mentions the sender | `MAIL_FROM` is not a verified sender: verify it with the provider. |

Emails that failed while the provider was missing are tried again on their own, every 10 minutes. Account links stop being retried when the link expires; the customer can press "Send a new link" on the
login or sign-up page.

`npm run check:safety -w server` warns when production still uses `localhost` or a `.test` sender, or skips the
confirmation email. It fails when only one of `SMTP_USER` and `SMTP_PASS` is set, and when new customers must confirm
their email but there is no mail provider.

## Development

Mailpit catches every email on your machine: run `mailpit` and open the inbox at http://localhost:8025. It needs no
login, so leave `SMTP_USER` and `SMTP_PASS` empty.
