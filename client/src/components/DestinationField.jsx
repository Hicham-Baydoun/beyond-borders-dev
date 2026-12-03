// The boarding pass "To" field: after two letters it lists matching destinations from the catalog
// (GET /destinations, loaded the first time the field gets focus). Picking one fills the field; the visitor
// still presses "Find my trip". WAI-ARIA combobox: arrows move, Enter picks, Escape closes.
// Typing without picking still works: the search matches any part of a destination, country or title.
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api.js';
import { suggestDestinations } from '../lib/destinationSuggestions.js';
import { cx } from './ui';

// One request per page load. Destinations without a package are left out (they would find no trips).
// If it fails the field is a plain text box, and the next focus tries again.
let catalog;
function loadDestinations() {
  catalog ??= api('/destinations')
    .then((r) => r.destinations.filter((d) => d.packageCount !== 0).map(({ name, country }) => ({ name, country })))
    .catch(() => {
      catalog = undefined;
      return [];
    });
  return catalog;
}

export default function DestinationField({ id, value, onChange, className, placeholder }) {
  const { t } = useTranslation();
  const listId = useId();
  const [destinations, setDestinations] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = useMemo(() => suggestDestinations(destinations, value), [destinations, value]);
  const shown = open && matches.length > 0;

  const pick = (d) => {
    onChange(d.name);
    setOpen(false);
    setActive(-1);
  };

  const onKeyDown = (e) => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && matches.length) {
      e.preventDefault();
      const down = e.key === 'ArrowDown';
      setOpen(true);
      setActive((i) => (!shown || i < 0 ? (down ? 0 : matches.length - 1) : (i + (down ? 1 : -1) + matches.length) % matches.length));
    } else if (e.key === 'Enter' && shown && active >= 0) {
      e.preventDefault(); // pick the suggestion; a second Enter submits the form
      pick(matches[active]);
    } else if (e.key === 'Escape' && shown) {
      e.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  };

  return (
    <>
      <input
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={listId}
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        className={className}
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => loadDestinations().then(setDestinations)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label={t('home.suggestions')}
        hidden={!shown}
        className="absolute inset-x-0 top-full z-50 mt-2 max-h-80 origin-top animate-pop-in overflow-y-auto border border-primary-900/10 bg-surface py-1.5 font-sans shadow-pop"
      >
        {matches.map((d, i) => (
          <li
            key={`${d.name}|${d.country}`}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            // mousedown would blur the field and close the list before the click lands
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setActive(i)}
            onClick={() => pick(d)}
            className={cx(
              'flex cursor-pointer items-baseline justify-between gap-4 px-4 py-2.5 transition-colors',
              i === active && 'bg-primary-900/5',
            )}
          >
            <span className="font-display text-lg text-primary-900">
              <span className="text-accent-700">{d.name.slice(0, d.typed)}</span>
              {d.name.slice(d.typed)}
            </span>
            <span className="truncate text-[0.6rem] font-medium uppercase tracking-[0.2em] text-primary-500">{d.country}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
