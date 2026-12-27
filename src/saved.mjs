// Saved ratings, one storage key each, so saving a title does not rewrite all the others.
import { pruneSavedRatings } from "./resolver.mjs";

const PREFIX = "r:";
const OLD_BUCKET = "savedRatings";

export function createSavedRatings(area) {
  const all = async () => {
    const data = await area.get(null);
    return Object.fromEntries(Object.entries(data).filter(([key]) => key.startsWith(PREFIX)).map(([key, value]) => [key.slice(PREFIX.length), value]));
  };
  const remove = (ids) => (ids.length ? area.remove(ids.map((id) => PREFIX + id)) : Promise.resolve());

  return {
    get: async (id) => (await area.get(PREFIX + id))[PREFIX + id] || null,
    save: (id, entry) => area.set({ [PREFIX + id]: entry }),
    count: async () => Object.keys(await all()).length,
    // Open pages watch ratingsClearedAt to look their titles up again.
    clear: async () => {
      await remove(Object.keys(await all()));
      await area.set({ ratingsClearedAt: Date.now() });
    },
    prune: async (nowMs = Date.now()) => {
      const saved = await all();
      const kept = pruneSavedRatings(saved, nowMs);
      await remove(Object.keys(saved).filter((id) => !(id in kept)));
    },
    // Ratings saved by earlier versions sat together under one key.
    migrate: async () => {
      const old = (await area.get(OLD_BUCKET))[OLD_BUCKET];
      if (!old) return;
      await area.set(Object.fromEntries(Object.entries(old).map(([id, entry]) => [PREFIX + id, entry])));
      await area.remove(OLD_BUCKET);
    },
  };
}
