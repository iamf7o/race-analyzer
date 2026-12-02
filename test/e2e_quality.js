// Qualité des données (#14) : un trou de signal dans un secteur est exclu par défaut, forçable ; le classement ne change pas.
// Usage : CX_MM=<dossier GPX Mitry> CX_GAP=<GPX avec trou> CX_CIRCUIT=<circuit.json> node test/e2e_quality.js
const { chromium } = require("playwright"), path = require("path");
const MM = process.env.CX_MM, GAP = process.env.CX_GAP, CIRC = process.env.CX_CIRCUIT, OUT = process.env.CX_OUT || ".";
const ok = (c, m) => { console.log((c ? "OK   " : "FAIL ") + m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1500, height: 1200 } }), errs = [];
  p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && !/ERR_|Failed to load resource/.test(m.text()) && errs.push(m.text()));
  await p.goto("file://" + path.resolve(__dirname, "../dist/cx-analyzer.html"));
  await p.setInputFiles("#impCircuit", CIRC); await p.click('[data-tab="race"]');
  const idx = await p.evaluate(() => [...document.querySelectorAll("#rcCirc option")].findIndex((o) => /Mitry/i.test(o.textContent))); await p.selectOption("#rcCirc", { index: idx });
  await p.fill("#rcName", "Mitry-Mory"); await p.press("#rcName", "Tab");
  await p.setInputFiles("#raceFiles", [GAP, path.join(MM, "Cyclocross_FSGT_Mitry_Mory.gpx")]); await p.waitForSelector('[data-ff="rider"]');
  const nm = ["Vlad", "Florent"]; for (let i = 0; i < 2; i++) { await p.fill(`[data-fi="${i}"][data-ff="rider"]`, nm[i]); await p.press(`[data-fi="${i}"][data-ff="rider"]`, "Tab"); }
  await p.click('[data-act="run"]'); await p.waitForTimeout(2500);
  const D = await p.evaluate(() => window.__CXA__.S.results), bad = D.results.filter((r) => r.excluded_default);
  ok(bad.length >= 1 && bad.every((r) => /trou de signal/.test(r.reasons.join())), "secteur(s) avec trou de signal exclu(s) par défaut : " + bad.map((r) => `${r.rider} T${r.lap} S${r.sector}`).join(", "));
  if (await p.$('[data-tab="results"]')) await p.click('[data-tab="results"]'); await p.click('.tab[data-tab="sectors"]'); await p.waitForSelector('[data-act="incl"]');
  const n0 = await p.$$eval('[data-act="incl"]:not(:checked)', (e) => e.length); ok(n0 >= 1, "case décochée pour le secteur exclu (" + n0 + ")");
  ok((await p.textContent("body")).includes("Circuit à revoir"), "alerte « circuit à revoir » (S2/S4 de Mitry-Mory)");
  await p.screenshot({ path: path.join(OUT, "quality.png"), fullPage: true });
  const k = bad[0], cell0 = await p.evaluate((k) => window.__CXA__.S.results.exclusions[k.rider + "|" + k.lap + "|" + k.sector], k);
  await p.click('[data-act="incl"]:not(:checked)'); const ex1 = await p.evaluate((k) => window.__CXA__.S.results.exclusions[k.rider + "|" + k.lap + "|" + k.sector], k);
  ok(cell0 === undefined && ex1 === false, "inclusion forcée par l'utilisateur mémorisée dans results.exclusions");
  await p.click('[data-act="excl-reset"]'); ok(Object.keys(await p.evaluate(() => window.__CXA__.S.results.exclusions)).length === 0, "remise par défaut");
  await p.click('[data-act="excl-doubt"]'); const nf = Object.keys(await p.evaluate(() => window.__CXA__.S.results.exclusions)).length; ok(nf >= 1, "exclure tous les douteux (" + nf + " forçages)");
  const cl = D.classification; ok(cl.length === 2 && cl[0].laps >= 6, "classement inchangé : " + cl.map((x) => x.name + " " + x.laps + "t").join(" | "));
  ok(errs.length === 0, errs.length ? "erreurs : " + errs.slice(0, 2).join(" / ") : "aucune erreur console");
  await b.close();
})();
