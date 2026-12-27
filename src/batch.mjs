// MDBList counts requests, not titles, so lookups that arrive close together go out as one.
const MAX_IDS = 200;
const PAUSE_MS = { daily_limit: 15 * 60 * 1000, rate_limit: 60 * 1000 };

export function createMdblistBatcher({ fetchOne, fetchMany, waitMs = 700, now = () => Date.now() }) {
  const groups = new Map();
  let paused = null;

  function note(result) {
    if (PAUSE_MS[result.code]) paused = { result, until: now() + PAUSE_MS[result.code] };
    return result;
  }

  async function settle(mediaType, key, waiting) {
    const ids = [...waiting.keys()];
    const many = ids.length > 1 ? note(await fetchMany(mediaType, ids, key)) : null;
    await Promise.all(ids.map(async (id) => {
      // Anything the group reply does not answer is asked for on its own: "no ratings" is
      // saved for a day, so it must never come from a reply that was only partly understood.
      const fromGroup = many && (many.ok ? many.byId.get(id) : many);
      const result = fromGroup || note(await fetchOne(mediaType, id, key));
      waiting.get(id).forEach((resolve) => resolve(result));
    }));
  }

  function flush(groupKey) {
    const group = groups.get(groupKey);
    if (!group) return;
    groups.delete(groupKey);
    clearTimeout(group.timer);
    settle(group.mediaType, group.key, group.waiting);
  }

  return function load(mediaType, tmdbId, key) {
    const id = String(tmdbId ?? "").trim();
    if (!(key || "").trim() || !/^\d+$/.test(id)) return fetchOne(mediaType, tmdbId, key);
    if (paused && now() < paused.until) return Promise.resolve(paused.result);
    const groupKey = `${mediaType}|${key}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = { mediaType, key, waiting: new Map(), timer: setTimeout(() => flush(groupKey), waitMs) };
      groups.set(groupKey, group);
    }
    return new Promise((resolve) => {
      group.waiting.set(id, [...(group.waiting.get(id) || []), resolve]);
      if (group.waiting.size >= MAX_IDS) flush(groupKey);
    });
  };
}
