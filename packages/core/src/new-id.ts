// 32 characters, so each random byte maps to one without favouring any.
const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';

/** Short enough for an address, random enough never to repeat. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}
