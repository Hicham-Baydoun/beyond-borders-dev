// KAN-116: page texts in Arabic. The English text itself is the key, so a page reads as English and
// `arabicText.js` holds its translation: tx('Book {{title}}', { title }).
// - tx(): translates now. Use it inside components and functions, so a language change shows at once.
// - mark(): for a text in a constant outside a component. It only marks the text for the check in text.test.js;
//   translate it where it is shown: tx(item.label).
// The server keeps its English messages; tx(message) translates them too, from `arabicMessages.js` (the shared fields,
// alerts and toasts do it, so a page shows an error in Arabic without more code).
// The other texts (home, search, account pages) use react-i18next with lib/translations.js; both follow <html lang>.
// Kept free of React and i18next so node:test can load it.
import { arabicMessages } from './arabicMessages.js';
import { arabicText } from './arabicText.js';

const isArabic = () => typeof document !== 'undefined' && document.documentElement.lang.startsWith('ar');

const fill = (text, vars) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, name) => {
    const value = vars[name];
    return value === null || value === undefined || value === false || value === true ? '' : String(value);
  });

const exact = (text) => (Object.hasOwn(arabicText, text) ? arabicText[text] : Object.hasOwn(arabicMessages, text) ? arabicMessages[text] : null);

// 'The passport of {} expires before the return date ({}).' as a pattern. The longest fixed text first, so a general
// message never takes the place of a more precise one.
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patterns = Object.entries(arabicMessages)
  .filter(([text]) => text.includes('{}'))
  .sort(([a], [b]) => b.length - a.length)
  .map(([text, arabic]) => ({ match: new RegExp(`^${text.split('{}').map(escape).join('(.*?)')}$`, 's'), arabic }));

function message(text) {
  // Messages are sentences; a name or a label never needs the patterns.
  if (!/[.?!]$/.test(text)) return null;
  for (const { match, arabic } of patterns) {
    const found = match.exec(text);
    if (found) return arabic.replace(/\{(\d)\}/g, (_, n) => exact(found[n]) ?? found[n]);
  }
  return null;
}

export function tx(text, vars = {}) {
  if (typeof text !== 'string') return text; // a caller may pass an element or nothing
  if (!isArabic()) return fill(text, vars);
  return fill(exact(text) ?? message(text) ?? text, vars);
}

export const mark = (text) => text;
