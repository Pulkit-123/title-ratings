function sendMessage(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError || !response) {
        resolve({ ok: false });
        return;
      }
      resolve(response);
    });
  });
}

function setPill(node, ready, hasKey) {
  node.classList.toggle("is-ready", ready);
  if (ready) node.textContent = "Ready";
  else node.textContent = hasKey ? "Needs test" : "Not set up";
}

function renderState(els, state) {
  const tmdbReady = Boolean(state.tmdbReady);
  const mdblistReady = Boolean(state.mdblistReady);
  const doneCount = Number(tmdbReady) + Number(mdblistReady);
  const allReady = doneCount === 2;

  if (state.lookupsLeft) els.quota.textContent = state.lookupsLeft;
  els.enabled.checked = typeof state.enabled === "boolean" ? state.enabled : true;
  els.progress.textContent = `${doneCount} of 2 done`;
  setPill(els.tmdbPill, tmdbReady, Boolean(state.tmdbHasKey));
  setPill(els.mdblistPill, mdblistReady, Boolean(state.mdblistHasKey));

  els.openOptions.textContent = allReady ? "Settings" : "Finish setup";
  els.openOptions.classList.toggle("btn-primary", !allReady);
  els.openOptions.classList.toggle("btn-secondary", allReady);
}

async function init() {
  const els = {
    enabled: document.getElementById("popup-enabled"),
    progress: document.getElementById("popup-progress"),
    tmdbPill: document.getElementById("tmdb-pill"),
    mdblistPill: document.getElementById("mdblist-pill"),
    openOptions: document.getElementById("popup-open-options"),
    quota: document.getElementById("popup-quota"),
    about: document.getElementById("popup-about"),
  };

  els.enabled.addEventListener("change", async () => {
    await sendMessage({ type: "saveSettings", enabled: els.enabled.checked });
  });

  els.openOptions.addEventListener("click", async () => {
    await sendMessage({ type: "openOptions" });
    window.close?.();
  });

  els.about.addEventListener("click", async (event) => {
    event.preventDefault();
    await sendMessage({ type: "openOptions", hash: "about" });
    window.close?.();
  });

  const state = await sendMessage({ type: "getPopupState" });
  renderState(els, state);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
