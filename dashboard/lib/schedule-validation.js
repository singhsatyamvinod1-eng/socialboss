import { AppError } from './platforms.js';

const localPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

function wallParts(value, zone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(value));
  return Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
}

function asUtc({ year, month, day, hour = 0, minute = 0, second = 0 }) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}

export function formatScheduledLocal(value, zone) {
  const part = wallParts(value, zone);
  const two = number => String(number).padStart(2, '0');
  return `${String(part.year).padStart(4, '0')}-${two(part.month)}-${two(part.day)}T${two(part.hour)}:${two(part.minute)}`;
}

// Resolve a wall-clock value independently of the worker's timezone. Sampling
// both sides of the date discovers DST offsets, including half-hour transitions.
export function resolveScheduledLocal(value, zone) {
  const match = typeof value === 'string' && localPattern.exec(value);
  if (!match) throw new AppError('Choose a valid schedule date and time.');
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const requested = { year, month, day, hour, minute, second: 0 };
  const wall = asUtc(requested);
  const date = new Date(wall);
  if (year < 1000 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 ||
      date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) {
    throw new AppError('Choose a valid schedule date and time.');
  }
  const offsets = new Set();
  try {
    for (let hours = -36; hours <= 36; hours += 3) {
      const probe = wall + hours * 60 * 60 * 1000;
      offsets.add(asUtc(wallParts(probe, zone)) - probe);
    }
  } catch { throw new AppError('Select a valid time zone.'); }
  const matches = [...offsets].map(offset => wall - offset).filter(candidate => {
    const actual = wallParts(candidate, zone);
    return Object.entries(requested).every(([key, number]) => actual[key] === number);
  });
  if (!matches.length) throw new AppError(`This time does not exist in ${zone} because the clocks move forward. Choose another time.`);
  if (matches.length > 1) throw new AppError(`This time occurs twice in ${zone} because the clocks move back. Choose a time outside the repeated hour.`);
  return new Date(matches[0]).toISOString();
}
