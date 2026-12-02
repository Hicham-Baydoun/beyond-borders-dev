# WhatsApp booking messages (KAN-117)

Customers who tick the WhatsApp box (on the sign-up page, or under **WhatsApp updates** on their profile) get a
WhatsApp copy of four messages. The email is always sent as well; WhatsApp is an extra.

| Message | Sent when | Template name |
| --- | --- | --- |
| Booking confirmed | the booking is paid or confirmed at the office | `booking_confirmed` |
| Payment link | an agent sends a card payment link | `payment_link` |
| Departure reminder | three days before departure (the daily reminder job) | `departure_reminder` |
| New travel document | staff attach an e-ticket, a voucher or another document | `travel_documents` |

What WhatsApp never gets: passport numbers, dates of birth or files. The messages hold the customer's name, the
booking reference, the trip, dates and a link to the booking page, where the customer logs in to see the rest.

Each message waits in the same outbox as the emails (`/admin/emails`, **WhatsApp** filter) and is tried again every
10 minutes until Meta accepts it, for at most 24 hours (a payment link stops earlier, when its link expires). Then it
shows as Failed. A payment link is wiped from the outbox once sent or given up, as in the email. WhatsApp messages do
not count against `MAIL_DAILY_LIMIT`.

Just before each try, the site reads the customer's choice and phone number again: a customer who opted out, or
whose number changed, gets nothing, even for a message queued earlier. When staff change a customer's phone number,
WhatsApp is turned off for that customer until they tick the box again on their profile (the consent was for the
old number). One exception: a message already on its way to Meta when the customer opts out can still arrive, so
never promise a customer that an opt-out stops a message that very second.

| A failed WhatsApp message says | What to do |
| --- | --- |
| WhatsApp did not accept the message. | The Render log has Meta's reason under `WhatsApp message could not be sent` (a template not approved yet, an expired token...). Fix it, then **Resend**. |
| Not sent: WhatsApp was switched off on the site. | Once it is back on, **Resend** if the message still matters. |
| Not sent: the customer turned WhatsApp updates off. | Nothing: it is the customer's choice, and it cannot be resent. The email was sent. |
| Not sent: the customer has no phone number WhatsApp can use. | Correct the number with the customer; they then tick the box again on their profile. |
| Not sent: the customer's phone number changed after this message was queued. | Nothing: it was written for the old number and is never redirected. It cannot be resent; the email was sent. |
| (a payment link, whatever the reason) | It cannot be resent, as its link is used up: the agent sends a new payment link. |

Nothing is sent until the site has the three settings below **and** the customer has opted in. Without them the
sign-up checkbox and the profile section are hidden.

## 1. A Meta app with WhatsApp

1. Sign in at [business.facebook.com](https://business.facebook.com) with the agency's Facebook account and create a
   business portfolio for Beyond Borders if there is none.
2. At [developers.facebook.com/apps](https://developers.facebook.com/apps), **Create app**, use case **Other**, type
   **Business**, linked to that business portfolio. On the app's page, add the **WhatsApp** product.
3. **WhatsApp > API Setup** shows a free test number. It can only message numbers you add under **To** (your own
   phone, for example): enough to try everything before going live.
4. To message every customer, **Add phone number** on the same page: the agency's number, verified by SMS or call.
   A number already used in the WhatsApp app on a phone must be removed from that app first. Meta reviews the
   display name (Beyond Borders) before the number can send.

## 2. A token that does not expire

The token on the API Setup page expires after 24 hours. For the live site, a token that can only send messages
(the site does nothing else; templates are managed by a person in WhatsApp Manager):

1. **Business settings > Users > System users > Add**, name `beyond-borders-site`, role **Employee** (not Admin).
2. **Assign assets**: the app, and the WhatsApp account with **partial access** (Meta refuses a send, error 200,
   when the system user has no access to the WhatsApp account).
3. **Generate new token**, pick the app, expiry **Never**, permission `whatsapp_business_messaging` only. Copy it: it
   is shown once. Never commit it or paste it in a chat. If Meta refuses sends with a permission error, check first
   that the system user has access to the WhatsApp account (step 2); do not add management permissions to this token.

The **Phone number ID** is on **WhatsApp > API Setup**, under the number you send from. It is a long number made by
Meta, not the phone number itself.

## 3. The four templates

WhatsApp only lets a business start a conversation with a template Meta approved beforehand. In
[WhatsApp Manager](https://business.facebook.com/wa/manage/message-templates/) > **Message templates > Create
template**, create these four, each with:

- category **Utility**;
- the **name** exactly as below;
- language **English** (code `en`; if you pick another one, set `WHATSAPP_TEMPLATE_LANGUAGE` to its code, for
  example `en_US`);
- variables of type **Number** (`{{1}}`, `{{2}}`...), in the order given. The site fills them in that order: a
  template with the variables in another order shows the wrong values.

Meta asks for a sample of each variable; the examples below are fine. Approval usually takes minutes, at most a day.

**`booking_confirmed`**

```text
Hello {{1}}, your booking {{2}} is confirmed: {{3}}. Your invoice is in your email, and your booking is here: {{4}}
Thank you for travelling with Beyond Borders.
```

Samples: `Rana Khoury`, `K7P2QX`, `Istanbul in spring, Sat, Jun 12, 2027 to Wed, Jun 16, 2027`,
`https://beyond-borders.onrender.com/bookings/K7P2QX`

**`payment_link`**

```text
Hello {{1}}, here is the secure link to pay for booking {{2}}. Amount: {{3}}. The link works until {{4}}; after that the places are released.
Pay here: {{5}}
Beyond Borders will never ask for your card details on WhatsApp.
```

Samples: `Rana Khoury`, `K7P2QX`, `$890.00`, `Fri 11 Jun, 10:00`, `https://beyond-borders.onrender.com/pay/abc123`

**`departure_reminder`**

```text
Hello {{1}}, your trip {{2}} leaves on {{3}}. Your booking and travel documents are here: {{4}}
Have a wonderful trip with Beyond Borders.
```

Samples: `Rana Khoury`, `Istanbul in spring`, `Sat, Jun 12, 2027`, `https://beyond-borders.onrender.com/bookings/K7P2QX`

**`travel_documents`**

```text
Hello {{1}}, a new travel document ({{2}}) was added to your booking {{3}}. Log in to download it: {{4}}
Beyond Borders
```

Samples: `Rana Khoury`, `E-ticket`, `K7P2QX`, `https://beyond-borders.onrender.com/bookings/K7P2QX`

Meta refuses a template that starts or ends with a variable, so each one ends with a line of text. The wording can
change, but keep the names, the number of variables and their order.

## 4. Switch it on in Render

Render dashboard > the `beyond-borders` service > **Environment**:

| Setting | Value |
| --- | --- |
| `WHATSAPP_ENABLED` | `true` |
| `WHATSAPP_TOKEN` | the system user's token (step 2) |
| `WHATSAPP_PHONE_NUMBER_ID` | the Phone number ID (step 2) |
| `WHATSAPP_TEMPLATE_LANGUAGE` | only if the templates are not in `en` |

**Save, rebuild and deploy.** Then check:

1. `https://<the site>/api/v1/channels` shows `{"whatsapp":true}`.
2. The sign-up page shows the WhatsApp checkbox. Tick it on a test customer whose phone is a number added under **To**
   (while on the test number), and confirm a booking for them.
3. `/admin/emails` > **WhatsApp** shows the message as Sent, and it arrives on the phone.

`npm run check:safety` warns when `WHATSAPP_ENABLED` is `true` but the token or the phone number ID is missing.

## Phone numbers

WhatsApp needs the number in international form. The site takes the customer's phone from their account: `+961 70
123 456` and `00961 70 123 456` become `96170123456`; a number without a country code (`70 123 456`, `03 123 456`) is
taken as Lebanese. A number that is too short or too long gets no WhatsApp message (the email still goes).

## Cost and rules

Meta charges for each template message delivered; the price depends on the customer's country
([Meta's pricing page](https://developers.facebook.com/docs/whatsapp/pricing)). Meta needs a payment method on the
WhatsApp account before messages go beyond the test number.

Meta's rules require the customer's consent before a business messages them: that is the checkbox, off by default.
A customer who unticks it on their profile gets no more WhatsApp messages. Their messages not sent yet are stopped
too: they show as Failed ("the customer turned WhatsApp updates off") and cannot be resent.

## Switching it off

Set `WHATSAPP_ENABLED` to `false` (or remove the token) and redeploy. Nothing more is sent, the checkbox disappears,
and the customers' choices are kept for when it is switched back on. A waiting message fails ("WhatsApp was switched
off on the site") only when its next try comes while WhatsApp is off; if it is back on before that, the message is
simply sent at its next try. Only the failed ones need an admin's Resend once it is back on (except payment links,
which the agent sends again).
