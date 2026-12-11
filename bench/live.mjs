// Cold-load live URLs and time them, to measure things the local bench can't
// see (DNS, TLS, CDN, redirects): node bench/live.mjs [--runs N] url...
// Same clock as bench.mjs: ms from the moment Chrome sends the first document
// request. Analytics requests are blocked so test loads don't count as visits.
import puppeteer from "puppeteer-core";

const args = process.argv.slice(2);
const ri = args.indexOf("--runs");
const RUNS = ri >= 0 ? Number(args.splice(ri, 2)[1]) : 7;
const URLS = args;
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PROFILES = {
  unthrottled: { viewport: { width: 1350, height: 940 }, net: null, cpu: 1 },
  mobile: {
    viewport: { width: 412, height: 823, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    net: { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 },
    cpu: 4,
  },
};

async function once(url, profile) {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
  try {
    const page = await browser.newPage();
    const cdp = await page.createCDPSession();
    await page.setViewport(profile.viewport);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.setBlockedURLs", { urls: ["*simpleanalyticscdn.com*"] });
    if (profile.net) await cdp.send("Network.emulateNetworkConditions", profile.net);
    if (profile.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
    let first = null, redirects = 0;
    cdp.on("Network.requestWillBeSent", (e) => {
      if (e.type !== "Document") return;
      if (first === null) first = e.wallTime * 1000;
      if (e.redirectResponse) redirects++;
    });
    await page.goto(url, { waitUntil: "load", timeout: 60000 });
    await new Promise((r) => setTimeout(r, 300));
    const m = await page.evaluate(() => ({
      origin: performance.timeOrigin,
      ttfb: performance.getEntriesByType("navigation")[0].responseStart,
      fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? NaN,
    }));
    const shift = m.origin - first;
    return { html: m.ttfb + shift, fcp: m.fcp + shift, redirects };
  } finally {
    await browser.close();
  }
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
console.log(["profile".padEnd(12), "url".padEnd(28), "redirects".padStart(10), "html".padStart(7), "fcp".padStart(7)].join(""));
for (const [pname, profile] of Object.entries(PROFILES)) {
  for (const url of URLS) {
    const runs = [];
    // interleave nothing: each URL gets its own block of fresh-browser runs
    for (let i = 0; i < RUNS; i++) runs.push(await once(url, profile));
    console.log([pname.padEnd(12), url.padEnd(28), String(runs[0].redirects).padStart(10),
      String(Math.round(median(runs.map((r) => r.html)))).padStart(7), String(Math.round(median(runs.map((r) => r.fcp)))).padStart(7)].join(""));
  }
}
process.exit(0);
