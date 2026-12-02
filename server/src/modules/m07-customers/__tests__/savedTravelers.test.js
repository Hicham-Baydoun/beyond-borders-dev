// ENH-07 (KAN-112): saved travelers in the customer account. Profile page, booking form ("Choose saved travelers",
// "Save these travelers for next time"), staff view and phone bookings, account deletion and the passport reminder.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { decrypt } = require('../../../lib/crypto');
const notifications = require('../../m08-notification/service');
const { addMonths } = require('../savedTravelers');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m07saved');

const person = (fullName, over = {}) => ({ fullName, dateOfBirth: '1988-04-12', passportNo: 'LR 1048372', passportExpiry: '2031-05-20', ...over });
// What the booking form sends for a traveler chosen from the saved ones: the details it shows, no passport number.
const picked = (t) => ({ fullName: t.fullName, dateOfBirth: t.dateOfBirth, passportExpiry: t.passportExpiry, passportNo: '', savedTravelerId: t.id });

let trip;
let rana;
let asRana;
let asAgent;
// A fixed day, so the passport dates below stay in the future whenever the tests run.
const TODAY = new Date('2026-12-02T09:00:00Z');
beforeAll(async () => {
  clock.setNow(TODAY);
  await f.cleanup();
  trip = await f.trip({ name: 'Petra', departures: [['2027-06-12', '2027-06-16']] });
  rana = await f.customer({ fullName: 'Rana Saved' });
  asRana = await f.loggedIn(app, rana);
  asAgent = await f.loggedIn(app, await f.staff('AGENT'));
});
beforeEach(() => clock.setNow(TODAY));
afterEach(() => clock.reset());
afterAll(async () => {
  await prisma.emailMessage.deleteMany({ where: { recipient: { endsWith: f.domain } } });
  await f.cleanup();
  await prisma.$disconnect();
});

const save = (as, t) => as.post('/api/v1/profile/travelers').send(t);
const mine = async (as) => (await as.get('/api/v1/profile/travelers').expect(200)).body.travelers;
const book = (as, travelers, over = {}) => as.post('/api/v1/bookings').send({ departureId: trip.departure.id, travelers, ...over });
const bookingTravelers = (reference) =>
  prisma.traveler.findMany({ where: { booking: { reference } }, orderBy: { id: 'asc' } });

describe('ENH-07 saved travelers', () => {
  let family;
  test('TC-ENH-07-01: a customer saves travelers; the API shows only the last 3 passport characters, the table holds them encrypted', async () => {
    const added = [];
    for (const t of [person('Rana Saved'), person('Karim Saved', { dateOfBirth: '1986-09-30', passportNo: 'RL7730415' }), person('Lea Saved', { dateOfBirth: '2016-02-14', passportNo: 'RL7730999' })]) {
      const r = await save(asRana, t).expect(201);
      added.push(r.body.traveler);
    }
    expect(added[0]).toMatchObject({ fullName: 'Rana Saved', dateOfBirth: '1988-04-12', passportExpiry: '2031-05-20', passportNo: '**372', passportMasked: true });
    family = await mine(asRana);
    expect(family.map((t) => t.fullName)).toEqual(['Karim Saved', 'Lea Saved', 'Rana Saved']);
    const text = JSON.stringify(family);
    expect(text).not.toContain('1048372');
    expect(text).not.toContain('passportNoEncrypted');

    // The raw column: never the number in clear; it decrypts to the normalized number.
    const row = await prisma.savedTraveler.findUnique({ where: { id: added[0].id } });
    expect(row.passportNoEncrypted).not.toContain('1048372');
    expect(row.passportNoEncrypted.split('.')).toHaveLength(3); // iv.tag.data (AES-256-GCM)
    expect(decrypt(row.passportNoEncrypted)).toBe('LR1048372');
    expect(row.passportLast3).toBe('372');
  });

  test('TC-ENH-07-02: the 3 saved travelers fill the booking in one go, without typing a passport, and the booking passes FR-BKG-02', async () => {
    const r = await book(asRana, family.map(picked)).expect(201);
    const rows = await bookingTravelers(r.body.booking.reference);
    expect(rows.map((t) => [t.fullName, decrypt(t.passportNoEncrypted)])).toEqual([
      ['Karim Saved', 'RL7730415'],
      ['Lea Saved', 'RL7730999'],
      ['Rana Saved', 'LR1048372'],
    ]);
    // The booking keeps its own copies: none of its rows is a saved traveler's.
    const saved = await prisma.savedTraveler.findMany({ where: { customerId: rana.id } });
    expect(rows.map((t) => t.passportNoEncrypted)).not.toEqual(expect.arrayContaining(saved.map((s) => s.passportNoEncrypted)));
  });

  test('TC-ENH-07-03: a saved passport that ends before the return date is refused like a typed one (FR-BKG-02)', async () => {
    const short = (await save(asRana, person('Omar Saved', { passportExpiry: '2027-06-15' })).expect(201)).body.traveler;
    const r = await book(asRana, [picked(short)]).expect(400);
    expect(r.body.details['travelers.0.passportExpiry'][0]).toMatch(/expires before the return date/);
    await asRana.delete(`/api/v1/profile/travelers/${short.id}`).expect(204);
  });

  test('TC-ENH-07-04: editing a saved traveler never changes a booking already made', async () => {
    const rana1 = family.find((t) => t.fullName === 'Rana Saved');
    const r = await book(asRana, [picked(rana1)]).expect(201);
    const before = await bookingTravelers(r.body.booking.reference);

    const edited = await asRana
      .patch(`/api/v1/profile/travelers/${rana1.id}`)
      .send({ ...rana1, fullName: 'Rana Saved-Haddad', passportNo: 'NP5550001', passportExpiry: '2036-01-01' })
      .expect(200);
    expect(edited.body.traveler).toMatchObject({ fullName: 'Rana Saved-Haddad', passportNo: '**001', passportExpiry: '2036-01-01' });

    const after = await bookingTravelers(r.body.booking.reference);
    expect(after).toEqual(before);
    expect(decrypt(after[0].passportNoEncrypted)).toBe('LR1048372');

    // An empty passport number keeps the saved one.
    const kept = await asRana.patch(`/api/v1/profile/travelers/${rana1.id}`).send({ ...edited.body.traveler, passportNo: '' }).expect(200);
    expect(kept.body.traveler.passportNo).toBe('**001');
    family = await mine(asRana);
  });

  test('TC-ENH-07-05: "Save these travelers for next time" adds new travelers and updates the ones already saved, never twice', async () => {
    const karim = family.find((t) => t.fullName === 'Karim Saved');
    const r = await book(asRana, [{ ...picked(karim), passportNo: 'RL9990002', passportExpiry: '2035-03-03' }, person('Nour Saved', { passportNo: 'NS1230004' })], { saveTravelers: true }).expect(201);
    expect(r.body.booking.savedTravelers).toEqual({ saved: 2, notSaved: 0 });
    // The same person typed again (same name and date of birth) updates the saved one.
    await book(asRana, [person(' NOUR SAVED ', { passportNo: 'NS1230005' })], { saveTravelers: true }).expect(201);

    const list = await mine(asRana);
    expect(list.map((t) => [t.fullName, t.passportNo])).toEqual([
      ['Karim Saved', '**002'],
      ['Lea Saved', '**999'],
      ['NOUR SAVED', '**005'],
      ['Rana Saved-Haddad', '**001'],
    ]);
    expect(list.find((t) => t.fullName === 'Karim Saved').passportExpiry).toBe('2035-03-03');
    family = list;
  });

  test('TC-ENH-07-06: nobody sees, edits, deletes or books with another customer\'s saved travelers', async () => {
    const mona = await f.customer({ fullName: 'Mona Other' });
    const asMona = await f.loggedIn(app, mona);
    const theirs = family[0];
    expect(await mine(asMona)).toEqual([]);
    await asMona.patch(`/api/v1/profile/travelers/${theirs.id}`).send({ ...person('Taken'), passportNo: '' }).expect(404);
    await asMona.delete(`/api/v1/profile/travelers/${theirs.id}`).expect(404);
    const r = await book(asMona, [picked(theirs)]).expect(400);
    expect(r.body.details['travelers.0.passportNo'][0]).toMatch(/no longer in the account/);
    expect(await prisma.booking.count({ where: { customerId: mona.id } })).toBe(0);
    // Only customers have a profile; only staff open a customer's record.
    await asAgent.get('/api/v1/profile/travelers').expect(403);
    await asMona.get(`/api/v1/customers/${rana.id}/saved-travelers`).expect(403);
    expect(await prisma.savedTraveler.count({ where: { id: theirs.id, customerId: rana.id } })).toBe(1);
  });

  test('TC-ENH-07-07: an agent sees the customer\'s saved travelers (full passports, as on bookings) and books with them by phone', async () => {
    const r = await asAgent.get(`/api/v1/customers/${rana.id}/saved-travelers`).expect(200);
    expect(r.body.travelers.find((t) => t.fullName === 'Lea Saved')).toMatchObject({ passportNo: 'RL7730999', passportMasked: false });
    await asAgent.get('/api/v1/customers/999999999/saved-travelers').expect(404);
    // Same branch rule as the customer record: another branch's agent finds no such customer.
    const elsewhere = await f.branch(`Elsewhere ${f.label}`);
    const asOtherAgent = await f.loggedIn(app, await f.staff('AGENT', { branchId: elsewhere.id }));
    await asOtherAgent.get(`/api/v1/customers/${rana.id}/saved-travelers`).expect(404);

    const lea = family.find((t) => t.fullName === 'Lea Saved');
    const b = await asAgent.post('/api/v1/bookings').send({ customerId: rana.id, departureId: trip.departure.id, travelers: [picked(lea)] }).expect(201);
    const [row] = await bookingTravelers(b.body.booking.reference);
    expect(decrypt(row.passportNoEncrypted)).toBe('RL7730999');

    // Another customer's saved traveler can't be used for this one.
    const other = await f.customer();
    await asAgent.post('/api/v1/bookings').send({ customerId: other.id, departureId: trip.departure.id, travelers: [picked(lea)] }).expect(400);
  });

  test('TC-ENH-07-08: a full account (20 saved travelers) says so; a booking still goes through and says how many were not saved', async () => {
    const full = await f.customer({ fullName: 'Full Account' });
    const asFull = await f.loggedIn(app, full);
    const now = new Date();
    await prisma.savedTraveler.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({
        customerId: full.id,
        fullName: `Person ${i}`,
        dateOfBirth: new Date('1990-01-01T00:00:00Z'),
        passportNoEncrypted: 'x.y.z',
        passportLast3: '000',
        passportExpiry: new Date('2031-01-01T00:00:00Z'),
        createdAt: now,
        updatedAt: now,
      })),
    });
    const r = await save(asFull, person('One Too Many')).expect(409);
    expect(r.body.error).toMatch(/at most 20 saved travelers/);
    const b = await book(asFull, [person('Also Too Many')], { saveTravelers: true }).expect(201);
    expect(b.body.booking.savedTravelers).toEqual({ saved: 0, notSaved: 1 });
    expect(b.body.message).toMatch(/1 traveler was not saved for next time/);
  });

  test('TC-ENH-07-09: the date of birth can\'t be in the future and an expired passport is not saved', async () => {
    const r = await save(asRana, person('Future Baby', { dateOfBirth: '2099-01-01' })).expect(400);
    expect(r.body.details.dateOfBirth[0]).toMatch(/future/);
    await save(asRana, person('Old Passport', { passportExpiry: '2020-01-01' })).expect(400);
    await save(asRana, person('No Passport', { passportNo: '' })).expect(400);
  });

  test('TC-ENH-07-10: the data export lists the saved travelers with masked passports', async () => {
    const r = await asRana.get('/api/v1/profile/export?format=json').expect(200);
    expect(r.body.savedTravelers.map((t) => t.passportNo)).toEqual(['**002', '**999', '**005', '**001']);
    expect(r.text).not.toContain('passportNoEncrypted');
    await asRana.get('/api/v1/profile/export?format=pdf').expect(200);
  });
});

describe('ENH-07 passport reminder (M12 "passport-reminders")', () => {
  test('6 months: a date 6 months later, the 31st becoming the last day of the month', () => {
    expect(addMonths('2026-12-02', 6)).toBe('2027-06-02');
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2027-08-31', 6)).toBe('2028-02-29');
  });

  test('TC-ENH-07-11: one email 6 months before a saved passport expires, never twice; a new passport gets its own', async () => {
    const sami = await f.customer({ fullName: 'Sami Reminder' });
    const asSami = await f.loggedIn(app, sami);
    const soon = (await save(asSami, person('Sami Reminder', { passportNo: 'SR1110333', passportExpiry: '2027-05-01' })).expect(201)).body.traveler;
    await save(asSami, person('Later Passport', { passportExpiry: '2028-03-01' })).expect(201);
    const emailsFor = () => prisma.emailMessage.findMany({ where: { recipient: sami.email }, orderBy: { id: 'asc' } });

    clock.setNow(new Date('2026-10-31T06:00:00Z')); // 2027-05-01 is 6 months and a day away: not yet
    await notifications.sendPassportReminders();
    expect(await emailsFor()).toHaveLength(0);

    clock.setNow(new Date('2026-11-01T06:00:00Z'));
    await notifications.sendPassportReminders();
    await notifications.sendPassportReminders(); // the job runs twice the same day
    clock.setNow(new Date('2026-11-02T06:00:00Z'));
    await notifications.sendPassportReminders(); // and again the next day
    let sent = await emailsFor();
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe("Sami Reminder's passport expires on Sat, May 1, 2027");
    expect(sent[0].bodyText).toContain('ending in 333');
    expect(sent[0].bodyText).not.toContain('SR1110333');
    expect(sent[0].bodyText).toContain('/profile#saved-travelers');

    // Typing the same passport again sends nothing new; a renewed passport (new expiry) gets its own reminder later.
    await asSami.patch(`/api/v1/profile/travelers/${soon.id}`).send({ ...soon, passportNo: 'SR1110333' }).expect(200);
    await notifications.sendPassportReminders();
    expect(await emailsFor()).toHaveLength(1);
    await asSami.patch(`/api/v1/profile/travelers/${soon.id}`).send({ ...soon, passportNo: 'SR2220444', passportExpiry: '2027-04-30' }).expect(200);
    await notifications.sendPassportReminders();
    sent = await emailsFor();
    expect(sent).toHaveLength(2);
    expect(sent[1].bodyText).toContain('ending in 444');

    // Renewed again with the same last 3 characters and the same expiry (CodeRabbit, PR #86): still its own reminder.
    clock.setNow(new Date('2026-11-02T06:05:00Z')); // a later edit (within the session's 30 idle minutes)
    await asSami.patch(`/api/v1/profile/travelers/${soon.id}`).send({ ...soon, passportNo: 'SR3330444', passportExpiry: '2027-04-30' }).expect(200);
    await notifications.sendPassportReminders();
    await notifications.sendPassportReminders();
    expect(await emailsFor()).toHaveLength(3);
  });

  test('a passport renewed while its reminder is being sent is not marked as reminded: its own reminder still goes', async () => {
    const customers = require('../service');
    const zoe = await f.customer({ fullName: 'Zoe Race' });
    const asZoe = await f.loggedIn(app, zoe);
    const t = (await save(asZoe, person('Zoe Race', { passportNo: 'ZR1110555', passportExpiry: '2027-03-01' })).expect(201)).body.traveler;
    const seen = (await customers.passportsToRemind()).find((p) => p.id === t.id); // the job reads it...
    clock.setNow(new Date('2026-12-02T09:05:00Z'));
    await asZoe.patch(`/api/v1/profile/travelers/${t.id}`).send({ ...t, passportNo: 'ZR2220666', passportExpiry: '2027-04-01' }).expect(200); // ...the customer renews it...
    await customers.markPassportReminded(seen); // ...and the job marks what it read
    expect((await prisma.savedTraveler.findUnique({ where: { id: t.id } })).expiryReminderSentAt).toBeNull();
  });

  test('TC-ENH-07-12: a deactivated customer gets no reminder', async () => {
    const off = await f.customer({ fullName: 'Off Account' });
    const asOff = await f.loggedIn(app, off);
    await save(asOff, person('Off Account', { passportExpiry: '2027-02-01' })).expect(201);
    await prisma.customer.update({ where: { id: off.id }, data: { status: 'DEACTIVATED' } });
    clock.setNow(new Date('2026-12-05T06:00:00Z'));
    await notifications.sendPassportReminders();
    expect(await prisma.emailMessage.count({ where: { recipient: off.email } })).toBe(0);
  });
});

describe('ENH-07 with ENH-19 (closing the account)', () => {
  test('TC-ENH-07-13: closing the account deletes the saved travelers; past bookings keep their travelers', async () => {
    const hadi = await f.customer({ fullName: 'Hadi Closing' });
    const asHadi = await f.loggedIn(app, hadi);
    const saved = (await save(asHadi, person('Hadi Closing', { passportNo: 'HC1230777' })).expect(201)).body.traveler;
    const r = await book(asHadi, [picked(saved)]).expect(201);
    await prisma.booking.update({ where: { reference: r.body.booking.reference }, data: { status: 'EXPIRED' } }); // no upcoming trip

    await asHadi.delete('/api/v1/profile').send({ password: f.PW }).expect(204);
    expect(await prisma.savedTraveler.count({ where: { customerId: hadi.id } })).toBe(0);
    const [kept] = await bookingTravelers(r.body.booking.reference);
    expect(decrypt(kept.passportNoEncrypted)).toBe('HC1230777');
  });
});
