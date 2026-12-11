// Compare saved benchmark results: node bench/compare.mjs base.json new.json [floor.json]
// Prints median ms for each metric, the speedup new vs base, and, given a floor
// run (an empty page served by the same harness), the best speedup possible.
import fs from "node:fs";

const [a, b, f] = process.argv.slice(2).map((p) => JSON.parse(fs.readFileSync(p)));
const METRICS = ["fcp", "lcp", "vc", "load", "full", "kb", "reqs"];
const fmt = (v, m) => (m === "kb" ? v.toFixed(1) : String(Math.round(v)));
console.log(`${a.label} -> ${b.label}${f ? `  (floor: ${f.label})` : ""}\n`);
for (const cell of Object.keys(a.cells)) {
  console.log(cell);
  for (const m of METRICS) {
    const x = a.cells[cell].median[m], y = b.cells[cell].median[m];
    const fl = f?.cells[cell]?.median[m];
    const line = [
      `  ${m.padEnd(5)}`,
      `${fmt(x, m).padStart(7)} -> ${fmt(y, m).padStart(6)}`,
      `${(x / y).toFixed(1).padStart(6)}x`,
      fl !== undefined && m !== "kb" && m !== "reqs" ? `   floor ${fmt(fl, m).padStart(5)}  max possible ${(x / fl).toFixed(1)}x` : "",
    ];
    console.log(line.join(""));
  }
}
