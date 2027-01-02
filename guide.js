import { sendMessage, setStatus, testAndSaveKey } from "./src/keys.mjs";
import { stepFromHash } from "./src/steps.mjs";

const screens = [...document.querySelectorAll(".screen")];
const back = document.getElementById("back-btn");
const next = document.getElementById("next-btn");
const finish = document.getElementById("finish-link");
const ids = screens.map((screen) => screen.id);
let current = 0;

// A screen with an unsaved key has "Test and save" as its one filled button.
function paintNext() {
  const form = screens[current].querySelector(".key-form");
  const pending = Boolean(form) && !form.dataset.saved;
  for (const button of [next, finish]) {
    button.classList.toggle("btn-primary", !pending);
    button.classList.toggle("btn-secondary", pending);
  }
  if (form) {
    const submit = form.querySelector('[type="submit"]');
    submit.classList.toggle("btn-primary", pending);
    submit.classList.toggle("btn-secondary", !pending);
  }
}

function show(index, moveFocus) {
  current = index;
  screens.forEach((screen, i) => { screen.hidden = i !== index; });
  back.hidden = index === 0;
  next.hidden = index === screens.length - 1;
  finish.hidden = index !== screens.length - 1;
  document.getElementById("progress-text").textContent =
    `${screens[index].dataset.site}: step ${index + 1} of ${screens.length}`;
  document.getElementById("progress-fill").style.width = `${((index + 1) / screens.length) * 100}%`;
  paintNext();
  if (moveFocus) {
    history.replaceState(null, "", `#${index + 1}`);
    screens[index].querySelector("h2").focus();
    window.scrollTo(0, 0);
  }
}

function bindKeyForm(form, saved) {
  const source = form.dataset.source;
  const input = form.querySelector("input");
  const reveal = form.querySelector("[data-reveal]");
  const submit = form.querySelector('[type="submit"]');
  const status = form.querySelector(".status");
  if (saved) {
    form.dataset.saved = "yes";
    setStatus(status, "Already saved. Paste again only to replace it.", "ok");
  }
  reveal.addEventListener("click", () => {
    const revealing = input.type === "password";
    input.type = revealing ? "text" : "password";
    reveal.textContent = revealing ? "Hide" : "Show";
    reveal.setAttribute("aria-label", `${reveal.textContent} ${source} key`);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    setStatus(status, "Testing…", "");
    const result = await testAndSaveKey(source, input.value.trim());
    submit.disabled = false;
    setStatus(status, result.message, result.ok ? "ok" : "err");
    if (result.ok) form.dataset.saved = "yes";
    paintNext();
  });
}

async function copyValue(button) {
  try {
    await navigator.clipboard.writeText(button.dataset.copy);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Select the text";
  }
  setTimeout(() => { button.textContent = "Copy"; }, 2000);
}

for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", () => copyValue(button));
}
back.addEventListener("click", () => show(current - 1, true));
next.addEventListener("click", () => show(current + 1, true));
window.addEventListener("hashchange", () => show(stepFromHash(location.hash, ids), true));
show(stepFromHash(location.hash, ids), false);

const state = await sendMessage({ type: "getOptionsState" });
for (const form of document.querySelectorAll(".key-form")) {
  const prefix = form.dataset.source.toLowerCase();
  bindKeyForm(form, Boolean(state[`${prefix}Verified`]));
}
paintNext();
