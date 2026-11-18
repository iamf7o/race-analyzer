// Compare le moteur JS au POC Python (résultats de référence en CSV). Usage : CX_FIXTURES=<dossier des GPX> node scripts/parity.js
const fs = require("fs"), path = require("path"), E = require("../src/engine.js");
const FIX = process.env.CX_FIXTURES || "/mnt/user-data/attachments/dbc1f7b3-4804-52b2-90dd-81d64366099f/";
const PY = process.env.CX_PYCSV || "/home/claude/cx_poc/out/results_secteurs.csv";
const files = { florent: "031acc03-CX_Stains-florent.gpx", romain: "a4a2d99f-CX_Stains_Romain.gpx", vlad: "f1cf66fb-Cx_Stains_VLAD.gpx", antoine: "3aaca279-Stains_Gravel20261115132925-antoine.gpx" };
const load = (id) => E.parseGPX(fs.readFileSync(path.join(FIX, files[id]), "utf8"));
const fl = load("florent"), proj = E.makeProjection(fl.points[0].lat, fl.points[0].lon), tr = E.prepareTrack(fl.points, proj);
const utc = (s) => Date.parse("2026-11-15T" + s + "Z") / 1000 - tr.t0;
const loc = (s) => { const [h, m, x] = s.split(":").map(Number); return utc(String(h - 1).padStart(2, "0") + ":" + String(m).padStart(2, "0") + ":" + String(x).padStart(2, "0")); };
const spec = [["roulant"], ["technique", "épingle + chicane", "14:42:38"], ["technique", "sable", "14:43:06"], ["technique", "classique", "14:43:22"], ["roulant", "", "14:44:40"], ["technique", "classique", "14:44:52"], ["roulant", "", "14:45:26"], ["technique", "classique", "14:47:22"], ["roulant", "", "14:47:55"], ["technique", "classique", "14:48:25"], ["roulant", "", "14:48:55"]]
  .map(([category, sub, ts]) => ({ category, sub: sub || "", ...(ts ? { t: loc(ts) } : {}) }));
const circuit = E.buildCircuit({ track: tr, proj, tLine: loc("14:35:21"), refLap: "auto", name: "CX Stains", version: "1", sectors: spec, source: { file: files.florent } });
console.log("L =", circuit.length_m, "m ; passages :", circuit._meta.crossings.length, "; secteurs :", circuit.sectors.map((s) => s.start_m + "-" + s.end_m).join(" "));
const D = E.computeRace({ circuit: E.stripMeta(circuit), race: { name: "CX Stains", date: "2026-11-15", tz_offset_min: 60 }, riders: Object.keys(files).map((id) => ({ id, name: id, group: id === "antoine" ? "cat3" : "A", points: load(id).points })) });
const py = fs.readFileSync(PY, "utf8").trim().split("\n"), hd = py[0].split(","), idx = (c) => hd.indexOf(c);
const map = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 7, 9: 8, 10: 9, 11: 10, 1: 11 }; let diffs = [], worst = null;
for (const line of py.slice(1)) { const c = line.split(","), rid = c[idx("rider")], lap = +c[idx("lap")], sec = map[+c[idx("sector")]], dur = +c[idx("duration_s")];
  const r = D.results.find((x) => x.rider === rid && x.lap === lap && x.sector === sec); if (!r) { diffs.push(Infinity); continue; } const d = Math.abs(r.duration_s - dur); diffs.push(d); if (!worst || d > worst.d) worst = { d, rid, lap, sec, js: r.duration_s, py: dur }; }
diffs.sort((a, b) => a - b);
console.log("secteurs comparés :", diffs.length, "| manquants :", diffs.filter((x) => !isFinite(x)).length, "| écart médian :", diffs[diffs.length >> 1].toFixed(3), "s | p95 :", diffs[Math.floor(diffs.length * .95)].toFixed(2), "s | max :", worst.d.toFixed(2), "s", JSON.stringify(worst));
const pyl = fs.readFileSync("/home/claude/cx_poc/out/results_tours.csv", "utf8").trim().split("\n"), lh = pyl[0].split(","); let ld = [];
for (const line of pyl.slice(1)) { const c = line.split(","), rid = c[lh.indexOf("rider")], lap = +c[lh.indexOf("lap")], dur = +c[lh.indexOf("duration_s")]; const r = D.laps.find((x) => x.rider === rid && x.lap === lap); ld.push(r ? Math.abs(r.duration_s - dur) : Infinity); }
ld.sort((a, b) => a - b); console.log("tours comparés :", ld.length, "| max écart :", ld[ld.length - 1].toFixed(2), "s");
D.riders.forEach((r) => console.log(" ", r.name, r.status, r.laps_detected, "tours", r.warnings.join(" | ")));
fs.writeFileSync(path.join(__dirname, "../samples/cx_stains.circuit.json"), JSON.stringify(E.stripMeta(circuit)));
console.log("sample écrit :", Math.round(JSON.stringify(E.stripMeta(circuit)).length / 1024), "Ko");
