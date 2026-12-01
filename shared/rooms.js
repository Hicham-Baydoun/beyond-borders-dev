// ENH-03 (KAN-108): rooms on a booking. Shared so the booking form shows the same problems the server refuses.
// Every adult and child sleeps in exactly one room; infants (under 2 on the departure date) need no bed and share
// a room with someone. Dates are 'YYYY-MM-DD'.
const { ageOn, CHILD_MIN_AGE } = require('./priceCategory');

const ROOM_TYPES = ['DOUBLE', 'TWIN', 'SINGLE'];
const ROOM_TYPE_LABEL = { DOUBLE: 'Double', TWIN: 'Twin', SINGLE: 'Single' };
const BEDS = { DOUBLE: 2, TWIN: 2, SINGLE: 1 };
const MAX_ROOMS = 9;

const isInfant = (t, departureDate) =>
  Boolean(t?.dateOfBirth) &&
  /^\d{4}-\d{2}-\d{2}$/.test(t.dateOfBirth) &&
  ageOn(t.dateOfBirth, departureDate) < CHILD_MIN_AGE;
const nameOf = (t, i) => (t?.fullName?.trim() ? t.fullName.trim() : `Traveler ${i + 1}`);
const kind = (type) => (type === 'SINGLE' ? 'a single room' : type === 'TWIN' ? 'a twin room' : 'a double room');

// The rooms used when none are chosen: travelers who need a bed two by two in doubles, an odd one out in a single
// when singles are offered (otherwise alone in a double), infants with the first room.
// Returns [{ type, travelers: [index] }].
function defaultRooms(travelers, departureDate, singlesOffered) {
  const beds = [];
  const infants = [];
  travelers.forEach((t, i) => (isInfant(t, departureDate) ? infants : beds).push(i));
  const rooms = [];
  for (let i = 0; i < beds.length; i += 2) {
    const pair = beds.slice(i, i + 2);
    rooms.push({ type: pair.length === 1 && singlesOffered ? 'SINGLE' : 'DOUBLE', travelers: pair });
  }
  if (!rooms.length) rooms.push({ type: 'DOUBLE', travelers: [] }); // only infants: refused by roomProblem()
  rooms[0].travelers.push(...infants);
  return rooms;
}

// The first problem with the chosen rooms, as a message for the person booking, or null when they are fine.
// singlesOffered: the package has a single supplement. Without one, a double or twin may hold one traveler.
function roomProblem(rooms, travelers, departureDate, singlesOffered) {
  if (!Array.isArray(rooms) || rooms.length === 0) return 'Choose at least one room.';
  if (rooms.length > MAX_ROOMS) return `A booking can have at most ${MAX_ROOMS} rooms.`;
  const seen = new Map();
  for (let r = 0; r < rooms.length; r += 1) {
    for (const i of rooms[r].travelers) {
      if (!Number.isInteger(i) || i < 0 || i >= travelers.length)
        return 'A room lists a traveler who is not on this booking. Choose the rooms again.';
      if (seen.has(i)) return `${nameOf(travelers[i], i)} is in two rooms. Put each traveler in one room only.`;
      seen.set(i, r);
    }
  }
  const missing = travelers.findIndex((_, i) => !seen.has(i));
  if (missing >= 0) return `Choose a room for ${nameOf(travelers[missing], missing)}. Every traveler needs a room.`;
  for (let r = 0; r < rooms.length; r += 1) {
    const { type, travelers: inRoom } = rooms[r];
    const beds = inRoom.filter((i) => !isInfant(travelers[i], departureDate)).length;
    const label = `Room ${r + 1}`;
    if (type === 'SINGLE' && !singlesOffered)
      return 'Single rooms are not offered on this trip. Choose a double or twin room.';
    if (beds === 0)
      return inRoom.length
        ? `${label} has only an infant. Infants share a room with an adult or a child.`
        : `${label} is empty. Remove it or put a traveler in it.`;
    if (beds > BEDS[type]) {
      return `${label} is ${kind(type)}, which sleeps ${BEDS[type]}. Move ${beds - BEDS[type] === 1 ? 'a traveler' : 'travelers'} to another room.`;
    }
    if (beds < BEDS[type] && singlesOffered)
      return `${label} has one traveler. Choose a single room for one traveler, or put 2 travelers in it.`;
  }
  return null;
}

const singleRoomCount = (rooms) => rooms.filter((r) => r.type === 'SINGLE').length;

module.exports = { ROOM_TYPES, ROOM_TYPE_LABEL, BEDS, MAX_ROOMS, isInfant, defaultRooms, roomProblem, singleRoomCount };
