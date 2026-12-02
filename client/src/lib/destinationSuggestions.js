// The home page's "To" field suggests destinations from the catalog once two letters are typed:
// "du" suggests Dubai. A word of the name or of the country has to start with the letters
// ("tu" finds Istanbul and Antalya through Turkey, "ab" finds Abu Dhabi); case and accents don't matter.
export const MIN_LETTERS = 2;
export const MAX_SUGGESTIONS = 6;

const fold = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const words = (s) => fold(s).split(/[\s\-'’,.()]+/).filter(Boolean);

// 0: the name starts with it, 1: a later word of the name, 2: the country, 3: a later word of the country.
function rank({ name, country }, q) {
  if (fold(name).startsWith(q)) return 0;
  if (words(name).some((w) => w.startsWith(q))) return 1;
  if (fold(country).startsWith(q)) return 2;
  if (words(country).some((w) => w.startsWith(q))) return 3;
  return null;
}

// How many characters of `name` the typed letters cover, so "du" lights up "Du" in "Dubai" (and "zu" lights up "Zü" in "Zürich").
function prefixLength(name, q) {
  for (let i = 1; i <= name.length; i += 1) if (fold(name.slice(0, i)).length >= q.length) return i;
  return name.length;
}

// destinations: [{ name, country }]. Returns up to MAX_SUGGESTIONS of them, best first, each with `typed`:
// the length of the name's start that matches what was typed (0 when the match is elsewhere).
export function suggestDestinations(destinations, text) {
  const q = fold(text ?? '');
  if (q.length < MIN_LETTERS) return [];
  return destinations
    .map((d) => ({ d, r: rank(d, q) }))
    .filter(({ r }) => r !== null)
    .sort((a, b) => a.r - b.r || a.d.name.localeCompare(b.d.name))
    .slice(0, MAX_SUGGESTIONS)
    .map(({ d, r }) => ({ name: d.name, country: d.country, typed: r === 0 ? prefixLength(d.name, q) : 0 }));
}
