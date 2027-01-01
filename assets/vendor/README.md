# Vendored libraries

Third-party scripts are served from this site rather than a CDN, so the
Content-Security-Policy in `_headers` can allow scripts from `'self'` only and
no outside server can run code next to a signed-in user's session.

| Library | Version | From | License |
|---|---|---|---|
| TradingView Lightweight Charts | 4.2.3 | npm `lightweight-charts@4.2.3`, `dist/lightweight-charts.standalone.production.js` | Apache-2.0 (`LICENSE`) |
| Leaflet | 1.9.4 | npm `leaflet@1.9.4`, `dist/leaflet.js`, `dist/leaflet.css`, `dist/images/` | BSD-2-Clause (`LICENSE`) |
| browser_wasi_shim | 0.4.2 | npm `@bjorn3/browser_wasi_shim@0.4.2`, `dist/*.js` (in-memory WASI file system for the Backtest Lab's WebAssembly server) | MIT OR Apache-2.0 (`LICENSE-MIT`, `LICENSE-APACHE`) |
| IBM Plex Sans / Mono | 6.0.3 / 6.0.2 | npm `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono` (latin subsets; `fonts.css` trimmed to them) | OFL-1.1 (`LICENSE-SANS`, `LICENSE-MONO`) |
| Archivo | 6.0.3 | npm `@fontsource-variable/archivo` (latin subsets; `fonts.css` trimmed and the family named `Archivo`) | OFL-1.1 (`LICENSE`) |

Fonts are self-hosted so that opening a page sends no visitor's IP address to Google.

The script files are byte-for-byte those in the npm tarballs (which is also what
jsDelivr and unpkg serve). To update one:

```bash
npm pack leaflet@<version>
tar xzf leaflet-<version>.tgz
cp package/dist/leaflet.js package/dist/leaflet.css assets/vendor/leaflet-<version>/
```

then point the page at the new folder. The version is in the folder name, so
a browser never mixes an old cached copy with a new page.
