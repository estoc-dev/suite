/**
 * `path` as it stands in a name that SQLite reads as a URI, where `?` and `#` end the path and `%`
 * begins an escape.
 */
export const escapedPath = (path: string): string =>
  path.replace(/[%?#]/g, (character) => `%${character.charCodeAt(0).toString(16)}`);
