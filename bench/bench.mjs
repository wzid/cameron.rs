// Page-load benchmark for cameron.rs.
//
//   node bench/bench.mjs <build-dir> [--runs N] [--label name] [--out results.json]
//
// Serves <build-dir> over HTTP/2 + TLS on localhost, the way Firebase Hosting
// serves it (clean URLs, trailing-slash index.html, brotli/gzip compression of
// text types), then cold-loads each page in a fresh headless Chrome per run.
// Third-party requests (fonts, icon APIs, analytics...) go out to the real
// internet, exactly as they would for a visitor.
//
// Profiles:
//   unthrottled  1350x940 desktop, no network or CPU throttling
//   mobile       412x823 @2x, Lighthouse "slow 4G" (150 ms RTT, 1.6 Mbps down,
//                750 kbps up) and 4x CPU slowdown
//
// Metrics (ms from the moment the browser sends the HTML request, as reported by
// CDP wall time -- NOT performance.timeOrigin, which under Chrome's network
// emulation starts after the throttled first round-trip; median of N runs):
//   ttfb      first byte of the HTML document
//   fcp       first contentful paint
//   lcp       largest contentful paint
//   vc        visually complete: last time the above-the-fold pixels changed
//             (CDP screencast; a frame only counts if its pixels differ)
//   full      fully loaded: last network request of any kind finished
//             (network idle for 1.5 s ends the run)
//   kb        bytes over the wire (all requests, compressed)
//   reqs      number of requests
//
// THIS FILE IS FROZEN: it was written before any optimization and is not to be
// edited to improve results.

import http2 from "node:http2";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import puppeteer from "puppeteer-core";

const args = process.argv.slice(2);
const root = path.resolve(args[0] ?? "build");
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const RUNS = Number(opt("runs", 9));
const LABEL = opt("label", path.basename(root));
const OUT = opt("out", null);
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const PAGES = ["/", "/blog/", "/blog/competitive-programming-on-arm/"];
const PROFILES = {
  unthrottled: { viewport: { width: 1350, height: 940, deviceScaleFactor: 1 }, net: null, cpu: 1 },
  mobile: {
    viewport: { width: 412, height: 823, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    net: { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 },
    cpu: 4,
  },
};

// ---------- static server (Firebase Hosting semantics) ----------
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".xml": "application/xml",
  ".txt": "text/plain; charset=utf-8", ".ico": "image/x-icon", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf",
};
const COMPRESSIBLE = /^(text\/|application\/(json|xml|javascript)|image\/(svg\+xml|x-icon)|font\/ttf)/;
const compressedCache = new Map();

function resolveFile(urlPath) {
  let p = decodeURIComponent(urlPath.split("?")[0]);
  const candidates = [];
  const abs = path.join(root, p);
  if (!abs.startsWith(root)) return null;
  if (p.endsWith("/")) candidates.push(path.join(abs, "index.html"));
  else candidates.push(abs, abs + ".html", path.join(abs, "index.html"));
  for (const c of candidates) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  return null;
}

function makeCert(dir) {
  const key = path.join(dir, "key.pem"), cert = path.join(dir, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2",
    "-subj", "/CN=localhost"], { stdio: "ignore" });
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

function startServer() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bench-cert-"));
  const server = http2.createSecureServer({ ...makeCert(tmp), allowHTTP1: true }, (req, res) => {
    let file = resolveFile(req.url);
    let status = 200;
    // Firebase: directory without trailing slash redirects when trailingSlash-like behavior applies; keep simple 301.
    if (!file) {
      file = path.join(root, "404.html");
      status = 404;
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end("not found"); }
    }
    const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
    let body = fs.readFileSync(file);
    const headers = { "content-type": type, "cache-control": "max-age=3600", vary: "Accept-Encoding" };
    const ae = String(req.headers["accept-encoding"] ?? "");
    if (COMPRESSIBLE.test(type)) {
      const enc = ae.includes("br") ? "br" : ae.includes("gzip") ? "gzip" : null;
      if (enc) {
        const k = `${enc}:${file}`;
        if (!compressedCache.has(k))
          compressedCache.set(k, enc === "br" ? zlib.brotliCompressSync(body) : zlib.gzipSync(body, { level: 9 }));
        body = compressedCache.get(k);
        headers["content-encoding"] = enc;
      }
    }
    headers["content-length"] = body.length;
    res.writeHead(status, headers);
    res.end(body);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

// ---------- one cold page load ----------
async function measure(origin, pagePath, profile) {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ["--ignore-certificate-errors", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
      "--host-resolver-rules=MAP bench.local 127.0.0.1"],
  });
  try {
    const page = await browser.newPage();
    const cdp = await page.createCDPSession();
    await page.setViewport(profile.viewport);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    if (profile.net) await cdp.send("Network.emulateNetworkConditions", profile.net);
    if (profile.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });

    // network accounting
    const inflight = new Set();
    let lastNetEvent = 0, lastFinishMono = 0, bytes = 0, reqs = 0, navMono = null, monoToWall = 0, navId = null, docRespMono = null;
    cdp.on("Network.requestWillBeSent", (e) => {
      if (e.redirectResponse) return; // same requestId continues
      if (navMono === null && e.type === "Document") { navMono = e.timestamp; monoToWall = e.wallTime - e.timestamp; navId = e.requestId; }
      if (navMono === null) return;
      if (!inflight.has(e.requestId)) reqs++;
      inflight.add(e.requestId);
      lastNetEvent = Date.now();
    });
    const done = (e, failed) => {
      if (!inflight.has(e.requestId)) return;
      inflight.delete(e.requestId);
      lastNetEvent = Date.now();
      lastFinishMono = Math.max(lastFinishMono, e.timestamp);
      if (!failed) bytes += e.encodedDataLength ?? 0;
    };
    cdp.on("Network.responseReceived", (e) => { if (e.requestId === navId && docRespMono === null) docRespMono = e.timestamp; });
    cdp.on("Network.loadingFinished", (e) => done(e, false));
    cdp.on("Network.loadingFailed", (e) => done(e, true));

    // screencast for visually-complete
    const frames = [];
    let prev = null;
    cdp.on("Page.screencastFrame", async (f) => {
      if (f.data !== prev) frames.push(f.metadata.timestamp * 1000);
      prev = f.data;
      cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });
    await page.evaluateOnNewDocument(() => {
      window.__lcp = 0;
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; })
        .observe({ type: "largest-contentful-paint", buffered: true });
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 60, everyNthFrame: 1 });

    const url = origin + pagePath;
    await page.goto(url, { waitUntil: "load", timeout: 60000 });
    // wait for network idle (1.5 s with nothing in flight), cap at 30 s
    const t0 = Date.now();
    while (Date.now() - t0 < 30000) {
      if (inflight.size === 0 && Date.now() - lastNetEvent > 1500) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    await cdp.send("Page.stopScreencast");

    const m = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      const fcp = performance.getEntriesByName("first-contentful-paint")[0];
      return {
        timeOrigin: performance.timeOrigin,
        ttfb: nav.responseStart,
        dcl: nav.domContentLoadedEventEnd,
        load: nav.loadEventEnd,
        fcp: fcp ? fcp.startTime : null,
        lcp: window.__lcp || (fcp ? fcp.startTime : null),
      };
    });
    const navWall = (navMono + monoToWall) * 1000; // wall-clock ms when the HTML request was sent
    const shift = m.timeOrigin - navWall;         // page-clock -> t0-relative
    const fcp = m.fcp + shift, lcp = m.lcp + shift;
    const vcFrames = frames.map((t) => t - navWall).filter((t) => t >= 0);
    const vc = vcFrames.length ? Math.max(...vcFrames) : fcp;
    const full = (lastFinishMono - navMono) * 1000;
    const ttfb = (docRespMono - navMono) * 1000;
    return { ttfb, fcp, lcp, vc, dcl: m.dcl + shift, load: m.load + shift, full, kb: bytes / 1024, reqs };
  } finally {
    await browser.close();
  }
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

const server = await startServer();
const origin = `https://bench.local:${server.address().port}`;
const results = { label: LABEL, root, runs: RUNS, date: new Date().toISOString(), cells: {} };
const COLS = ["ttfb", "fcp", "lcp", "vc", "dcl", "load", "full", "kb", "reqs"];
console.log(`\n${LABEL}  (${root})  runs=${RUNS}\n`);
console.log(["profile".padEnd(12), "page".padEnd(40), ...COLS.map((c) => c.padStart(8))].join(""));
for (const [pname, profile] of Object.entries(PROFILES)) {
  for (const p of PAGES) {
    await measure(origin, p, profile).catch(() => {}); // warm the server-side compression cache, discarded
    const runs = [];
    for (let i = 0; i < RUNS; i++) runs.push(await measure(origin, p, profile));
    const med = Object.fromEntries(COLS.map((c) => [c, median(runs.map((r) => r[c]))]));
    results.cells[`${pname} ${p}`] = { median: med, runs };
    console.log([pname.padEnd(12), p.padEnd(40), ...COLS.map((c) => (c === "kb" ? med[c].toFixed(1) : Math.round(med[c]).toString()).padStart(8))].join(""));
  }
}
server.close();
if (OUT) fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
process.exit(0);
