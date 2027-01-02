// Testing and saving a key, shared by the set-up page and the guide.
export const ERROR_MESSAGES = {
  missing_key: "Enter a key first.",
  invalid_key: "Key rejected. Double-check the value and try again.",
  daily_limit: "Daily limit reached (1,000 requests/day).",
  rate_limit: "Rate limit reached. Wait a moment and try again.",
  offline: "Offline or network error.",
  source_down: "Source unavailable right now.",
};

const FIELDS = {
  TMDB: { keyField: "tmdbKey", verifiedField: "tmdbVerified" },
  MDBList: { keyField: "mdblistKey", verifiedField: "mdblistVerified" },
};

export function sendMessage(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError || !response) {
        resolve({ ok: false, code: "offline", source: "Extension" });
        return;
      }
      resolve(response);
    });
  });
}

export function setStatus(node, text, tone) {
  node.textContent = text;
  node.className = "status";
  if (tone === "ok") node.classList.add("status-ok");
  if (tone === "err") node.classList.add("status-err");
}

// Saves only a key that the source accepted.
export async function testAndSaveKey(source, key, send = sendMessage) {
  if (!key) return { ok: false, message: ERROR_MESSAGES.missing_key };
  const res = await send({ type: "testKey", source, key });
  if (!res.ok) {
    const detail = ERROR_MESSAGES[res.code] || res.message || ERROR_MESSAGES.source_down;
    return { ok: false, message: `${source}: ${detail}` };
  }
  const { keyField, verifiedField } = FIELDS[source];
  const saved = await send({ type: "saveSettings", [keyField]: key, [verifiedField]: true });
  if (!saved.ok) return { ok: false, message: "Key worked, but could not save." };
  return { ok: true, message: "Working and saved" };
}
