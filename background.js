import { createClients } from "./src/clients.mjs";
import { quotaText, readQuota } from "./src/quota.mjs";
import { createResolver, pruneCorrections } from "./src/resolver.mjs";
import { createSavedRatings } from "./src/saved.mjs";

const DEFAULT_SETTINGS = {
  tmdbKey: "",
  mdblistKey: "",
  tmdbVerified: false,
  mdblistVerified: false,
  enabled: true,
};

const STORAGE_KEYS = {
  settings: "settings",
  corrections: "corrections",
};

function createSerialQueue() {
  let tail = Promise.resolve();
  return function enqueue(work) {
    const next = tail.then(work, work);
    tail = next.catch(() => {});
    return next;
  };
}

async function readBucket(key, fallback) {
  const data = await chrome.storage.local.get(key);
  const val = data[key];
  return val && typeof val === "object" ? val : fallback;
}

async function readSettings() {
  const saved = await readBucket(STORAGE_KEYS.settings, {});
  const tmdbKey = typeof saved.tmdbKey === "string" ? saved.tmdbKey : "";
  const mdblistKey = typeof saved.mdblistKey === "string" ? saved.mdblistKey : "";
  return {
    tmdbKey,
    mdblistKey,
    tmdbVerified: Boolean(saved.tmdbVerified) && Boolean(tmdbKey),
    mdblistVerified: Boolean(saved.mdblistVerified) && Boolean(mdblistKey),
    enabled: typeof saved.enabled === "boolean" ? saved.enabled : DEFAULT_SETTINGS.enabled,
  };
}

function mergeKeyField(currentVal, currentVerified, nextVal, nextVerified) {
  if (typeof nextVal !== "string") {
    return { key: currentVal, verified: typeof nextVerified === "boolean" ? nextVerified && Boolean(currentVal) : currentVerified };
  }
  const key = nextVal.trim();
  if (!key) return { key: "", verified: false };
  if (typeof nextVerified === "boolean") return { key, verified: nextVerified };
  return { key, verified: key === currentVal ? currentVerified : false };
}

function mergeSettings(current, partial) {
  const tmdb = mergeKeyField(current.tmdbKey, current.tmdbVerified, partial.tmdbKey, partial.tmdbVerified);
  const mdblist = mergeKeyField(
    current.mdblistKey,
    current.mdblistVerified,
    partial.mdblistKey,
    partial.mdblistVerified
  );
  return {
    tmdbKey: tmdb.key,
    mdblistKey: mdblist.key,
    tmdbVerified: tmdb.verified,
    mdblistVerified: mdblist.verified,
    enabled: typeof partial.enabled === "boolean" ? partial.enabled : current.enabled,
  };
}

function writeBucketEntry(serializeWrite, bucketKey, id, value, prune) {
  return serializeWrite(async () => {
    const bucket = await readBucket(bucketKey, {});
    bucket[id] = value;
    const next = prune ? prune(bucket) : bucket;
    await chrome.storage.local.set({ [bucketKey]: next });
  });
}

async function readCounts() {
  const corrections = await readBucket(STORAGE_KEYS.corrections, null);
  return {
    savedCount: await savedRatings.count(),
    correctionCount: corrections && typeof corrections === "object" ? Object.keys(corrections).length : 0,
  };
}

const savedRatings = createSavedRatings(chrome.storage.local);

function createStorageStore() {
  const serializeWrite = createSerialQueue();
  return {
    getSettings: readSettings,
    saveSettings: (partial) =>
      serializeWrite(async () => {
        const next = mergeSettings(await readSettings(), partial);
        await chrome.storage.local.set({ [STORAGE_KEYS.settings]: next });
        return next;
      }),
    getSavedRating: savedRatings.get,
    saveRating: savedRatings.save,
    clearSavedRatings: savedRatings.clear,
    getCorrection: async (netflixId) => (await readBucket(STORAGE_KEYS.corrections, {}))[netflixId] || null,
    saveCorrection: (netflixId, corr) =>
      writeBucketEntry(serializeWrite, STORAGE_KEYS.corrections, netflixId, corr, pruneCorrections),
    getCounts: readCounts,
  };
}

// How long to wait so that more titles share one MDBList request.
const MDBLIST_GROUP_MS = 2000;
async function fetchAndNoteQuota(url, opts) {
  const response = await fetch(url, opts);
  const quota = url.startsWith("https://api.mdblist.com/") ? readQuota(response.headers) : null;
  if (quota) chrome.storage.local.set({ quota }).catch(() => {});
  return response;
}

const clients = createClients(fetchAndNoteQuota, { batchMs: MDBLIST_GROUP_MS });
const store = createStorageStore();
// TMDB has no daily cap, and more lookups in flight make larger MDBList groups.
const resolver = createResolver({ clients, store, maxConcurrent: 40 });
// Once each time the worker starts: move any old bucket, then drop expired ratings.
savedRatings.migrate().then(() => savedRatings.prune()).catch(() => {});

// Raise only when saved ratings gain fields; a plain reload or release keeps them. Picks are always kept.
const DATA_VERSION = 1;

async function dropOutdatedRatings() {
  const { dataVersion } = await chrome.storage.local.get("dataVersion");
  if (dataVersion === DATA_VERSION) return;
  if (dataVersion !== undefined) await store.clearSavedRatings();
  await chrome.storage.local.set({ dataVersion: DATA_VERSION });
}

async function handleTestKey(message) {
  const key = typeof message.key === "string" ? message.key.trim() : "";
  if (message.source === "TMDB") return clients.testTmdbKey(key);
  if (message.source === "MDBList") return clients.testMdblistKey(key);
  return { ok: false, code: "source_down", source: String(message.source || "") };
}

async function openOptionsPage(hash) {
  if (hash === "about") {
    await chrome.tabs.create({ url: chrome.runtime.getURL("options.html#about") });
    return;
  }
  await chrome.runtime.openOptionsPage();
}

async function handleMessage(message) {
  if (!message || typeof message.type !== "string") return { ok: false, error: "invalid_message" };
  switch (message.type) {
    case "getEnabled":
      return { enabled: (await store.getSettings()).enabled };
    case "lookupTile":
      return resolver.lookupTile(String(message.netflixId || ""), String(message.title || ""), message.hints);
    case "searchCandidates":
      return resolver.searchCandidates(String(message.netflixId || ""), String(message.title || ""));
    case "pickCandidate":
      return resolver.pickCandidate(String(message.netflixId || ""), message.candidate || {});
    case "openOptions":
      await openOptionsPage(message.hash);
      return { ok: true };
    case "getOptionsState": {
      const [settings, counts] = await Promise.all([store.getSettings(), store.getCounts()]);
      return { ...settings, ...counts };
    }
    case "getPopupState": {
      const s = await store.getSettings();
      return {
        enabled: s.enabled,
        tmdbReady: s.tmdbVerified,
        mdblistReady: s.mdblistVerified,
        tmdbHasKey: Boolean(s.tmdbKey),
        mdblistHasKey: Boolean(s.mdblistKey),
        lookupsLeft: quotaText((await chrome.storage.local.get("quota")).quota),
      };
    }
    case "saveSettings":
      return { ok: true, settings: await store.saveSettings(message) };
    case "clearSavedRatings":
      await store.clearSavedRatings();
      return { ok: true, savedCount: 0 };
    case "testKey":
      return handleTestKey(message);
    default:
      return { ok: false, error: "unknown_type" };
  }
}

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") chrome.runtime.openOptionsPage();
  if (details.reason === "update") dropOutdatedRatings();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message)
    .then(sendResponse)
    .catch(() => sendResponse({ ok: false, code: "source_down", source: "Extension" }));
  return true;
});
