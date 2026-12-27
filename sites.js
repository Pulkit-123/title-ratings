// Title tiles on the streaming sites other than Netflix and Prime Video. Loaded before content.js, which mounts the badges.
(() => {
  // "100%-wolf" is not valid encoding; it must not stop the whole page's badges.
  const decoded = (text) => {
    try { return decodeURIComponent(text); } catch { return text; }
  };
  const fromSlug = (slug) => decoded(slug || "").replace(/-/g, " ").trim();
  const tile = (host, id, title, kind) => ({ host, netflixId: id, title, place: "", hints: kind ? { kind, year: "", cast: [] } : undefined });
  const all = (selector) => [...document.querySelectorAll(selector)];

  // The big banner is not a card: its title is the picture of the title's logo.
  function hotstarBanner() {
    return all('[data-testid="masthead-title-cutout"]').map((logo) => {
      const title = logo.querySelector("img[alt]")?.getAttribute("alt");
      if (!title) return null;
      const info = logo.closest('[data-testid="masthead-container-content-info-container"]')?.textContent || "";
      const year = /\b(?:19|20)\d\d\b/.exec(info)?.[0] || "";
      return { ...tile(logo, `hs:banner:${title.toLowerCase()}`, title), hints: { kind: "", year, cast: [] } };
    });
  }

  // Cards are clickable blocks labelled "Name,Movie" or "Name,Show".
  function hotstar() {
    return [...hotstarBanner(), ...hotstarCards()];
  }

  function hotstarCards() {
    return all('[data-testid="tray-card-default"] [data-testid="action"][aria-label]').map((card) => {
      const [, title, type] = /^(.*),\s*(Movie|Show)$/i.exec(card.getAttribute("aria-label")) || [];
      if (!title) return null;
      const kind = type.toLowerCase() === "movie" ? "Film" : "Series";
      // The artwork file name tells apart two films that share a name.
      const art = (card.querySelector("img")?.getAttribute("src") || "").split("?")[0].split("/").pop();
      return tile(card, `hs:${kind}:${title.toLowerCase()}:${art}`, title.trim(), kind);
    });
  }

  // Banner slides have no link: the name is on the picture and the type is in the words.
  function appleBanner() {
    return all('[data-testid="epic-stage-item"]').map((stage) => {
      const slide = stage.closest("li");
      const kind = /(TV Show|Movie)\s*·/.exec(slide?.textContent || "")?.[1];
      const title = kind && slide.querySelector("img[alt], [aria-label]");
      const name = title?.getAttribute("alt") || title?.getAttribute("aria-label");
      if (!name) return null;
      return { ...tile(slide, `atv:banner:${name.toLowerCase()}`, name, kind === "Movie" ? "Film" : "Series"), place: "nro-on-hero", hero: true };
    });
  }

  // Artwork links: /in/movie/the-name/umc.cmc.ID and /in/show/the-name/umc.cmc.ID.
  function apple() {
    return [...appleBanner(), ...appleCards()];
  }

  function appleCards() {
    return all('a[href*="/movie/"], a[href*="/show/"]').map((link) => {
      const [, type, slug, id] = /\/(movie|show)\/([^/]+)\/(umc\.[\w.]+)/.exec(link.getAttribute("href")) || [];
      if (!id || !link.querySelector('[data-testid="artwork-component"]')) return null;
      return tile(link.parentElement, `atv:${id}`, fromSlug(slug), type === "movie" ? "Film" : "Series");
    });
  }

  // Series cards; links to single episodes are left alone.
  function crunchyroll() {
    return all('a[href*="/series/"]').map((link) => {
      const [, id, slug] = /\/series\/(\w+)\/([^/?#]+)/.exec(link.getAttribute("href")) || [];
      const card = id && link.closest('[class*="browse-card--"], [class*="browse-card-static--"]');
      if (!card) return null;
      // Anime: the Japanese original, not a live-action remake of the same name.
      return { ...tile(card, `cr:${id}`, fromSlug(slug), "Series"), hints: { kind: "Series", year: "", cast: [], language: "ja" } };
    });
  }

  // Sites whose title pages have their own address. Menu links are too small to count as tiles.
  const isTile = (el, minHeight = 80) => {
    const box = el.getBoundingClientRect();
    return box.width >= 100 && box.height >= minHeight;
  };
  // Pictures that are decoration, not the title's artwork.
  const NOT_A_TITLE = /\ba special look\b|episode\s*no\.?\s*\d|^(banner\b|play_?icon|premium icon|logo\b|thumbnail$|coverposter$)|[_ ](icon|badge)$/i;

  // "View Love Has Fireworks", "link to Silo", "thumbnail - Loki" and "Pink (2016)" all need tidying.
  function named(link, fallback, { useText, noAlt, prefix }) {
    const alts = noAlt ? [] : [...link.querySelectorAll("img[alt]")].map((img) => img.getAttribute("alt"));
    const labels = [link.getAttribute("aria-label"), ...alts];
    if (useText) labels.push(link.textContent);
    const tidy = (label) => (label || "").trim().replace(prefix || /^(View |thumbnail - )/i, "").trim();
    const text = labels.map(tidy).find((label) => label && !NOT_A_TITLE.test(label)) || "";
    const [, title, year] = /^(.*?)(?:\s*\((\d{4})\))?$/.exec(text) || [];
    return title ? { title, year: year || "" } : { title: fallback, year: "" };
  }
  const kindOf = (type) => (!type ? "" : /^(movie|film)/.test(type) ? "Film" : "Series");

  // Each pattern names the parts of a title page address: type, slug and id, where the site has them.
  const byAddress = (site, pattern, options = {}) => () =>
    all("a[href]").map((link) => {
      const found = pattern.exec(link.getAttribute("href"))?.groups;
      if (!found || (options.skip && link.closest?.(options.skip)) || link.closest?.(".slick-cloned")) return null;
      // Some carousels wrap each slide in a link with no height; the slide is what shows.
      const slide = isTile(link, options.minHeight) ? null : link.closest?.(".slick-slide");
      if (!isTile(slide || link, options.minHeight)) return null;
      const slugYear = found.year && Number(found.year) <= new Date().getFullYear() ? found.year : "";
      const slug = found.year && !slugYear ? `${found.slug}-${found.year}` : found.slug;
      const { title, year } = named(link, fromSlug(slug), options);
      if (!title) return null;
      const inner = link.firstElementChild;
      const host = slide || (inner && isTile(inner) && getComputedStyle(link).display === "inline" ? inner : link);
      const item = tile(host, `${site}:${found.id || found.slug}`, title);
      const box = host.getBoundingClientRect();
      item.hero = box.width >= 600 && box.height >= 300;
      item.place = item.hero ? "nro-on-hero" : options.place || "";
      item.hints = { kind: kindOf(found.type), year: year || slugYear, cast: [], ...(options.language && { language: options.language }) };
      return item;
    });

  // Some banners link only from a Watch Now button (sometimes not even a link), so the block around it is the banner.
  function watchNowBanners(prefix, language) {
    return all("a[href], button").map((button) => {
      if (!/^watch now$/i.test((button.textContent || "").trim())) return null;
      let block = button.parentElement;
      while (block && !isTile(block, 300)) block = block.parentElement;
      if (!block) return null;
      const found = /\/(movies|web-series|tv-shows)\/(?:details\/)?([^/?]+)\/(0-[\w-]+)/.exec(button.getAttribute("href") || "");
      const title = block.querySelector('img[alt]:not([alt=""])')?.getAttribute("alt") || fromSlug(found?.[2]);
      if (!title) return null;
      const text = block.textContent || "";
      const kind = kindOf(found?.[1]) || (/TV Show|Web Series/.test(text) ? "Series" : /Movie/.test(text) ? "Film" : "");
      const year = /(?<!\d)(?:19|20)\d\d/.exec(text)?.[0] || "";
      return { ...tile(block, `${prefix}:banner:${found?.[3] || title.toLowerCase()}`, title), place: "nro-on-hero", hero: true, hints: { kind, year, cast: [], ...(language && { language }) } };
    });
  }

  const zee5Cards = byAddress("z5", /\/(?<type>movies|web-series|tv-shows)\/details\/(?<slug>[^/]+)\/(?<id>[\w-]+)/, { place: "nro-at-left" });
  const zee5 = () => [...watchNowBanners("z5"), ...zee5Cards()];

  // hoichoi addresses are wrapped in a query string, so the card's own marker is used instead.
  function hoichoi() {
    return [...watchNowBanners("hc", "bn"), ...hoichoiCards()];
  }

  function hoichoiCards() {
    return all('a[data-testid^="tray-media-card-"]').map((link) => {
      const title = link.querySelector("img[alt]")?.getAttribute("alt");
      const kind = /(%2F|\/)shows(%2F|\/)/i.test(link.getAttribute("href") || "") ? "Series" : "Film";
      if (!title || !isTile(link)) return null;
      return { ...tile(link, `hc:${link.getAttribute("data-testid")}`, title, kind), hints: { kind, year: "", cast: [], language: "bn" } };
    });
  }

  const hbo = byAddress("hbo", /\/(?<type>movie|show)\/(?<id>[0-9a-f]{8}-[0-9a-f-]+)/, { useText: true });

  // aha's large posters are clickable blocks rather than links, named only by their picture.
  const ahaLinks = byAddress("aha", /\/(?<type>movie|webseries)\/(?<slug>[^/?]+)/);
  function aha() {
    const posters = all("img[alt]").map((img) => {
      const box = img.getBoundingClientRect();
      if (box.width < 100 || box.height < 150 || img.closest("a") || NOT_A_TITLE.test(img.alt) || !img.alt) return null;
      return tile(img.parentElement, `aha:${img.alt.toLowerCase()}`, img.alt);
    });
    return [...ahaLinks(), ...posters];
  }

  const SITES = {
    "www.hotstar.com": hotstar,
    "www.jiohotstar.com": hotstar,
    "tv.apple.com": apple,
    "www.crunchyroll.com": crunchyroll,
    "hoichoi.tv": hoichoi,
    "www.hoichoi.tv": hoichoi,
    // SonyLIV keeps a hidden preview card per tile; a badge on it floats over the banner.
    "www.sonyliv.com": byAddress("liv", /\/(?<type>movies|shows)\/(?<slug>[^/?]+)-(?<id>\d+)/, { skip: ".extra_items_revamp" }),
    "www.zee5.com": zee5,
    "www.manoramamax.com": byAddress("mm", /\/(?<type>movies|programs)\/detail\/(?<id>\d+)\/(?<slug>[^/?]+)/, { place: "nro-at-left", language: "ml" }),
    "watch.plex.tv": byAddress("px", /\/(?<type>movie|show)\/(?<slug>[^/?]+)/),
    "www.viki.com": byAddress("vk", /\/(?<type>movies|tv)\/(?<id>\d+c)(?:-(?<slug>[^/?]+))?/),
    "mubi.com": byAddress("mubi", /\/(?<type>films|series)\/(?<slug>[^/?]+?)(?:-(?<year>(?:19|20)\d\d))?(?:$|[/?])/),
    // Not yet run on the site itself: patterns from a second reader, none of these opens from India.
    "www.aha.video": aha,
    "www.sunnxt.com": byAddress("sun", /-(?<type>movie|serial)-(?<slug>[^/]+?)(?:-(?<year>(?:19|20)\d\d))?\/detail\/(?<id>\d+)/),
    "www.hbomax.com": hbo,
    "play.hbomax.com": hbo,
    "www.paramountplus.com": byAddress("pmt", /\/(?<type>movies\/video|shows)\/(?<slug>[\w-]+)\/?$/),
    "www.peacocktv.com": byAddress("pck", /\/watch-online\/(?<type>movies|tv)\/(?<slug>[^/]+)\/(?<id>[0-9a-f-]{36})/, { useText: true, noAlt: true }),
    "www.hulu.com": byAddress("hulu", /\/(?<type>movie|series)\/(?<slug>[^/?]+?)-(?<id>[0-9a-f]{8}-[0-9a-f-]+)/, { prefix: /^(link to |Play )|\s*\|.*$/gi }),
    "www.disneyplus.com": byAddress("dp", /\/browse\/(?<id>entity-[0-9a-f-]+)/),
  };
  const find = SITES[location.hostname] || (() => []);

  function surfaces() {
    const byHost = new Map();
    const banners = new Set();
    for (const item of find()) {
      if (!item || byHost.has(item.host)) continue;
      // One banner film may be linked twice, by its picture and by its words.
      if (item.hero) {
        if (banners.has(item.netflixId)) continue;
        banners.add(item.netflixId);
      }
      // A card with a picture link and an overlay link gets one badge.
      const twin = [...byHost.values()].some((kept) => kept.netflixId === item.netflixId && kept.host.parentElement && kept.host.parentElement === item.host.parentElement && kept.host.parentElement.children?.length === 2);
      if (!twin) byHost.set(item.host, item);
    }
    return [...byHost.values()];
  }

  // No "cannot read titles" notice here: many pages on these sites have no titles at all.
  globalThis.nroSite = { surfaces, isBrowsePage: () => false };
})();
