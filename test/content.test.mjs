import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONTENT_SOURCE = ["netflix.js", "badge.js", "content.js"].map((file) => readFileSync(join(ROOT, file), "utf8")).join("\n");

function matchesPart(node, part) {
  if (part === "a") return node.tagName === "A";
  if (part.startsWith(".")) return node.classList.contains(part.slice(1));
  if (part === '[data-uia*="title-card"]') {
    return (node.getAttribute("data-uia") || "").includes("title-card");
  }
  return false;
}

class MockElement {
  constructor(tagName, bodyRef) {
    this.tagName = String(tagName).toUpperCase();
    this._bodyRef = bodyRef;
    this.parentElement = null;
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this.listeners = new Map();
    this.textContent = "";
    this.className = "";
    this.id = "";
    this.type = "";
    this.classList = {
      add: (...names) => this._addClasses(names),
      remove: (...names) => this._removeClasses(names),
      contains: (name) => this._classSet().has(name),
    };
  }

  _classSet() {
    return new Set(this.className.split(/\s+/).filter(Boolean));
  }

  _addClasses(names) {
    const set = this._classSet();
    for (const name of names) if (name) set.add(name);
    this.className = [...set].join(" ");
  }

  _removeClasses(names) {
    const set = this._classSet();
    for (const name of names) set.delete(name);
    this.className = [...set].join(" ");
  }

  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this._bodyRef()) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  setAttribute(name, value) {
    const str = String(value);
    this.attributes.set(name, str);
    if (name === "class") this.className = str;
    if (name === "id") this.id = str;
  }

  getAttribute(name) {
    if (name === "class") return this.className;
    if (name === "id") return this.id;
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  append(...nodes) {
    for (const node of nodes) {
      const child = typeof node === "string" ? createTextNode(node) : node;
      if (child.parentElement) child.remove();
      child.parentElement = this;
      this.children.push(child);
    }
  }

  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx !== -1) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    this.append(...nodes);
  }

  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  closest(selector) {
    const parts = selector.split(",").map((s) => s.trim()).filter(Boolean);
    let cur = this;
    while (cur && cur.tagName) {
      if (parts.some((p) => matchesPart(cur, p))) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector() {
    return null;
  }

  getBoundingClientRect() {
    return { left: 10, top: 10, right: 120, bottom: 40, width: 110, height: 30 };
  }

  focus() {}

  addEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  dispatchEvent(event) {
    const ev = {
      ...event,
      target: this,
      stopPropagation() {},
      preventDefault() {},
    };
    for (const fn of this.listeners.get(ev.type) || []) fn(ev);
  }
}

function createTextNode(text) {
  return {
    nodeType: 3,
    textContent: String(text),
    parentElement: null,
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx !== -1) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    },
  };
}

function collectText(node) {
  if (!node) return "";
  if (node.nodeType === 3) return node.textContent || "";
  if (!node.children || node.children.length === 0) return node.textContent || "";
  return node.children.map(collectText).join("");
}

function createMockChrome(messages, storageListeners) {
  return {
    runtime: {
      lastError: null,
      sendMessage(payload, cb) {
        messages.push(payload);
        if (payload.type === "getEnabled") cb({ enabled: true });
        else if (payload.type === "lookupTile") {
          cb({
            status: "rated",
            netflixId: payload.netflixId,
            matchedTitle: payload.title,
            year: "2023",
            kind: "Film",
            imdbRating: "8.4",
            imdbVotes: "10,000",
            rt: "90%",
            rtAudience: "93%",
            metascore: "76",
            letterboxd: "4.1",
          });
        } else cb({ ok: true });
      },
    },
    storage: {
      onChanged: {
        addListener: (fn) => storageListeners.push(fn),
      },
    },
  };
}

function createFakeObserverClass(observers) {
  return class FakeIntersectionObserver {
    constructor(callback) {
      this.callback = callback;
      this.observed = new Set();
      observers.push(this);
    }
    observe(el) { this.observed.add(el); }
    unobserve(el) { this.observed.delete(el); }
    intersect(targets) {
      this.callback(targets.map((target) => ({ target, isIntersecting: true })));
    }
  };
}

function createTileHelpers(body, links, bodyRef) {
  const addTile = (id, title, { hostClass = "title-card-container", linkClass = "" } = {}) => {
    const host = new MockElement("div", bodyRef);
    if (hostClass) host.className = hostClass;
    const link = new MockElement("a", bodyRef);
    if (linkClass) link.className = linkClass;
    link.setAttribute("href", `/watch/${id}`);
    link.setAttribute("aria-label", title);
    host.append(link);
    body.append(host);
    links.push(link);
    return { host, link };
  };
  const addDetachedLink = (id, title) => {
    const link = new MockElement("a", bodyRef);
    link.setAttribute("href", `/watch/${id}`);
    link.setAttribute("aria-label", title);
    links.push(link);
    return link;
  };
  return { addTile, addDetachedLink };
}

function createHarness() {
  const bodyRef = () => body;
  const body = new MockElement("body", bodyRef);
  const links = [];
  const messages = [];
  const storageListeners = [];
  const observers = [];
  const timers = [];
  const context = {
    location: { href: "https://www.netflix.com/browse", pathname: "/browse" },
    document: {
      readyState: "complete",
      body,
      createElement: (tag) => new MockElement(tag, bodyRef),
      createTextNode,
      querySelector: () => null,
      querySelectorAll: (sel) => (sel.includes("/watch/") ? links : []),
      addEventListener() {},
    },
    chrome: createMockChrome(messages, storageListeners),
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener() {},
    getComputedStyle: () => ({ position: "static" }),
    IntersectionObserver: createFakeObserverClass(observers),
    MutationObserver: class { observe() {} },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout() {},
    URL,
    encodeURIComponent,
  };
  context.window = context;
  const { addTile, addDetachedLink } = createTileHelpers(body, links, bodyRef);
  const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
  return {
    body,
    messages,
    observers,
    timers,
    document: context.document,
    addTile,
    addDetachedLink,
    boot: () => vm.runInNewContext(CONTENT_SOURCE, context),
    flush,
    fireStorageChange: (changes, area = "local") =>
      storageListeners.forEach((fn) => fn(changes, area)),
    findCard: () => body.children.find((c) => c.classList?.contains("nro-card-portal")) || null,
    findBadge: (host) =>
      host.children.find((c) => c.className === "nro-root")?.children[0] || null,
  };
}

test("keyboard-opened card closes on focusout, stays open inside card or when pinned", async () => {
  const h = createHarness();
  const { host } = h.addTile("101", "12th Fail");
  const outside = new MockElement("button", () => h.body);
  h.body.append(outside);
  h.boot();
  await h.flush();

  const badge = h.findBadge(host);
  assert.ok(badge, "expected mounted badge button");

  badge.dispatchEvent({ type: "focus" });
  const card = h.findCard();
  assert.ok(card, "expected card to open on focus");
  assert.equal(badge.getAttribute("aria-expanded"), "true");

  badge.dispatchEvent({ type: "focusout", relatedTarget: outside });
  assert.equal(h.findCard(), null, "expected focus-opened card to close on blur");
  assert.equal(badge.getAttribute("aria-expanded"), "false");

  badge.dispatchEvent({ type: "focus" });
  const reopened = h.findCard();
  assert.ok(reopened);
  badge.dispatchEvent({ type: "focusout", relatedTarget: reopened.children[0] });
  assert.ok(h.findCard(), "expected card to stay open when focus moves inside it");

  reopened.dispatchEvent({ type: "focusout", relatedTarget: outside });
  assert.equal(h.findCard(), null, "expected card to close when focus leaves card");

  badge.dispatchEvent({ type: "click" });
  assert.ok(h.findCard(), "expected click to open pinned card");
  badge.dispatchEvent({ type: "focusout", relatedTarget: outside });
  assert.ok(h.findCard(), "expected pinned card to stay open on blur");
});

test("key change and cleared ratings re-arm IntersectionObserver without leaving offscreen tiles stuck on loading", async () => {
  const h = createHarness();
  const tileA = h.addTile("101", "12th Fail");
  const tileB = h.addTile("102", "Drishyam");
  const tileC = h.addTile("103", "Tumbbad");
  h.boot();
  await h.flush();

  const observer = h.observers[0];
  assert.ok(observer);
  observer.intersect([tileA.host]);
  await h.flush();

  assert.deepEqual(
    h.messages.filter((m) => m.type === "lookupTile").map((m) => m.netflixId),
    ["101"]
  );
  assert.equal(collectText(h.findBadge(tileA.host)), "8.490%");

  h.messages.length = 0;
  h.fireStorageChange({
    settings: {
      oldValue: { tmdbKey: "old", mdblistKey: "ok", enabled: true },
      newValue: { tmdbKey: "new", mdblistKey: "ok", enabled: true },
    },
  });
  await h.flush();

  assert.equal(
    h.messages.filter((m) => m.type === "lookupTile").length,
    0,
    "key change must not immediately look up offscreen tiles"
  );
  assert.equal(
    collectText(h.findBadge(tileA.host)),
    "8.490%",
    "already-settled tile must not flip to loading dots while waiting to intersect"
  );
  assert.equal(observer.observed.has(tileA.host), true);
  assert.equal(observer.observed.has(tileB.host), true);
  assert.equal(observer.observed.has(tileC.host), true);

  observer.intersect([tileA.host]);
  await h.flush();
  assert.deepEqual(
    h.messages.filter((m) => m.type === "lookupTile").map((m) => m.netflixId),
    ["101"]
  );

  h.messages.length = 0;
  h.fireStorageChange({ ratingsClearedAt: { newValue: 1 } });
  await h.flush();
  assert.equal(
    h.messages.filter((m) => m.type === "lookupTile").length,
    0,
    "clearing saved ratings must not immediately look up offscreen tiles"
  );
  assert.equal(observer.observed.has(tileB.host), true);
  assert.equal(observer.observed.has(tileC.host), true);
});

test("rated card shows MDBList sources and credit link", async () => {
  const h = createHarness();
  const { host } = h.addTile("101", "12th Fail");
  h.boot();
  await h.flush();
  h.observers[0].intersect([host]);
  await h.flush();

  const badge = h.findBadge(host);
  assert.equal(collectText(badge), "8.490%");
  assert.match(badge.getAttribute("aria-label"), /IMDb 8\.4, Rotten Tomatoes 90%/);

  badge.dispatchEvent({ type: "click" });
  const cardText = collectText(h.findCard());
  assert.match(cardText, /IMDb/);
  assert.match(cardText, /RT critics/);
  assert.match(cardText, /RT audience/);
  assert.match(cardText, /Metacritic/);
  assert.match(cardText, /Letterboxd/);
  assert.match(cardText, /Data via MDBList/);
});

test("badge button is never mounted inside an anchor element", async () => {
  const h = createHarness();
  const orphan = h.addDetachedLink("999", "Orphan Title");
  const { host: wrapper, link: anchorCard } = h.addTile("888", "Anchor Card", {
    hostClass: "",
    linkClass: "title-card",
  });
  h.boot();
  await h.flush();

  assert.equal(orphan.children.length, 0, "orphan anchor must not contain a badge button");
  assert.equal(anchorCard.children.length, 0, "anchor with tile-card class must not contain a badge button");
  assert.ok(h.findBadge(wrapper), "badge should mount on the wrapper outside the anchor");
});

const noticeShownWith = async (imageCount) => {
  const h = createHarness();
  h.document.images = { length: imageCount };
  h.boot();
  await h.flush();
  for (const { fn, ms } of [...h.timers]) if (ms === 10000) fn();
  return h.body.children.some((c) => c.className === "nro-notice");
};

test("no 'cannot read titles' notice on an error or empty page", async () => {
  assert.equal(await noticeShownWith(2), false);
});

test("a catalogue page whose titles cannot be read still gets the notice", async () => {
  assert.equal(await noticeShownWith(30), true);
});
