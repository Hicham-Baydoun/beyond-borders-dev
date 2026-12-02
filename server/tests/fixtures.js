// Test data for catalog, search, booking and payment tests. Every row carries the test file's tag, so each
// file cleans up only its own data and files can share the bbtms_test database.
const crypto = require('crypto');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const prisma = require('../src/lib/prisma');
const { protectPassport } = require('../src/lib/passport');

const PW = 'Travel#2027';
const day = (s) => new Date(`${s}T00:00:00Z`);

function fixtures(tag) {
  const domain = `@${tag}.test`;
  const label = `(${tag})`;
  let n = 0;
  const unique = (s) => `${s}${(n += 1)}${Math.random().toString(36).slice(2, 6)}`;

  // A destination, package and departures. Dates as 'YYYY-MM-DD'.
  async function trip({ price = 650, places = 20, departures = [['2027-06-12', '2027-06-16']], name = 'Istanbul', country = 'Turkey' } = {}) {
    const destination = await prisma.destination.create({ data: { name: `${name} ${label}`, country, description: 'Test' } });
    const pkg = await prisma.package.create({
      data: {
        destinationId: destination.id,
        title: `${name} City Break ${label}`,
        description: 'Test package',
        durationDays: 5,
        pricePerPerson: price,
        includedServices: 'Flights, hotel',
      },
    });
    const deps = [];
    for (const [dep, ret, total = places] of departures) {
      deps.push(await prisma.departure.create({ data: { packageId: pkg.id, departureDate: day(dep), returnDate: day(ret), totalPlaces: total } }));
    }
    return { destination, pkg, departures: deps, departure: deps[0] };
  }

  // This file's branch (BRN-01): agents and branch administrators work in one; super admins in none.
  const branch = (name = `Branch ${label}`) => prisma.branch.upsert({ where: { name }, update: { active: true }, create: { name, city: 'Beirut' } });

  // A customer of this file's branch, so its staff see them (branchId: null for head office's own customers).
  const customer = async (over = {}) =>
    prisma.customer.create({
      data: {
        fullName: 'Rana Test',
        email: `${unique('rana')}${domain}`,
        phone: '+961 70 123 456',
        phoneDigits: '96170123456',
        passwordHash: await bcrypt.hash(PW, 4),
        status: 'ACTIVE',
        ...(over.branchId === undefined && { branchId: (await branch()).id }),
        ...over,
      },
    });

  const staff = async (role, over = {}) =>
    prisma.staffUser.create({
      data: {
        fullName: `Test ${role}`,
        email: `${unique(role.toLowerCase())}${domain}`,
        role,
        passwordHash: await bcrypt.hash(PW, 4),
        ...(role !== 'SUPER_ADMIN' && over.branchId === undefined && { branchId: (await branch()).id }),
        ...over,
      },
    });

  async function loggedIn(app, account) {
    const agent = request.agent(app);
    const login = await agent.post('/api/v1/auth/login').send({ email: account.email, password: PW }).expect(200);
    if (login.body.challenge) {
      let code;
      if (login.body.challenge.setup) {
        const { token } = require('../src/modules/m01-accounts/totp');
        const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
        const bits = [...login.body.challenge.secret].map(c => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
        const key = Buffer.from(bits.match(/.{8}/g).map(n => parseInt(n, 2)));
        code = token(key, Math.floor(+require('../src/lib/clock').now() / 30000));
      } else {
        code = require('node:crypto').randomBytes(10).toString('hex').toUpperCase();
        await prisma.staffUser.update({ where: { id: account.id }, data: { mfaRecovery: { push: require('../src/lib/crypto').hashToken(code) } } });
      }
      await agent.post('/api/v1/auth/two-step').send({ code }).expect(200);
    }
    return agent;
  }

  // A booking written straight to the database (for places-left and payment tests).
  async function booking({ departure, customerId, status = 'PENDING', travelers = 1, holdUntil = new Date(Date.now() + 15 * 60_000), total = 650, channel = 'ONLINE', createdByStaffId = null }) {
    // 5 random characters (60 million choices): the audit log keeps every reference forever, so a reference used
    // in an earlier test run must not come back (it made the audit search tests fail now and then).
    const reference = `${tag[0].toUpperCase()}${crypto.randomInt(36 ** 5).toString(36).padStart(5, '0').toUpperCase()}`;
    return prisma.booking.create({
      data: {
        reference,
        customerId,
        departureId: departure.id,
        channel,
        createdByStaffId,
        status,
        pricePerPerson: total / travelers,
        totalPrice: total,
        holdUntil,
        travelers: {
          create: Array.from({ length: travelers }, (_, i) => ({
            fullName: `Traveler ${i + 1}`,
            dateOfBirth: day('1990-01-01'),
            price: total / travelers, // ENH-02: adults at the booking's price
            ...protectPassport(`LR10${i}8123`),
            passportExpiry: day('2030-01-01'),
          })),
        },
      },
    });
  }

  async function cleanup() {
    const where = { customer: { email: { endsWith: domain } } };
    await prisma.authToken.deleteMany({ where: { OR: [{ customer: { email: { endsWith: domain } } }, { staff: { email: { endsWith: domain } } }] } });
    await prisma.travelDocument.deleteMany({
      where: { OR: [{ booking: where }, { uploadedBy: { email: { endsWith: domain } } }, { booking: { departure: { package: { title: { endsWith: label } } } } }] },
    });
    await prisma.review.deleteMany({ where: { OR: [{ booking: where }, { booking: { departure: { package: { title: { endsWith: label } } } } }] } });
    await prisma.payment.deleteMany({ where: { booking: where } });
    await prisma.booking.deleteMany({ where });
    const pkgs = { package: { title: { endsWith: label } } };
    await prisma.payment.deleteMany({ where: { booking: { departure: pkgs } } });
    await prisma.booking.deleteMany({ where: { departure: pkgs } });
    await prisma.waitlistEntry.deleteMany({ where: { OR: [{ departure: pkgs }, { customer: { email: { endsWith: domain } } }] } }); // ENH-01
    await prisma.departure.deleteMany({ where: pkgs });
    await prisma.promotion.deleteMany({ where: pkgs });
    await prisma.packageExtra.deleteMany({ where: pkgs }); // ENH-04
    await prisma.package.deleteMany({ where: { title: { endsWith: label } } });
    await prisma.photo.deleteMany({ where: { destination: { name: { endsWith: label } } } });
    await prisma.destination.deleteMany({ where: { name: { endsWith: label } } });
    await prisma.payment.deleteMany({ where: { booking: { createdByStaff: { email: { endsWith: domain } } } } });
    await prisma.booking.deleteMany({ where: { createdByStaff: { email: { endsWith: domain } } } });
    await prisma.customer.deleteMany({ where: { email: { endsWith: domain } } });
    await prisma.branchExpense.deleteMany({ where: { OR: [{ branch: { name: { endsWith: label } } }, { createdBy: { email: { endsWith: domain } } }] } });
    await prisma.staffUser.deleteMany({ where: { email: { endsWith: domain } } });
    await prisma.booking.updateMany({ where: { branch: { name: { endsWith: label } } }, data: { branchId: null } });
    await prisma.branch.deleteMany({ where: { name: { endsWith: label }, staff: { none: {} } } });
  }

  return { trip, customer, staff, branch, loggedIn, booking, cleanup, label, domain, PW };
}

// An open branch for test registrations (every new customer chooses one).
const registrationBranchId = async () =>
  (await prisma.branch.upsert({ where: { name: 'Registration test branch' }, update: { active: true }, create: { name: 'Registration test branch', city: 'Beirut' } })).id;

module.exports = { fixtures, registrationBranchId };
