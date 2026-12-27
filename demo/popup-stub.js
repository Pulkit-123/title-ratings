(() => {
  const params = new URLSearchParams(window.location.search);
  const mode = (params.get("state") || "done").toLowerCase();

  const PRESETS = {
    empty: { enabled: true, tmdbReady: false, mdblistReady: false, tmdbHasKey: false, mdblistHasKey: false },
    "not-set-up": { enabled: true, tmdbReady: false, mdblistReady: false, tmdbHasKey: false, mdblistHasKey: false },
    setup: { enabled: true, tmdbReady: false, mdblistReady: false, tmdbHasKey: false, mdblistHasKey: false },
    half: { enabled: true, tmdbReady: true, mdblistReady: false, tmdbHasKey: true, mdblistHasKey: false },
    done: { enabled: true, tmdbReady: true, mdblistReady: true, tmdbHasKey: true, mdblistHasKey: true },
  };

  const state = { ...(PRESETS[mode] || PRESETS.done), lookupsLeft: "About 933 of 1,000" };

  function handlePopupMessage(msg, sendResponse) {
    if (msg.type === "getPopupState") {
      sendResponse({ ...state });
      return;
    }
    if (msg.type === "saveSettings") {
      if (typeof msg.enabled === "boolean") state.enabled = msg.enabled;
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === "openOptions") {
      const targetState = state.tmdbReady && state.mdblistReady ? "done" : state.tmdbReady ? "half" : "empty";
      const hash = msg.hash === "about" ? "#about" : "";
      window.location.href = `./options.html?state=${targetState}${hash}`;
      sendResponse({ ok: true });
      return;
    }
    sendResponse({ ok: false });
  }

  window.chrome = {
    runtime: {
      lastError: null,
      sendMessage: handlePopupMessage,
    },
  };
})();
