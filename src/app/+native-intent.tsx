// Numeric links on old printed stickers cannot establish the identity of an item.
// Internal router navigation still uses SQLite primary keys.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  return /^(?:warrantly:\/\/)?\/?warranty\/\d+\/?(?:[?#].*)?$/.test(path) ? '/legacy-sticker' : path;
}
