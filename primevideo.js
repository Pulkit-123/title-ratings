// Where Prime Video keeps titles. Loaded before content.js, which mounts the badges.
(() => {
  const idFromHref = (href) => {
    const id = /\/detail\/([A-Z0-9]+)/i.exec(href || "")?.[1];
    return id ? `pv:${id}` : "";
  };

  // "Call Me Bae - Season 2" is looked up as the series.
  const cleanTitle = (raw) => String(raw || "").replace(/\s*\(4K UHD\)/i, "").replace(/\s*[-–:,]?\s*\bSeason\s+\d+.*$/i, "").trim();
  const yearIn = (text) => /(?:19|20)\d\d/.exec(text || "")?.[0] || "";
  const textOf = (root, selector) => root.querySelector(selector)?.textContent || "";
  const KINDS = { Movie: "Film", "TV Show": "Series" };

  // Cards state their title and type; the year shows once a card grows on hover.
  function card(article) {
    const link = article.querySelector('a[href*="/detail/"]');
    const netflixId = idFromHref(link?.getAttribute("href"));
    const title = cleanTitle(article.getAttribute("data-card-title") || link?.getAttribute("aria-label"));
    if (!netflixId || !title) return null;
    const shot = article.querySelector('[data-testid="packshot"]');
    const host = shot && !shot.closest("a") ? shot : article;
    const kind = KINDS[article.getAttribute("data-card-entity-type")] || "";
    const year = yearIn(textOf(article, '[data-testid="release-year"]'));
    const hints = kind || year ? { kind, year, cast: [] } : undefined;
    return { host, netflixId, title, hints, place: year ? "nro-large" : "" };
  }

  // A title's own page: the full view.
  function detail() {
    const netflixId = idFromHref(location.pathname);
    const heading = netflixId && document.querySelector('h1[data-automation-id="title"]');
    if (!heading) return null;
    const title = cleanTitle(heading.textContent || heading.querySelector("img[alt]")?.getAttribute("alt"));
    if (!title) return null;
    const castRow = [...document.querySelectorAll("dl")].map((node) => node.textContent).find((text) => text.startsWith("Cast"));
    const cast = (castRow || "").replace(/^Cast/, "").split(",").map((name) => name.trim()).filter(Boolean);
    const kind = document.querySelector('[data-automation-id="btf-episodes-tab"]') ? "Series" : "Film";
    const year = yearIn(textOf(document, '[data-automation-id="release-year-badge"]'));
    return { host: heading.parentElement, netflixId, title, place: "nro-inline nro-large nro-full", hints: { kind, year, cast, opened: true } };
  }

  const surfaces = () => [...[...document.querySelectorAll("article")].map(card), detail()].filter(Boolean);
  const isBrowsePage = (p) => !p.startsWith("/region") && !p.startsWith("/offers") && !p.startsWith("/settings");

  globalThis.nroSite = { idFromHref, surfaces, isBrowsePage };
})();
