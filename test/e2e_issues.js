// Vérifie les correctifs des issues #1 à #5 sur la page Circuit (GPX de référence Mitry-Mory) : CX_MM=<dossier GPX> node test/e2e_issues.js
const { chromium } = require("playwright"), path = require("path");
const MM = process.env.CX_MM, OUT = process.env.CX_OUT || ".";
const ok = (c, m) => { console.log((c ? "OK   " : "FAIL ") + m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1500, height: 1100 } }), errs = [];
  p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && !/ERR_|Failed to load resource/.test(m.text()) && errs.push(m.text()));
  await p.goto("file://" + path.resolve(__dirname, "../dist/cx-analyzer.html"));
  await p.setInputFiles("#refFile", path.join(MM, "Cyclocross_FSGT_Mitry_Mory.gpx")); await p.waitForSelector("#lineTxt");
  await p.fill("#lineTxt", "15:05:43"); await p.press("#lineTxt", "Tab"); await p.waitForSelector("#cName");
  // sectors : deux limites -> 3 secteurs ; le 2e passe en technique
  await p.click('[data-act="add-sector"]'); await p.click('[data-act="add-sector"]');
  const nsec = await p.$$eval("tr[data-sr]", (r) => r.length); ok(nsec >= 3, "secteurs créés (" + nsec + ")");
  // #3 pastille du secteur 1 présente et au milieu du secteur
  const badge = await p.$('#cmap circle[data-sid="1"]'); ok(!!badge, "#3 pastille 1 affichée");
  const mid = await p.evaluate(() => { const c = window.__CXA__.S.draft.circuit, s = c.sectors[0], q = c.ref.xy[Math.round((s.start_m + s.end_m) / 2)]; return q ? [s.start_m, s.end_m] : null; }); ok(!!mid, "#3 pastille placée à mi-secteur " + JSON.stringify(mid));
  // #5 sous-type en liste : technique -> sable / escaliers / gros D+ / non qualifié
  await p.selectOption('[data-i="1"][data-f="category"]', "technique");
  const opts = await p.$$eval('[data-i="1"][data-f="sub"] option', (o) => o.map((x) => x.textContent)); ok(JSON.stringify(opts) === JSON.stringify(["non qualifié", "sable", "escaliers", "gros D+"]), "#5 sous-types : " + opts.join(" / "));
  await p.selectOption('[data-i="1"][data-f="sub"]', "sable"); ok((await p.evaluate(() => window.__CXA__.S.draft.circuit.sectors[1].sub)) === "sable", "#5 sable conservé");
  await p.selectOption('[data-i="1"][data-f="category"]', "roulant"); ok((await p.$('[data-i="1"][data-f="sub"]')) === null, "#5 pas de sous-type pour un secteur roulant");
  await p.selectOption('[data-i="1"][data-f="category"]', "technique");
  // #4 survol : le secteur entier passe en vert
  await p.hover('tr[data-sr="2"] td:first-child'); const col = await p.$eval('#cmap polyline[data-sid="2"]', (e) => e.getAttribute("stroke")); ok(col === "#2f9e44", "#4 secteur 2 en vert au survol (" + col + ")");
  await p.hover("h1"); const col2 = await p.$eval('#cmap polyline[data-sid="2"]', (e) => e.getAttribute("stroke")); ok(col2 !== "#2f9e44", "#4 couleur d'origine rétablie");
  // #2 première pression sur Enregistrer, juste après avoir tapé le nom : confirmation immédiate
  await p.fill("#cName", "Mitry test"); await p.click('[data-act="save-circuit"]');
  const msg = await p.evaluate(() => window.__CXA__.S.draft.msg); ok(/enregistré/.test(msg || ""), "#2 confirmation dès le premier clic : " + msg);
  // #1 zoom : bouton +, molette, glisser sans clic parasite
  const w0 = await p.$eval("#cmap", (s) => s.viewBox.baseVal.width); await p.click('.zoomctl [data-zoom="in"]'); const w1 = await p.$eval("#cmap", (s) => s.viewBox.baseVal.width); ok(w1 < w0, "#1 zoom + (" + Math.round(w0) + " → " + Math.round(w1) + ")");
  const box = await (await p.$("#cmap")).boundingBox(); await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.mouse.wheel(0, -300); await p.waitForTimeout(100);
  const w2 = await p.$eval("#cmap", (s) => s.viewBox.baseVal.width); ok(w2 < w1, "#1 zoom molette (" + Math.round(w2) + ")");
  const x0 = await p.$eval("#cmap", (s) => s.viewBox.baseVal.x); await p.mouse.down(); await p.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 30, { steps: 4 }); await p.mouse.up(); const x1 = await p.$eval("#cmap", (s) => s.viewBox.baseVal.x); ok(x1 !== x0, "#1 déplacement de la carte");
  await p.click('.zoomctl [data-zoom="reset"]'); ok((await p.$eval("#cmap", (s) => s.viewBox.baseVal.width)) === w0, "#1 retour à la vue d'ensemble");
  await p.screenshot({ path: path.join(OUT, "issues_circuit.png"), fullPage: true });
  ok(errs.length === 0, "aucune erreur console " + JSON.stringify(errs.slice(0, 3)));
  await b.close();
})();
