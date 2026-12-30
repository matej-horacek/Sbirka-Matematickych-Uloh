// The name of a person for the "Autor" line of the settings window.
//
// The worksheet's author (UserRef) and the logged-in user come from other
// features, and this file does not know their exact fields, so it tries the
// usual ones. If an author ever shows as "—", the real field is missing from
// this list: add it to FULL_NAME_KEYS (one field) or to the first/last pair.
const FULL_NAME_KEYS = ['displayName', 'fullName', 'name', 'username', 'nickname', 'email'] as const
const FIRST_LAST_KEYS = [
  ['firstName', 'lastName'],
  ['givenName', 'familyName'],
] as const

function text(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  return typeof value === 'string' ? value.trim() : ''
}

export function authorName(person: object | null | undefined): string {
  if (!person) return ''

  const record = person as Record<string, unknown>

  for (const key of FULL_NAME_KEYS) {
    const value = text(record, key)
    if (value) return value
  }

  for (const [first, last] of FIRST_LAST_KEYS) {
    const value = [text(record, first), text(record, last)].filter(Boolean).join(' ')
    if (value) return value
  }

  return ''
}
