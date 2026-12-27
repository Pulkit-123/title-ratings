(() => {
  const params = new URLSearchParams(window.location.search);
  const mode = (params.get("state") || "done").toLowerCase();

  const PRESETS = {
    empty: { tmdbKey: "", mdblistKey: "", tmdbVerified: false, mdblistVerified: false, savedCount: 0, correctionCount: 0 },
    "not-set-up": { tmdbKey: "", mdblistKey: "", tmdbVerified: false, mdblistVerified: false, savedCount: 0, correctionCount: 0 },
    setup: { tmdbKey: "", mdblistKey: "", tmdbVerified: false, mdblistVerified: false, savedCount: 0, correctionCount: 0 },
    half: { tmdbKey: "demo-tmdb-v3-key-12345", mdblistKey: "", tmdbVerified: true, mdblistVerified: false, savedCount: 0, correctionCount: 0 },
    done: { tmdbKey: "demo-tmdb-v3-key-12345", mdblistKey: "demo-mdblist-key-67890", tmdbVerified: true, mdblistVerified: true, savedCount: 42, correctionCount: 3 },
  };

  const demoState = { enabled: true, ...(PRESETS[mode] || PRESETS.done) };

  function handleOptionsMessage(msg, sendResponse) {
    if (msg.type === "getOptionsState") {
      sendResponse({ ...demoState });
      return;
    }
    if (msg.type === "saveSettings") {
      if (typeof msg.tmdbKey === "string") demoState.tmdbKey = msg.tmdbKey;
      if (typeof msg.mdblistKey === "string") demoState.mdblistKey = msg.mdblistKey;
      if (typeof msg.tmdbVerified === "boolean") demoState.tmdbVerified = msg.tmdbVerified;
      if (typeof msg.mdblistVerified === "boolean") demoState.mdblistVerified = msg.mdblistVerified;
      if (typeof msg.enabled === "boolean") demoState.enabled = msg.enabled;
      sendResponse({ ok: true, settings: { ...demoState } });
      return;
    }
    if (msg.type === "clearSavedRatings") {
      demoState.savedCount = 0;
      sendResponse({ ok: true, savedCount: 0 });
      return;
    }
    if (msg.type === "testKey") {
      setTimeout(() => {
        const key = String(msg.key || "").trim().toLowerCase();
        if (key === "bad") {
          sendResponse({ ok: false, source: msg.source, code: "invalid_key" });
        } else if (key === "limit") {
          sendResponse({ ok: false, source: msg.source, code: "daily_limit" });
        } else {
          sendResponse({ ok: true, source: msg.source });
        }
      }, 150);
      return;
    }
    sendResponse({ ok: false });
  }

  window.chrome = {
    runtime: {
      lastError: null,
      sendMessage: handleOptionsMessage,
    },
  };
})();
