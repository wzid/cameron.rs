# cameron.rs

Source code for my [personal website](https://cameron.rs).
This website is powered by Svelte, Tailwind CSS 4, and Bun. To develop, run:

```
$ bun i
$ bun run --bun dev
```

The reason we use the `--bun` flag is to force vite to use bun rather than node.
## Performance

Every page is prerendered to a single HTML file with its CSS, main font, icons
and (on the home page) portrait inlined, and no client-side framework JS
(`csr = false`). A first visit renders from one response.

- Icons: rendered into the HTML from `src/lib/icons.ts`. To add one, put its
  Iconify name in `scripts/build-icons.mjs` and run `bun scripts/build-icons.mjs`.
- Fonts: subset copies in `src/lib/fonts/` plus `fonts.css`, built by
  `python3 scripts/build-fonts.py` (needs `pip install fonttools brotli`). Re-run it
  after writing a post with new accented characters so they go in the inlined font.
- Caching headers for Vercel live in `vercel.json`.

### Benchmark

`bench/bench.mjs` cold-loads pages in headless Chrome against a local HTTP/2
server that serves a build directory the way a static CDN host does (clean URLs,
brotli). `bench/live.mjs <url>...` times real cold loads of the deployed site
(DNS, TLS, redirects included):

```
cd bench && bun i && cd ..
bun run build
node bench/bench.mjs build --runs 9 --out bench/results-new.json
node bench/compare.mjs bench/results-baseline.json bench/results-new.json bench/results-floor.json
```
