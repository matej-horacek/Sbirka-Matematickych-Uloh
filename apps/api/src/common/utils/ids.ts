import Sqids from 'sqids';
import { ApiError } from '../errors/api-error.js';

// Integer ids stay inside the backend; the API only ever sees Sqids strings.
// Sqids is obfuscation, not security: permission checks still happen in services.
// Set SQIDS_ALPHABET (a shuffled alphabet) in production so ids are not guessable from the default.
const sqids = new Sqids({
  minLength: 5,
  ...(process.env.SQIDS_ALPHABET && { alphabet: process.env.SQIDS_ALPHABET }),
});

export function encodeId(id: number): string {
  return sqids.encode([id]);
}

/** Returns null for anything that is not a canonical id (decode + re-encode must match). */
export function decodeId(value: string): number | null {
  const numbers = sqids.decode(value);
  // Some canonical-looking strings decode beyond 2^53; re-encoding them would throw (500), so refuse them here.
  if (numbers.length !== 1 || !Number.isSafeInteger(numbers[0])) return null;
  return sqids.encode(numbers) === value ? numbers[0] : null;
}

/** Ids of a list filter. A bad one is a 400: ignoring it would silently show more than was asked for. */
export function decodeFilterIds(values: string[] | undefined, field: string): number[] | undefined {
  return values?.map((value) => {
    const id = decodeId(value);
    if (id === null) throw ApiError.badRequest(`${field}: invalid id`);
    return id;
  });
}

export function encodeNullableId(id: number | null): string | null {
  return id === null ? null : encodeId(id);
}
