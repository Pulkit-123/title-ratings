const ERROR_MESSAGES = {
  missing_key: "Enter a key first.",
  invalid_key: "Key rejected. Double-check the value and try again.",
  daily_limit: "Daily limit reached (1,000 requests/day).",
  rate_limit: "Rate limit reached. Wait a moment and try again.",
  offline: "Offline or network error.",
  source_down: "Source unavailable right now.",
};

function sendMessage(payload) {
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

function setStatus(node, text, tone) {
  node.textContent = text;
  node.className = "status";
  if (tone === "ok") node.classList.add("status-ok");
  if (tone === "err") node.classList.add("status-err");
}

function formatSavedSummary(savedCount, correctionCount) {
  const savedLabel = savedCount === 1 ? "1 saved rating" : `${savedCount} saved ratings`;
  if (!correctionCount) return `${savedLabel}.`;
  const pickLabel = correctionCount === 1 ? "1 manual title pick" : `${correctionCount} manual title picks`;
  return `${savedLabel} and ${pickLabel}.`;
}

function setButtonVariant(button, isPrimary) {
  button.classList.toggle("btn-primary", isPrimary);
  button.classList.toggle("btn-secondary", !isPrimary);
}

function updateStepVisual(step, isDone, isPrimary) {
  step.card.classList.toggle("is-done", isDone);
  step.badge.textContent = isDone ? "✓" : step.number;
  step.donePill.hidden = !isDone;
  setButtonVariant(step.submit, isPrimary);
}

function renderProgress(els, progress) {
  const tmdbDone = Boolean(progress.tmdbVerified && progress.tmdbKey && els.tmdb.input.value.trim() === progress.tmdbKey);
  const mdblistDone = Boolean(
    progress.mdblistVerified && progress.mdblistKey && els.mdblist.input.value.trim() === progress.mdblistKey
  );
  const doneCount = Number(tmdbDone) + Number(mdblistDone);
  els.progressText.textContent = `${doneCount} of 2 done`;
  els.progressFill.style.width = `${doneCount * 50}%`;
  els.successPanel.hidden = doneCount < 2;

  updateStepVisual(els.tmdb, tmdbDone, !tmdbDone);
  updateStepVisual(els.mdblist, mdblistDone, tmdbDone && !mdblistDone);
}

function bindRevealButton(input, button, label) {
  button.addEventListener("click", () => {
    const revealing = input.type === "password";
    input.type = revealing ? "text" : "password";
    button.textContent = revealing ? "Hide" : "Show";
    button.setAttribute("aria-label", `${revealing ? "Hide" : "Show"} ${label}`);
  });
}

function bindStepForm(step, state, onChange) {
  step.input.addEventListener("input", () => onChange());

  step.form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const key = step.input.value.trim();
    if (!key) {
      setStatus(step.status, ERROR_MESSAGES.missing_key, "err");
      return;
    }
    step.submit.disabled = true;
    setStatus(step.status, "Testing…", "");
    const res = await sendMessage({ type: "testKey", source: step.source, key });
    if (!res.ok) {
      step.submit.disabled = false;
      const detail = ERROR_MESSAGES[res.code] || res.message || ERROR_MESSAGES.source_down;
      setStatus(step.status, `${step.source}: ${detail}`, "err");
      return;
    }
    const saveRes = await sendMessage({
      type: "saveSettings",
      [step.keyField]: key,
      [step.verifiedField]: true,
    });
    step.submit.disabled = false;
    if (!saveRes.ok) {
      setStatus(step.status, "Key worked, but could not save.", "err");
      return;
    }
    state[step.keyField] = key;
    state[step.verifiedField] = true;
    setStatus(step.status, "Working and saved", "ok");
    onChange();
  });
}

function bindClearControls(els, getCorrectionCount) {
  els.clearBtn.addEventListener("click", () => {
    els.clearConfirm.hidden = false;
    setStatus(els.clearStatus, "", "");
    els.clearConfirmBtn.focus();
  });

  els.clearCancelBtn.addEventListener("click", () => {
    els.clearConfirm.hidden = true;
    els.clearBtn.focus();
  });

  els.clearConfirmBtn.addEventListener("click", async () => {
    els.clearConfirmBtn.disabled = true;
    const res = await sendMessage({ type: "clearSavedRatings" });
    els.clearConfirmBtn.disabled = false;
    els.clearConfirm.hidden = true;
    if (res.ok) {
      els.savedSummary.textContent = formatSavedSummary(0, getCorrectionCount());
      setStatus(els.clearStatus, "Cleared", "ok");
    } else {
      setStatus(els.clearStatus, "Could not clear saved ratings.", "err");
    }
    els.clearBtn.focus();
  });
}

function getElements() {
  return {
    progressText: document.getElementById("progress-text"),
    progressFill: document.getElementById("progress-fill"),
    successPanel: document.getElementById("success-panel"),
    tmdb: {
      source: "TMDB",
      number: "1",
      keyField: "tmdbKey",
      verifiedField: "tmdbVerified",
      card: document.getElementById("tmdb-card"),
      badge: document.getElementById("tmdb-step-badge"),
      donePill: document.getElementById("tmdb-done-pill"),
      form: document.getElementById("tmdb-form"),
      input: document.getElementById("tmdb-key"),
      reveal: document.getElementById("tmdb-reveal"),
      submit: document.getElementById("tmdb-submit"),
      status: document.getElementById("tmdb-status"),
    },
    mdblist: {
      source: "MDBList",
      number: "2",
      keyField: "mdblistKey",
      verifiedField: "mdblistVerified",
      card: document.getElementById("mdblist-card"),
      badge: document.getElementById("mdblist-step-badge"),
      donePill: document.getElementById("mdblist-done-pill"),
      form: document.getElementById("mdblist-form"),
      input: document.getElementById("mdblist-key"),
      reveal: document.getElementById("mdblist-reveal"),
      submit: document.getElementById("mdblist-submit"),
      status: document.getElementById("mdblist-status"),
    },
    enabledToggle: document.getElementById("enabled-toggle"),
    savedSummary: document.getElementById("saved-summary"),
    clearBtn: document.getElementById("clear-btn"),
    clearStatus: document.getElementById("clear-status"),
    clearConfirm: document.getElementById("clear-confirm"),
    clearConfirmBtn: document.getElementById("clear-confirm-btn"),
    clearCancelBtn: document.getElementById("clear-cancel-btn"),
  };
}

async function init() {
  const els = getElements();
  const state = { tmdbKey: "", mdblistKey: "", tmdbVerified: false, mdblistVerified: false, correctionCount: 0 };
  const refresh = () => renderProgress(els, state);

  bindRevealButton(els.tmdb.input, els.tmdb.reveal, "TMDB key");
  bindRevealButton(els.mdblist.input, els.mdblist.reveal, "MDBList key");
  bindStepForm(els.tmdb, state, refresh);
  bindStepForm(els.mdblist, state, refresh);
  bindClearControls(els, () => state.correctionCount);

  els.enabledToggle.addEventListener("change", async () => {
    await sendMessage({ type: "saveSettings", enabled: els.enabledToggle.checked });
  });

  const saved = await sendMessage({ type: "getOptionsState" });
  state.tmdbKey = saved.tmdbKey || "";
  state.mdblistKey = saved.mdblistKey || "";
  state.tmdbVerified = Boolean(saved.tmdbVerified && state.tmdbKey);
  state.mdblistVerified = Boolean(saved.mdblistVerified && state.mdblistKey);
  state.correctionCount = Number.isFinite(saved.correctionCount) ? saved.correctionCount : 0;

  els.tmdb.input.value = state.tmdbKey;
  els.mdblist.input.value = state.mdblistKey;
  if (state.tmdbVerified) setStatus(els.tmdb.status, "Working and saved", "ok");
  if (state.mdblistVerified) setStatus(els.mdblist.status, "Working and saved", "ok");
  els.enabledToggle.checked = typeof saved.enabled === "boolean" ? saved.enabled : true;
  els.savedSummary.textContent = formatSavedSummary(
    Number.isFinite(saved.savedCount) ? saved.savedCount : 0,
    state.correctionCount
  );
  refresh();

  if (location.hash === "#about") {
    document.getElementById("about")?.scrollIntoView({ behavior: "auto" });
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
