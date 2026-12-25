// The API address is not in the repository: builds take it from the API_URL variable.
export const PLACEHOLDER = '__API_URL__';

export function apiUrl(value = process.env.API_URL) {
  const match = /^https:\/\/([a-z\d]+(?:[.-][a-z\d]+)*\.[a-z]+)\/?$/.exec(value?.trim() ?? '');
  // The value itself is not printed: in CI it is a secret.
  if (!match) throw new Error('Set API_URL to an address like https://name.fly.dev');
  return { url: `https://${match[1]}`, host: match[1] };
}

/** Replaces the only placeholder; anything else means the source has changed. */
export function insert(source, placeholder, value) {
  const parts = source.split(placeholder);
  if (parts.length !== 2) throw new Error(`expected one ${placeholder}, found ${parts.length - 1}`);
  return parts.join(value);
}
