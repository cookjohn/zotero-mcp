/**
 * A number kept in a preference, whatever type it was stored as. Unset, blank
 * and unreadable values give the fallback; 0 is a value like any other.
 */
export function readNumber(value: unknown, fallback: number): number {
  if (value === undefined || value === null || String(value).trim() === "") return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/** A limit: a positive number, or -1 for none. Anything else gives the fallback. */
export function readLimit(value: unknown, fallback: number): number {
  const number = readNumber(value, fallback);
  return number > 0 || number === -1 ? number : fallback;
}
