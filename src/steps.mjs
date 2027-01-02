// "#3" is the third screen; "#mdblist" is the screen with that id. Anything else starts at the first.
export function stepFromHash(hash, ids) {
  const name = String(hash || "").replace(/^#/, "");
  if (/^\d+$/.test(name)) {
    const n = Number(name);
    return n >= 1 && n <= ids.length ? n - 1 : 0;
  }
  const index = name ? ids.indexOf(name) : -1;
  return index < 0 ? 0 : index;
}
