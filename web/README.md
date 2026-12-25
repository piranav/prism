# Prism web UI

Static Vite + React + TypeScript interface for reading Prism `advice.json`, `report.json`, and `runs.json` files. No server or login is required, and the font (`Hanken Grotesk`) is bundled for offline use.

## Build

From the `web/` folder (requires Node.js 20+):

```sh
npm ci
npm run build
```

`npm run build` writes static files to `web/dist/` and copies `../results/{advice,report,runs}.json` into `web/dist/data/` unchanged.

## Open a report

### After `prism run`

From the repository root, after building `web/dist/`:

```sh
prism open --out .prism
```

Pass `--out <folder>` for a different output folder. `prism open` serves `web/dist/` on `127.0.0.1` and prints a URL pointing at that folder's `advice.json`, `report.json`, and `runs.json`.

### Default `results/` files

From `web/`:

```sh
npm run dev       # development server reading ../results/
npm run preview   # serve the built web/dist/ folder
```

### Any files on disk

Open the page and either click **Load files** in the header or drag and drop `advice.json`, `report.json`, and/or `runs.json` onto the window. Files stay in your browser. If a `runs.json` file's test counts do not match the report, it is dropped with a warning rather than paired.

## Tests

```sh
npm test
```
