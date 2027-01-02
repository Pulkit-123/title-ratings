# Title Ratings

Chrome Manifest V3 extension that shows IMDb, Rotten Tomatoes, Metacritic, and Letterboxd ratings on Netflix, Prime Video, JioHotstar, SonyLIV, ZEE5, ManoramaMAX, hoichoi, Apple TV, Crunchyroll, Plex, Viki and MUBI title tiles (Aha, Sun NXT, HBO Max, Paramount+, Peacock, Hulu and Disney+ are included but not yet verified) using your own free TMDB and MDBList keys. Plain JavaScript, no build step, no dependencies.

## Features
- One calm dark badge at the top right of each tile (numbers only, for example `8.4` and `89%`; hover for names and more scores).
- Hover or keyboard-focus card with matched title, year, `Film`/`Series`, IMDb score with vote count, RT critics, RT audience, Metacritic, Letterboxd (each only when present), `Wrong title?`, `Search Google`, and `Data via MDBList`. Unpinned cards close on blur, mouse leave, Escape, or outside click.
- Strict matching: only shows a rating on a confident match; otherwise shows `?` with up to 5 candidates.
- Remembers manual title picks (`netflixId -> TMDB ID`), capped at 500 entries. Picks without a saved timestamp are treated as recent so legacy manual picks are never evicted before older dated picks.
- Saved ratings refresh after 6 days and are kept at most 7 days (MDBList rule); unrated/unmatched entries are rechecked after 1 day. Stale entries within the 7-day cap stay visible if a refresh fails; expired entries are pruned on write (capped at 2,000 entries).
- Merges duplicate in-flight lookups, limits concurrency to 3 (in `src/resolver.mjs`), and only looks up tiles near the viewport. After key changes or clearing saved ratings, offscreen tiles keep their prior settled badge instead of getting stuck on a loading badge and re-arm `IntersectionObserver`.
- Opens the guided setup page automatically on first install, with numbered step cards, progress indicator, show/hide key fields, `Test and save`, and a success panel with `Open Netflix`.
- A screen-by-screen key guide with real, cropped screenshots (`guide.html`, pictures in `guide/`, checked 2 Jan 2027), with paste boxes that test and save each key.
- Toolbar popup with badge on/off switch, setup status for TMDB and MDBList, `Finish setup` or `Settings` button, and `About` link.
- Follows system light and dark mode on the setup/settings page and toolbar popup, respects reduced motion, and keeps all keys in `chrome.storage.local`.

Made by PkA Studios. MIT licence.

## Install from the Chrome Web Store
[Add Title Ratings to Chrome](https://chromewebstore.google.com/detail/title-ratings/cigohjgdnklhjeiehndgagmoapogopdd). The setup page opens automatically; then get your free keys (below).

## Load unpacked in Chrome (from source)
1. `manifest.json` declares `icons/icon16.png`, `icons/icon48.png`, and `icons/icon128.png`. To regenerate those PNGs from `icons/make-icons.mjs`:
   ```sh
   node icons/make-icons.mjs
   ```
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select this folder.
5. On first install, the setup page opens automatically. Click the extension toolbar icon anytime to toggle badges or open settings.

## Get your free keys
- **TMDB** (title search): create a free account at [themoviedb.org/signup](https://www.themoviedb.org/signup), then visit [themoviedb.org/settings/api](https://www.themoviedb.org/settings/api) on desktop. Accept the terms, fill in the request form, and paste either your **v3 API key** or **v4 read access token**.
- **MDBList** (IMDb, Rotten Tomatoes critics & audience, Metacritic, and Letterboxd ratings): sign in at [mdblist.com](https://mdblist.com), open [mdblist.com/preferences/](https://mdblist.com/preferences/), and copy your API key from the API section (free tier: 1,000 lookups/day).

Click **Test and save** on each step card. Both keys are verified before saving.

## What is sent where (privacy)
- **TMDB** (`api.themoviedb.org`): receives only title names (to search), plus your TMDB key/token. No country or language filter is applied.
- **MDBList** (`api.mdblist.com`): receives only TMDB IDs (and media type `movie`/`show`), plus your MDBList key.
- **Browser storage** (`chrome.storage.local`): stores your keys, verification state, on/off setting, saved ratings (at most 7 days), and manual title picks locally. No browsing history, title IDs, or page URLs leave your browser.
- **Search Google** links open only when you click them.

## Demo pages
Serve this folder over HTTP to inspect every view without signing into Netflix:
```sh
python3 -m http.server 8000
```
- Browse page with every badge state and an open card: `http://localhost:8000/demo/index.html`
- Setup & settings page: `http://localhost:8000/demo/options.html?state=empty`, `?state=half`, or `?state=done`
- Step-by-step guide: `http://localhost:8000/demo/guide.html?state=empty` or `?state=done`
- Toolbar popup: `http://localhost:8000/demo/popup.html?state=empty`, `?state=half`, or `?state=done`

## Tests
```sh
node --test
```

## Credits
- This extension uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.
- [Data via MDBList](https://mdblist.com).
