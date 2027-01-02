import { z } from 'zod';

/** Name of a personal tag or chapter: trimmed before the length check, so "   " is a 400. */
export const personalName = z.string().trim().min(1).max(255);

/** Names are compared ignoring case (D-69): "Opakování" and "opakování" are the same name. */
export function sameName(a: string, b: string): boolean {
  return a.toLocaleLowerCase('cs') === b.toLocaleLowerCase('cs');
}
