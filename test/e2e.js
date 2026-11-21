// Test de bout en bout dans Chromium (Playwright) : circuit créé depuis un GPX de référence -> course de 4 GPX -> résultats.
// Usage : CX_FIXTURES=<dossier GPX> node test/e2e.js   (les GPX ne sont pas fournis dans le dépôt : données personnelles)
const { chromium } = require("playwright"), path = require("path"), fs = require("fs");
const FIX = process.env.CX_FIXTURES || "/mnt/user-data/attachments/dbc1f7b3-4804-52b2-90dd-81d64366099f/";
const OUT = process.env.CX_OUT || "/tmp/claude-0/-home-claude/dbc1f7b3-4804-52b2-90dd-81d64366099f/scratchpad/";
const F = { florent: "031acc03-CX_Stains-florent.gpx", romain: "a4a2d99f-CX_Stains_Romain.gpx", vlad: "f1cf66fb-Cx_Stains_VLAD.gpx", antoine: "3aaca279-Stains_Gravel20261115132925-antoine.gpx" };
const SECT = [["14:42:38", "technique", "escaliers"], ["14:43:06", "technique", "sable"], ["14:43:22", "technique", ""], ["14:44:40", "roulant", ""], ["14:44:52", "technique", ""], ["14:45:26", "roulant", ""], ["14:47:22", "technique", ""], ["14:47:55", "roulant", ""], ["14:48:25", "technique", ""], ["14:48:55", "roulant", ""]];
const ok = (c, m) => { console.log((c ? "OK   " : "FAIL ") + m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1360, height: 950 }, timezoneId: "Europe/Paris", locale: "fr-FR" }), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push("PAGEERR " + e.message)); p.on("console", (m) => { if (m.type() === "error" && !/tile\.openstreetmap|ERR_(NAME|INTERNET|CONN|TUNNEL|PROXY)|Failed to load resource/.test(m.text())) errs.push("CONSOLE " + m.text()); });
  await p.goto("file://" + path.resolve(__dirname, "../dist/cx-analyzer.html"));
  // 1 · circuit depuis le GPX de référence
  await p.setInputFiles("#refFile", path.join(FIX, F.florent)); await p.waitForSelector("#lineTxt");
  ok((await p.inputValue("#tzSel")) === "60", "fuseau détecté = UTC+1");
  await p.fill("#lineTxt", "14:35:21"); await p.press("#lineTxt", "Tab"); await p.waitForSelector('input[name="refLap"]');
  const laps = await p.locator('input[name="refLap"]').count(); ok(laps === 7, "7 tours détectés dans le fichier de référence (" + laps + ")");
  ok(await p.locator('input[name="refLap"][value="1"]').isChecked(), "tour de référence par défaut = 2e tour");
  for (let k = 0; k < SECT.length; k++) {
    await p.click('[data-act="add-sector"]');
    const i = await p.evaluate(() => { const els = [...document.querySelectorAll('input[data-f="label"]')]; const e = els.find((x) => x.value === "" && +x.dataset.i > 0); return e ? e.dataset.i : null; });
    await p.fill(`input[data-f="label"][data-i="${i}"]`, "k" + k); await p.press(`input[data-f="label"][data-i="${i}"]`, "Tab");
    const j = await p.evaluate((l) => document.querySelector(`input[data-f="label"][value="${l}"]`).dataset.i, "k" + k);
    await p.fill(`input[data-f="time"][data-i="${j}"]`, SECT[k][0]); await p.press(`input[data-f="time"][data-i="${j}"]`, "Tab");
    const j2 = await p.evaluate((l) => document.querySelector(`input[data-f="label"][value="${l}"]`).dataset.i, "k" + k);
    await p.selectOption(`select[data-i="${j2}"][data-f="category"]`, SECT[k][1]);
    if (SECT[k][1] === "technique") await p.selectOption(`select[data-f="sub"][data-i="${j2}"]`, SECT[k][2]);
    await p.fill(`input[data-f="label"][data-i="${j2}"]`, ""); await p.press(`input[data-f="label"][data-i="${j2}"]`, "Tab");
    // on remet un libellé non vide pour distinguer les lignes déjà traitées
    await p.fill(`input[data-f="label"][data-i="${j2}"]`, "k" + k); await p.press(`input[data-f="label"][data-i="${j2}"]`, "Tab");
  }
  const secs = await p.evaluate(() => __CXA__.S.draft.circuit.sectors.map((s) => [s.start_m, s.category, s.sub]));
  console.log("secteurs :", JSON.stringify(secs.map((s) => s.join(":"))));
  ok(secs.length === 11, "11 secteurs construits à partir des horodatages");
  ok(secs[2][2] === "sable" && secs[1][2] === "escaliers", "sous-catégories conservées (sable, escaliers)");
  await p.screenshot({ path: OUT + "e2e_circuit.png", fullPage: true });
  await p.fill("#cName", "CX Stains test"); await p.press("#cName", "Tab"); await p.click('[data-act="save-circuit"]');
  ok(await p.evaluate(() => JSON.parse(localStorage.getItem("cxa.circuits.v1") || "[]").length === 1), "circuit enregistré dans le navigateur");
  // 2 · course
  await p.click('[data-act="go-race"]'); await p.waitForSelector("#raceFiles", { state: "attached" });
  await p.setInputFiles("#raceFiles", Object.values(F).map((f) => path.join(FIX, f))); await p.waitForSelector('[data-ff="rider"]');
  const names = ["Florent", "Romain", "Vlad", "Antoine"]; for (let i = 0; i < 4; i++) { await p.fill(`[data-fi="${i}"][data-ff="rider"]`, names[i]); await p.press(`[data-fi="${i}"][data-ff="rider"]`, "Tab"); }
  await p.selectOption('[data-fi="3"][data-ff="cat"]', "3-4");
  await p.fill("#rcName", "CX Stains"); await p.press("#rcName", "Tab");
  await p.click('[data-act="run"]'); await p.waitForSelector(".st");
  const stat = await p.evaluate(() => __CXA__.S.results.riders.map((r) => r.name + ":" + r.status + ":" + r.laps_detected));
  console.log("statuts :", stat.join(" | ")); ok(stat.join().includes("Florent") && stat.filter((s) => /:7$/.test(s)).length === 3 && /Antoine:\S+:6/.test(stat.join()), "7 / 7 / 7 et 6 tours");
  await p.screenshot({ path: OUT + "e2e_course.png", fullPage: true });
  // 3 · résultats + comparaison à l'implémentation Python
  await p.click('[data-act="go-results"]'); await p.waitForSelector(".kpi"); await p.screenshot({ path: OUT + "e2e_results.png", fullPage: true });
  { // export partageable puis réouverture dans une nouvelle page : doit afficher les résultats (issue #6)
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click('[data-act="dl-share"]')]); const f = OUT + "e2e_shared.html"; await dl.saveAs(f);
    const q = await b.newPage({ viewport: { width: 1400, height: 1000 } }), e2 = []; q.on("pageerror", (e) => e2.push(e.message)); await q.goto("file://" + f); await q.waitForTimeout(1500);
    ok(e2.length === 0 && (await q.$(".kpi")) !== null, "page partageable : s'ouvre sur les résultats " + JSON.stringify(e2.slice(0, 2))); await q.screenshot({ path: OUT + "e2e_shared.png" }); await q.close();
  }
  { const evo = await p.evaluate(() => [...document.querySelectorAll(".card")].find((c) => /Évolution de la course/.test(c.textContent)).querySelector("svg").textContent); ok(/dép\./.test(evo) && /T0/.test(evo) && /T1/.test(evo), "évolution Stains : dép., T0 (départ avant la ligne), T1…"); }
  const py = fs.readFileSync("/home/claude/cx_poc/out/results_tours.csv", "utf8").trim().split("\n"), h = py[0].split(","); let maxd = 0;
  const lapsJS = await p.evaluate(() => __CXA__.S.results.laps.map((l) => [__CXA__.S.results.riders.find((r) => r.id === l.rider).name.toLowerCase(), l.lap, l.duration_s]));
  for (const line of py.slice(1)) { const c = line.split(","), r = lapsJS.find((x) => x[0] === c[h.indexOf("rider")] && x[1] === +c[h.indexOf("lap")]); maxd = Math.max(maxd, r ? Math.abs(r[2] - +c[h.indexOf("duration_s")]) : 99); }
  ok(maxd < 1, "durées de tour = POC Python à moins de 1 s (écart max " + maxd.toFixed(2) + " s)");
  await p.click('[data-tab="sectors"]'); await p.waitForSelector("table"); await p.click('[data-act="go"]'); await p.waitForSelector(".mapwrap");
  await p.screenshot({ path: OUT + "e2e_deep.png", fullPage: true });
  // #17 : un coureur masqué disparaît de tout le deep dive (listes « Coureur » et « Comparer à », titres, graphiques)
    const dd0 = await p.$eval("#ddr", (s) => s.value), ddc0 = await p.$eval("#ddc", (s) => s.value);
  await p.click('[data-act="rider"][data-rider="' + ddc0 + '"]');   // on masque le coureur « comparé »
  const optsC = await p.$$eval("#ddc option", (o) => o.map((x) => x.value)), optsR = await p.$$eval("#ddr option", (o) => o.map((x) => x.value)), cmpNow = await p.$eval("#ddc", (s) => s.value);
  ok(!optsC.includes(ddc0) && !optsR.includes(ddc0) && cmpNow !== ddc0, "#17 coureur masqué absent des deux listes et plus comparé (" + optsC.length + " restants)");
  const hid = await p.$eval('[data-act="rider"][data-rider="' + ddc0 + '"]', (c) => c.textContent.trim().split(" ")[0]);
  const allH2 = await p.$$eval("#view h2", (h) => h.map((x) => x.textContent).join(" | ")); ok(!allH2.includes(hid), "#17 le nom du coureur masqué n'apparaît plus dans les titres des blocs (" + hid + ")");
  ok(errs.length === 0, "aucune erreur console" + (errs.length ? " : " + errs.join(" ; ") : ""));
  await b.close();
})();
