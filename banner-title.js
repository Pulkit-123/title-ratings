// Runs in the page's own world: the banner's title exists only in Netflix's React props (its logo is an image).
(() => {
  const tag = () => {
    const banner = document.querySelector('[data-uia="billboard"]');
    const key = banner && Object.keys(banner).find((name) => name.startsWith("__reactFiber"));
    for (let node = key && banner[key], depth = 0; node && depth < 12; node = node.return, depth += 1) {
      const title = node.memoizedProps?.logoFallbackTitle;
      if (typeof title !== "string" || !title) continue;
      if (banner.getAttribute("data-nro-title") !== title) banner.setAttribute("data-nro-title", title);
      return;
    }
  };
  setInterval(tag, 1000);
})();
