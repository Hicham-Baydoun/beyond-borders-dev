// ENH-03 (KAN-108): the Rooms step of the booking form. Prices are per person sharing a double or twin; a single
// room adds the package's single supplement. Every adult and child sleeps in one room; infants need no bed.
// The rooms live in the form value `rooms` ([{ type, travelers: [index] }]); the server checks them again.
import { ROOM_TYPE_LABEL, isInfant, roomProblem } from '@bb/shared';
import { Button, Select, formatPrice } from '../../components/ui';
import { fieldError } from '../../components/ui/FormField.jsx';
import { tx } from '../../lib/text.js';

const nameOf = (t, i) => (t?.fullName?.trim() ? t.fullName.trim() : tx('Traveler {{value}}', { value: i + 1 }));

export default function RoomsStep({ form, departure, travelers, onChange }) {
  const rooms = form.watch('rooms') ?? [];
  const singlesOffered = departure.singleSupplement != null;
  const typeOptions = [
    { value: 'DOUBLE', label: tx('Double (one bed for two)') },
    { value: 'TWIN', label: tx('Twin (two beds)') },
    ...(singlesOffered ? [{ value: 'SINGLE', label: tx('Single (+{{singleSupplement}})', { singleSupplement: formatPrice(departure.singleSupplement) }) }] : []),
  ];
  const roomOf = (i) => rooms.findIndex((r) => r.travelers.includes(i));
  const set = (next) => {
    form.setValue('rooms', next);
    form.clearErrors('rooms');
    onChange?.();
  };

  const setType = (r, type) => set(rooms.map((room, k) => (k === r ? { ...room, type } : room)));
  const moveTraveler = (i, to) =>
    set(
      rooms.map((room, k) => ({
        ...room,
        travelers:
          k === to
            ? [...room.travelers.filter((x) => x !== i), i].sort((a, b) => a - b)
            : room.travelers.filter((x) => x !== i),
      })),
    );
  const addRoom = () => set([...rooms, { type: 'DOUBLE', travelers: [] }]);
  // A removed room's travelers move to the first room, so nobody is left without one.
  const removeRoom = (r) => {
    const moved = rooms[r].travelers;
    const rest = rooms.filter((_, k) => k !== r);
    set(
      rest.map((room, k) =>
        k === 0 ? { ...room, travelers: [...room.travelers, ...moved].sort((a, b) => a - b) } : room,
      ),
    );
  };

  const problem = fieldError(form, 'rooms') ?? roomProblem(rooms, travelers, departure.departureDate, singlesOffered);
  const roomOptions = rooms.map((room, r) => ({
    value: String(r),
    label: tx('Room {{value}} ({{value2}})', { value: r + 1, value2: tx(ROOM_TYPE_LABEL[room.type]).toLowerCase() }),
  }));

  return (
    <fieldset className="space-y-5 border border-primary-900/10 bg-surface p-5">
      <legend className="px-2 font-display text-xl text-primary-900">{tx('Rooms')}</legend>
      <p className="text-sm text-primary-600">
        {tx('Prices are per person sharing a double or twin room. {{value}} Infants under 2 need no bed and share a room.', { value: singlesOffered
          ? tx('A single room costs {{singleSupplement}} more.', { singleSupplement: formatPrice(departure.singleSupplement) })
          : tx('Single rooms are not offered on this trip.') })}
      </p>

      <ol className="space-y-3">
        {rooms.map((room, r) => (
          <li key={r} className="grid gap-3 sm:grid-cols-[minmax(0,14rem)_1fr_auto] sm:items-end">
            <Select
              label={tx('Room {{value}}', { value: r + 1 })}
              value={room.type}
              onChange={(e) => setType(r, e.target.value)}
              options={typeOptions}
            />
            <p className="text-sm text-primary-700 sm:pb-2">
              {room.travelers.length ? room.travelers.map((i) => nameOf(travelers[i], i)).join(', ') : tx('Nobody yet')}
            </p>
            <Button
              type="button"
              variant="ghost"
              className="justify-self-start"
              onClick={() => removeRoom(r)}
              disabled={rooms.length === 1}
              aria-label={tx('Remove room {{value}}', { value: r + 1 })}
            >
              {tx('Remove')}
            </Button>
          </li>
        ))}
      </ol>

      {rooms.length > 1 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {travelers.map((t, i) => (
            <Select
              key={i}
              label={tx('{{t}} sleeps in', { t: nameOf(t, i) })}
              value={String(Math.max(roomOf(i), 0))}
              onChange={(e) => moveTraveler(i, Number(e.target.value))}
              options={roomOptions}
              hint={isInfant(t, departure.departureDate) ? tx('Infant: no bed needed.') : undefined}
            />
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          onClick={addRoom}
          disabled={rooms.length >= travelers.length}
        >
          {tx('Add a room')}
        </Button>
        {problem && (
          <p role="alert" className="text-sm font-medium text-danger-700">
            {problem}
          </p>
        )}
      </div>
    </fieldset>
  );
}
