// Test de bout en bout : départ distinct de la ligne (Mitry-Mory). Usage : CX_MM=<dossier avec les 3 GPX> CX_CIRCUIT=<circuit.json sans start> node test/e2e_start.js
const { chromium } = require("playwright"), path = require("path"), fs = require("fs");
const MM = process.env.CX_MM, CIRC = process.env.CX_CIRCUIT, OUT = process.env.CX_OUT || ".";
const ok = (c, m) => { console.log((c ? "OK   " : "FAIL ") + m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1500, height: 1100 } }), errs = [];
  p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && !/ERR_|Failed to load resource/.test(m.text()) && errs.push(m.text()));
  await p.goto("file://" + path.resolve(__dirname, "../dist/cx-analyzer.html"));
  // 1) création d'un circuit depuis le GPX de référence : le départ doit être détecté
  await p.setInputFiles("#refFile", path.join(MM, "Cyclocross_FSGT_Mitry_Mory.gpx")); await p.waitForSelector("#lineTxt");
  await p.fill("#lineTxt", "15:05:43"); await p.press("#lineTxt", "Tab"); await p.waitForSelector("#startTxt");
  const st = await p.evaluate(() => window.__CXA__.S.draft.start); console.log("départ détecté:", JSON.stringify(st), await p.inputValue("#startTxt"));
  ok(st && st.s_m > 170 && st.s_m < 200, "départ détecté à ~187 m après la ligne");
  await p.screenshot({ path: path.join(OUT, "start_circuit.png") });
  // placement du départ sur la carte : clic près de la ligne d'arrivée -> position ~0 m, source "placé"
  await p.click('[data-act="pick-start"]'); const bb = await p.evaluate(() => { const t = [...document.querySelectorAll("#cmap text")].find((x) => x.textContent === "arrivée"), r = t.getBoundingClientRect(); return { x: r.x, y: r.y }; });
  await p.mouse.click(bb.x + 2, bb.y - 30); const st2 = await p.evaluate(() => window.__CXA__.S.draft.start); console.log("départ placé:", JSON.stringify(st2));
  ok(st2 && st2.source === "placé" && (st2.s_m < 40 || st2.s_m > 2600), "départ repositionné par clic sur la carte");
  await p.click('[data-act="detect-start"]'); ok((await p.evaluate(() => window.__CXA__.S.draft.start.source)) === "détecté", "suggestion automatique relancée");
  // 2) course avec un circuit.json sans départ : détection sur les coureurs
  await p.setInputFiles("#impCircuit", CIRC); await p.click('[data-tab="race"]');
  const idx = await p.evaluate(() => [...document.querySelectorAll("#rcCirc option")].findIndex((o) => /Mitry/i.test(o.textContent))); await p.selectOption("#rcCirc", { index: idx });
  await p.fill("#rcName", "Mitry-Mory"); await p.press("#rcName", "Tab");
  const files = ["Cx_Mitry_Mory_Vllad.gpx", "CX_Mitry_Mory_Romain_Crevaison_DNF.gpx", "Cyclocross_FSGT_Mitry_Mory.gpx"]; await p.setInputFiles("#raceFiles", files.map((f) => path.join(MM, f))); await p.waitForSelector('[data-ff="rider"]');
  ["Vlad", "Romain", "Florent"].forEach(() => 0); const nm = ["Vlad", "Romain", "Florent"]; for (let i = 0; i < 3; i++) { await p.fill(`[data-fi="${i}"][data-ff="rider"]`, nm[i]); await p.press(`[data-fi="${i}"][data-ff="rider"]`, "Tab"); }
  ok((await p.inputValue('[data-ci="0"][data-cf="duration_min"]')) === "50", "catégorie 1-2 = 50 min par défaut");
  await p.click('[data-act="run"]'); await p.waitForTimeout(2500);
  const D = await p.evaluate(() => window.__CXA__.S.results), cl = D.classification;
  console.log(cl.map((x) => `${x.rank || "–"} ${x.name} ${x.laps}t ${x.time_s ? x.time_s.toFixed(0) + "s" : "abandon"}`).join(" | "));
  ok(cl[0].name === "Vlad" && cl[0].laps === 7 && cl[1].name === "Florent" && cl[1].laps === 6 && cl[2].name === "Romain" && !cl[2].finished, "classement Vlad 7 tours, Florent 6, Romain abandon");
  ok(D.start_laps.length === 3 && D.start_laps.every((s) => s.covered_m > 2400), "3 tours de départ ~2450 m");
  ok(D.laps.filter((l) => l.rider === "r2").length === 3, "Romain : 3 tours complets analysés malgré l'abandon");
  ok((await p.$$eval("#cats option, select[data-ff=cat] option", (o) => o.map((x) => x.textContent))).includes("Cat 3-4"), "catégorie « Cat 3-4 »");
  await p.screenshot({ path: path.join(OUT, "start_race.png"), fullPage: true });
  await p.click('[data-act="go-results"]'); await p.waitForTimeout(1200); await p.screenshot({ path: path.join(OUT, "start_results.png"), fullPage: true });
  const evo = await p.evaluate(() => [...document.querySelectorAll(".card")].find((c) => /Évolution de la course/.test(c.textContent)).querySelector("svg").textContent);
  ok(/dép\./.test(evo) && /T1/.test(evo) && !/T0/.test(evo), "évolution Mitry : dép., T1… sans T0 (" + evo.replace(/\s+/g, " ").slice(0, 80) + ")");
  for (const tab of ["secteurs", "deep"]) { const bt = await p.$(`[data-tab="${tab}"], [data-r-tab="${tab}"]`); if (bt) { await bt.click(); await p.waitForTimeout(500); } }
  ok(errs.length === 0, "aucune erreur console " + JSON.stringify(errs.slice(0, 3)));
  await b.close();
})();
