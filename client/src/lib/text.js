// KAN-116: page texts in Arabic. The English text itself is the key, so a page reads as English and
// `arabicText.js` holds its translation: tx('Book {{title}}', { title }).
// - tx(): translates now. Use it inside components and functions, so a language change shows at once.
// - mark(): for a text in a constant outside a component. It only marks the text for the check in text.test.js;
//   translate it where it is shown: tx(item.label).
// The other texts (home, search, account pages) use react-i18next with lib/translations.js; both follow <html lang>.
// Kept free of React and i18next so node:test can load it.
import { arabicText } from './arabicText.js';

const isArabic = () => typeof document !== 'undefined' && document.documentElement.lang.startsWith('ar');

const fill = (text, vars) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, name) => {
    const value = vars[name];
    return value === null || value === undefined || value === false || value === true ? '' : String(value);
  });

export function tx(text, vars = {}) {
  if (typeof text !== 'string') return text; // a caller may pass an element or nothing
  return fill(isArabic() && Object.hasOwn(arabicText, text) ? arabicText[text] : text, vars);
}

export const mark = (text) => text;
