import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../sites.js", import.meta.url), "utf8");
function run(hostname, nodes, banners = [], display = "block") {
  const querySelectorAll = (selector) => (/masthead-title-cutout|epic-stage-item/.test(selector) ? banners : nodes);
  const context = { location: { hostname }, document: { querySelectorAll }, getComputedStyle: () => ({ display }) };
  vm.runInNewContext(SOURCE, context);
  return context.nroSite.surfaces();
}
const node = (attrs, extra = {}) => ({ getAttribute: (name) => attrs[name] ?? null, ...extra });

test("JioHotstar cards give title and type; other kinds are skipped", () => {
  const art = (src) => ({ querySelector: () => ({ getAttribute: () => src }) });
  const found = run("www.hotstar.com", [node({ "aria-label": "Koffee With Karan,Show" }, art("/a.jpg")), node({ "aria-label": "Final,Sport" }, art("/b.jpg"))]);
  assert.equal(found.length, 1);
  assert.equal(found[0].title, "Koffee With Karan");
  assert.equal(found[0].hints.kind, "Series");
});

test("Apple TV takes the title from the artwork link", () => {
  const link = node({ href: "/in/show/ted-lasso/umc.cmc.vtoh0" }, { querySelector: () => ({}), parentElement: {} });
  const [tile] = run("tv.apple.com", [link]);
  assert.equal(tile.title, "ted lasso");
  assert.equal(tile.netflixId, "atv:umc.cmc.vtoh0");
});

test("Crunchyroll gives one badge per series card", () => {
  const card = {};
  const link = () => node({ href: "/series/GRMG8ZQZR/one-piece" }, { closest: () => card });
  const found = run("www.crunchyroll.com", [link(), link()]);
  assert.equal(found.length, 1);
  assert.equal(found[0].title, "one piece");
});

const card = (attrs, alt = null) => node(attrs, {
  getBoundingClientRect: () => ({ width: 200, height: 300 }),
  querySelectorAll: () => [].concat(alt ?? []).map((text) => ({ getAttribute: () => text })),
  closest: () => null,
});

test("address-based sites read title, kind and year", () => {
  const one = (host, attrs, alt) => run(host, [card(attrs, alt)])[0];
  const liv = one("www.sonyliv.com", { href: "/shows/master-chef-1790007909/dairy-10905604" }, "Master Chef");
  assert.deepEqual([liv.title, liv.netflixId, liv.hints.kind], ["Master Chef", "liv:1790007909", "Series"]);
  assert.equal(one("www.zee5.com", { href: "/movies/details/tony/0-0-1z51125494" }, "Tony").hints.kind, "Film");
  assert.equal(one("www.manoramamax.com", { href: "/movies/detail/1/orijinal" }, "Banner 5").title, "orijinal");
  const plex = one("watch.plex.tv", { href: "/movie/pink-2016-1", "aria-label": "Pink (2016)" });
  assert.deepEqual([plex.title, plex.hints.year], ["Pink", "2016"]);
  assert.equal(one("www.viki.com", { href: "https://www.viki.com/tv/40422c-love", "aria-label": "View Love Has Fireworks" }).title, "Love Has Fireworks");
  const mubi = one("mubi.com", { href: "/en/in/films/the-lighthouse-2018" });
  assert.deepEqual([mubi.title, mubi.hints.year], ["the lighthouse", "2018"]);
});

test("menu links are not tiles", () => {
  const link = node({ href: "/movies/summer-1590016875" }, { getBoundingClientRect: () => ({ width: 90, height: 30 }) });
  assert.equal(run("www.sonyliv.com", [link]).length, 0);
});

test("decoration pictures are not taken as the title", () => {
  const [tile] = run("www.sonyliv.com", [card({ href: "/movies/aaram-1590016880" }, ["Premium Icon", "play_icon", "Aaram"])]);
  assert.equal(tile.title, "Aaram");
});

test("hoichoi cards are found on both addresses", () => {
  const link = node({ href: "/?permalink=%2Fshows%2Ffeluda", "data-testid": "tray-media-card-feluda" }, {
    getBoundingClientRect: () => ({ width: 227, height: 130 }),
    querySelector: () => ({ getAttribute: () => "Feluda" }),
  });
  const [tile] = run("hoichoi.tv", [link]);
  assert.deepEqual([tile.title, tile.hints.kind], ["Feluda", "Series"]);
});

test("cases found on the live international sites", () => {
  const one = (host, attrs, alt, extra) => run(host, [Object.assign(card(attrs, alt), extra)])[0];
  const id = "eaf72582-cf09-330f-b8a2-066483aaaaaa";
  const peacock = one("www.peacocktv.com", { href: `/watch-online/movies/fast-and-furious-6/${id}` }, "Universal Pictures", { textContent: "Fast & Furious 6" });
  assert.deepEqual([peacock.title, peacock.hints.kind], ["Fast & Furious 6", "Film"]);
  assert.equal(one("www.hulu.com", { href: `/movie/avengers-${id}`, "aria-label": "Play Avengers: Doomsday | A Special Look" }).title, "Avengers: Doomsday");
  const sun = one("www.sunnxt.com", { href: "/tamil-movie-master-2021/detail/55" }, ["coverposter", "free_badge"]);
  assert.deepEqual([sun.title, sun.hints.year], ["master", "2021"]);
});

test("a slug with a bare percent sign does not stop the page", () => {
  const [tile] = run("www.zee5.com", [card({ href: "/movies/details/100%-wolf/0-0-1" })]);
  assert.equal(tile.title, "100% wolf");
});

test("two same-name films on JioHotstar are kept apart", () => {
  const film = (src) => node({ "aria-label": "Drishyam,Movie" }, { querySelector: () => ({ getAttribute: () => src }) });
  const ids = run("www.hotstar.com", [film("/x/2013.jpg?w=1"), film("/x/2015.jpg?w=1")]).map((t) => t.netflixId);
  assert.equal(new Set(ids).size, 2);
});

test("JioHotstar's banner is read from the title logo", () => {
  const logo = { querySelector: () => ({ getAttribute: () => "Ramayana" }), closest: () => ({ textContent: "2026 U 3h 22m" }) };
  const [banner] = run("www.hotstar.com", [], [logo]);
  assert.deepEqual([banner.title, banner.hints.year], ["Ramayana", "2026"]);
});

test("a banner gets one badge, on a block with a box, clear of the header", () => {
  const sized = (width, height) => ({ getBoundingClientRect: () => ({ width, height }) });
  const hero = (inner) => ({ ...card({ href: "/movies/desu7-1590016856" }, "DeSu7"), ...sized(1335, 778), firstElementChild: inner });
  const inner = sized(1335, 778);
  const found = run("www.sonyliv.com", [hero(inner), hero(sized(1124, 369))], [], "inline");
  assert.equal(found.length, 1);
  assert.equal(found[0].host, inner);
  assert.equal(found[0].place, "nro-on-hero");
});

test("viki posters without a name in the address, clones, videos and slides", () => {
  assert.equal(run("www.viki.com", [card({ href: "/tv/41220c", "aria-label": "View Speed and Love" })])[0].title, "Speed and Love");
  const clone = { ...card({ href: "/movies/detail/1/orijinal" }), closest: (selector) => (selector === ".slick-cloned" ? {} : null) };
  assert.equal(run("www.manoramamax.com", [clone]).length, 0);
  assert.equal(run("www.disneyplus.com", [card({ href: "/browse/entity-1a2b" }, "Ahsoka Season 2 | A Special Look")]).length, 0);
  const slide = { getBoundingClientRect: () => ({ width: 1585, height: 777 }) };
  const flat = { ...card({ href: "/tamil-movie-titanic-2026/detail/288142" }, "Titanic"), getBoundingClientRect: () => ({ width: 1585, height: 0 }), closest: (selector) => (selector === ".slick-slide" ? slide : null) };
  assert.equal(run("www.sunnxt.com", [flat])[0].host, slide);
});

test("ZEE5's banner is read from its Watch Now button", () => {
  const block = { getBoundingClientRect: () => ({ width: 1148, height: 578 }), querySelector: () => ({ getAttribute: () => "Fab5" }), textContent: "2026 Kids" };
  const link = node({ href: "/kidz/web-series/fab5/0-6-4z5882357" }, { textContent: "Watch Now", parentElement: block, getBoundingClientRect: () => ({ width: 145, height: 48 }) });
  const [banner] = run("www.zee5.com", [link]);
  assert.deepEqual([banner.host, banner.title, banner.hints.kind, banner.hints.year], [block, "Fab5", "Series", "2026"]);
});

test("Apple TV's banner slides are read; the sign-up slide is not", () => {
  const stage = (text, name) => ({ closest: () => ({ textContent: text, querySelector: () => ({ getAttribute: () => name }) }) });
  const found = run("tv.apple.com", [], [stage("Watch Apple Originals", "Watch Apple Originals"), stage("The Studio TV Show\u00a0· Comedy", "The Studio")]);
  assert.equal(found.map((item) => `${item.title}/${item.hints.kind}/${item.place}`).join(), "The Studio/Series/nro-on-hero");
});

test("hoichoi's banner is read and marked Bengali", () => {
  const block = { getBoundingClientRect: () => ({ width: 1440, height: 722 }), querySelector: () => ({ getAttribute: () => "The Eken" }), textContent: "Detective20261 hr 57 min" };
  const link = node({ href: "/login?redirect=%2F" }, { textContent: "Watch Now", parentElement: block, querySelector: () => null });
  const [banner] = run("hoichoi.tv", [link]);
  assert.deepEqual([banner.title, banner.hints.year, banner.hints.language, banner.place].join(), "The Eken,2026,bn,nro-on-hero");
});
