// Tests du moteur sur données synthétiques (aucun GPX réel requis) : node --test test/
const test = require("node:test"), assert = require("node:assert/strict"), E = require("../src/engine.js");

// circuit synthétique : ellipse 300 x 150 m ; un coureur roule à vitesse v(s) (1 point/s)
const LAT0 = 48.96, LON0 = 2.38, proj = E.makeProjection(LAT0, LON0);
const N = 20000, A = 300, B = 150, cum = [0], pts = [];
for (let i = 0; i <= N; i++) { const th = (i / N) * 2 * Math.PI; pts.push([A * Math.cos(th), B * Math.sin(th)]); if (i) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); }
const PERIM = cum[N];
const xyAt = (s) => { s = ((s % PERIM) + PERIM) % PERIM; let lo = 0, hi = N; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < s) lo = m + 1; else hi = m; } const j = Math.max(1, lo), f = (s - cum[j - 1]) / (cum[j] - cum[j - 1]); return [pts[j - 1][0] + f * (pts[j][0] - pts[j - 1][0]), pts[j - 1][1] + f * (pts[j][1] - pts[j - 1][1])]; };
const T0 = Date.UTC(2026, 10, 15, 13, 0, 0) / 1000;
function ride({ laps = 3, v = () => 6, startS = 0, offset = [0, 0], gapAt = null, stand = 0, power = null }) {
  const out = []; let s = startS, t = 0; const total = startS + laps * PERIM;
  for (let q = 0; q < stand; q++) { const [x, y] = xyAt(s), g = proj.inv(x, y); out.push({ t: T0 + t, lat: g[0], lon: g[1], ele: 100 }); t += 1; }
  while (s < total) { const [x, y] = xyAt(s); if (!(gapAt && t >= gapAt[0] && t < gapAt[1])) { const g = proj.inv(x + offset[0], y + offset[1]); out.push({ t: T0 + t, lat: g[0], lon: g[1], ele: 100, power: power ? power(s % PERIM) : null }); } s += v(s % PERIM); t += 1; }
  return out;
}
const gpxText = (points) => `<?xml version="1.0"?><gpx><trk><name>x</name><trkseg>${points.map((p) => `<trkpt lat="${p.lat}" lon="${p.lon}"><ele>${p.ele}</ele><time>${new Date(p.t * 1000).toISOString()}</time></trkpt>`).join("")}</trkseg></trk></gpx>`;
const slowSector = (s) => (s >= 400 && s < 500 ? 3 : 6);

function makeCircuit() {
  const pts = ride({ laps: 3, startS: 0 }), tr = E.prepareTrack(pts, proj);
  return E.buildCircuit({ track: tr, proj, tLine: 0.5 + 0, refLap: "auto", name: "Ellipse", version: "1", sectors: [{ category: "roulant" }, { s: 400, category: "technique", sub: "sable" }, { s: 500, category: "roulant" }] });
}

test("parseGPX lit les points horodatés et ignore ceux sans heure", () => {
  const g = E.parseGPX(`<gpx><trk><trkseg><trkpt lat="48.1" lon="2.1"><time>2026-11-15T13:00:00Z</time></trkpt><trkpt lat="48.1" lon="2.1"/><trkpt lat="48.1" lon="2.1"><ele>5</ele></trkpt></trkseg></trk></gpx>`);
  assert.equal(g.points.length, 1); assert.equal(g.warnings.length, 1);
});
test("circuit : longueur et secteurs construits depuis une trace", () => {
  const c = makeCircuit(); assert.ok(Math.abs(c.length_m - PERIM) < 8, "longueur " + c.length_m + " vs " + PERIM);
  assert.equal(c.sectors.length, 3); assert.equal(c.sectors[1].sub, "sable"); assert.ok(Math.abs(c.sectors[1].start_m - 400) <= 1);
});
test("tours et temps de secteur exacts sur une course synthétique", () => {
  const c = E.stripMeta(makeCircuit());
  const D = E.computeRace({ circuit: c, race: { name: "t", tz_offset_min: 60 }, riders: [{ id: "a", name: "A", points: ride({ laps: 4, v: slowSector, startS: 120 }) }] });
  const laps = D.laps.filter((l) => l.rider === "a"); assert.equal(laps.length, 3, "3 tours complets (4 tours roulés, départ décalé)");
  const expected = (PERIM - 100) / 6 + 100 / 3; laps.forEach((l) => assert.ok(Math.abs(l.duration_s - expected) < 1.5, "tour " + l.duration_s + " vs " + expected));
  const sand = D.results.filter((r) => r.sector === 2); sand.forEach((r) => assert.ok(Math.abs(r.duration_s - 100 / 3) < 1.5, "secteur lent " + r.duration_s));
  const sum = D.results.filter((r) => r.lap === 1).reduce((s, r) => s + r.duration_s, 0); assert.ok(Math.abs(sum - laps[0].duration_s) < 1e-6, "somme des secteurs = durée du tour");
});
test("une trace sans rapport avec le circuit est rejetée avec un message clair", () => {
  const c = E.stripMeta(makeCircuit());
  const far = ride({ laps: 3, offset: [5000, 5000] });
  const D = E.computeRace({ circuit: c, race: { name: "t" }, riders: [{ id: "b", name: "B", points: far }, { id: "c", name: "C", points: [] }] });
  assert.equal(D.riders[0].status, "rejeté"); assert.match(D.riders[0].warnings.join(" "), /Aucun tour complet|circuit différent/); assert.equal(D.riders[1].status, "rejeté"); assert.equal(D.laps.length, 0);
});
test("un trou de signal est signalé, sans faux tour", () => {
  const c = E.stripMeta(makeCircuit());
  const D = E.computeRace({ circuit: c, race: { name: "t" }, riders: [{ id: "g", name: "G", points: ride({ laps: 3, gapAt: [100, 108] }) }] });
  assert.equal(D.riders[0].status, "à vérifier"); assert.match(D.riders[0].warnings.join(" "), /trou/);
});
test("déterminisme : mêmes entrées, mêmes sorties", () => {
  const c = E.stripMeta(makeCircuit()), riders = [{ id: "a", name: "A", points: ride({ laps: 3, v: slowSector }) }];
  const strip = (D) => { const o = JSON.parse(JSON.stringify(D)); delete o.generated_utc; return JSON.stringify(o); };
  assert.equal(strip(E.computeRace({ circuit: c, race: { name: "t" }, riders })), strip(E.computeRace({ circuit: c, race: { name: "t" }, riders })));
});
test("horodatages non monotones : les doublons sont écartés", () => {
  const p = ride({ laps: 2 }); p.splice(10, 0, { ...p[10] }); const tr = E.prepareTrack(p, proj); assert.equal(tr.dropped, 1);
});
test("proposition de secteurs : déterministe et couvrant tout le circuit", () => {
  const c = makeCircuit(), tracks = [E.prepareTrack(ride({ laps: 4, v: slowSector }), proj)];
  const a = E.suggestSectors(c, tracks), b = E.suggestSectors(c, tracks); assert.deepEqual(a, b); assert.equal(a[0].s, 0);
});
test("contrat : un circuit exporté se recharge et donne le même résultat", () => {
  const c = makeCircuit(), c2 = JSON.parse(JSON.stringify(E.stripMeta(c))), pts = ride({ laps: 3 });
  const f = (cc) => E.computeRace({ circuit: cc, race: { name: "t" }, riders: [{ id: "a", name: "A", points: pts }] }).laps.map((l) => l.duration_s);
  assert.deepEqual(f(E.stripMeta(c)), f(c2)); assert.equal(c2.schema_version, 1); assert.equal(c2.kind, "cx-circuit");
});

// ---- départ distinct de la ligne, fin par durée, abandon ----
const CATS = [{ id: "c", label: "Cat", duration_min: 10 }];
const race = (pts, extra) => E.computeRace({ circuit: E.stripMeta(makeCircuit()), race: { name: "t", tz_offset_min: 0, categories: CATS }, riders: pts.map((p, i) => ({ id: "r" + i, name: "R" + i, category: "c", points: p })), ...extra });
test("départ 120 m après la ligne : tour de départ, coup de feu détecté, fin au premier passage après 10 min", () => {
  const D = race([ride({ laps: 4, startS: 120, stand: 20 })]), c = D.categories[0];
  assert.match(c.gun_source, /détecté/); assert.ok(Math.abs(c.start_m - 120) < 15, "départ " + c.start_m);
  assert.equal(D.start_laps.length, 1); assert.ok(Math.abs(D.start_laps[0].covered_m - (PERIM - 120)) < 15);
  const gun = c.gun_utc - T0, lap = PERIM / 6, first = 20 + (PERIM - 120) / 6; let expect = first, n = 1; while (expect < gun + 600) { expect += lap; n++; }
  const r = D.riders[0]; assert.equal(r.finished, true); assert.equal(r.race_laps, n); assert.ok(Math.abs(r.race_time_s - (expect - gun)) < 2.5, r.race_time_s + " vs " + (expect - gun));
  assert.equal(D.classification[0].rank, 1);
});
test("départ 50 m avant la ligne : pas de tour de départ, tours comptés depuis la ligne", () => {
  const D = race([ride({ laps: 4, startS: PERIM - 50, stand: 20 })]); assert.equal(D.start_laps.length, 0); assert.ok(D.riders[0].laps_detected >= 2);
});
test("abandon : tours complets analysés, pas de temps de course, les autres coureurs inchangés", () => {
  const full = ride({ laps: 4, startS: 120, stand: 20 }), cut = ride({ laps: 2.5, startS: 120, stand: 20 });
  const D = race([full, cut]), a = D.riders[0], b = D.riders[1];
  assert.equal(b.finished, false); assert.equal(b.race_time_s, null); assert.ok(b.laps_detected >= 1); assert.match(b.info.join(" "), /Abandon/);
  assert.equal(a.finished, true); const alone = race([full]).riders[0]; assert.equal(a.race_time_s, alone.race_time_s);
  assert.deepEqual(D.classification.map((x) => x.name), ["R0", "R1"]); assert.equal(D.classification[1].rank, null);
});
test("coup de feu saisi : prioritaire sur la détection", () => {
  const pts = ride({ laps: 4, startS: 120, stand: 20 }), D = race([pts], { race: { name: "t", tz_offset_min: 0, categories: [{ id: "c", label: "Cat", duration_min: 10, gun_local_s: (T0 % 86400) + 20 }] } });
  assert.equal(D.categories[0].gun_source, "saisi"); assert.ok(Math.abs(D.categories[0].gun_utc - (T0 + 20)) < 1);
});
test("sans catégorie : comportement historique (pas de coup de feu ni de classement)", () => {
  const D = E.computeRace({ circuit: E.stripMeta(makeCircuit()), race: { name: "t" }, riders: [{ id: "a", name: "A", points: ride({ laps: 3 }) }] });
  assert.equal(D.classification.length, 0); assert.equal(D.start_laps.length, 0); assert.equal(D.riders[0].race_laps, null);
});

// ---- puissance (issue #8) ----
test("parseGPX lit la puissance (balise <power>, extensions Garmin) et ignore les valeurs absurdes", () => {
  const g = E.parseGPX(`<gpx><trk><trkseg>
    <trkpt lat="48.1" lon="2.1"><time>2026-11-15T13:00:00Z</time><extensions><power>250</power></extensions></trkpt>
    <trkpt lat="48.1" lon="2.1"><time>2026-11-15T13:00:01Z</time><extensions><gpxpx:PowerInWatts>310</gpxpx:PowerInWatts></extensions></trkpt>
    <trkpt lat="48.1" lon="2.1"><time>2026-11-15T13:00:02Z</time><extensions><power>99999</power></extensions></trkpt>
    <trkpt lat="48.1" lon="2.1"><time>2026-11-15T13:00:03Z</time></trkpt></trkseg></trk></gpx>`);
  assert.deepEqual(g.points.map((p) => p.power), [250, 310, null, null]);
});
test("puissance moyenne et pic par secteur ; absente quand le coureur n'a pas de capteur", () => {
  const c = E.stripMeta(makeCircuit()), pw = (s) => (s >= 400 && s < 500 ? 400 : 200);
  const D = E.computeRace({ circuit: c, race: { name: "t" }, riders: [{ id: "a", name: "A", points: ride({ laps: 3, v: slowSector, power: pw }) }, { id: "b", name: "B", points: ride({ laps: 3, v: slowSector }) }] });
  assert.equal(D.has_power, true); assert.equal(D.riders[0].has_power, true); assert.equal(D.riders[1].has_power, false);
  const a = D.results.filter((r) => r.rider === "a"), b = D.results.filter((r) => r.rider === "b");
  const sand = a.find((r) => r.sector === 2), road = a.find((r) => r.sector === 1);
  assert.ok(Math.abs(sand.power_avg_w - 400) < 15 && sand.power_peak_w === 400, "secteur 2 : " + sand.power_avg_w); assert.ok(road.power_avg_w > 190 && road.power_avg_w <= 400); assert.ok(road.power_peak_w >= 199 && road.power_peak_w < 260, "pic sur 5 s (et non plus le max instantané) : " + road.power_peak_w); assert.ok(sand.power_peak_w >= road.power_peak_w);
  assert.ok(b.every((r) => r.power_avg_w === null && r.power_peak_w === null)); assert.ok(D.laps.filter((l) => l.rider === "a").every((l) => l.power_avg_w > 200));
});

// départ HORS circuit (#18) : le coureur attend sur une portion d'accès jamais reparcourue, puis rejoint le circuit
function rideOffStart({ J = 400, away = 80, stand = 20, laps = 4 }) {
  const [jx, jy] = xyAt(J), nrm = Math.hypot(jx, jy), px = jx + away * jx / nrm, py = jy + away * jy / nrm, out = []; let t = 0;
  const push = (x, y) => { const g = proj.inv(x, y); out.push({ t: T0 + t, lat: g[0], lon: g[1], ele: 100 }); t += 1; };
  for (let q = 0; q < stand; q++) push(px, py);
  const dist = Math.hypot(px - jx, py - jy); for (let d = 6; d < dist; d += 6) push(px + (jx - px) * d / dist, py + (jy - py) * d / dist);
  let s = J; const total = J + laps * PERIM; while (s < total) { const [x, y] = xyAt(s); push(x, y); s += 6; }
  return { pts: out, P: [px, py], dist };
}
test("départ hors circuit : le clic sur la trace est conservé, le départ est détecté et le tour de départ compte l'approche", () => {
  const c = E.stripMeta(makeCircuit()), R = rideOffStart({}), tr = E.prepareTrack(R.pts, proj);
  const sp = E.startFromClick(c, tr, R.P[0], R.P[1]); assert.equal(sp.off_circuit, true); assert.ok(Math.abs(sp.s_m - 400) < 25, "jonction " + sp.s_m); assert.ok(Math.abs(sp.approach_m - R.dist) < 25, "approche " + sp.approach_m);
  const det = E.detectStart(c, tr); assert.ok(det.length >= 1 && det[0].off_circuit === true, "départ arrêté hors circuit détecté");
  const D = E.computeRace({ circuit: { ...c, start: { ...sp, source: "placé" } }, race: { name: "t", categories: [{ id: "a", label: "A", duration_min: 12 }] }, riders: [{ id: "a", name: "A", category: "a", points: R.pts }] });
  assert.equal(D.categories[0].start_off !== null, true); assert.equal(D.start_laps.length, 1, "tour de départ présent");
  assert.ok(Math.abs(D.start_laps[0].covered_m - (R.dist + PERIM - 400)) < 40, "distance " + D.start_laps[0].covered_m);
  assert.equal(D.riders[0].status, "analysé"); assert.equal(D.classification[0].rank, 1);
});
test("clic de départ : la trace lève l'ambiguïté quand deux passages du circuit sont proches", () => {
  const c = E.stripMeta(makeCircuit()), R = rideOffStart({ away: 0.1 }), tr = E.prepareTrack(R.pts, proj);
  const sp = E.startFromClick(c, tr, R.P[0], R.P[1]); assert.ok(!sp.off_circuit); assert.ok(Math.abs(sp.s_m - 400) < 15, "s " + sp.s_m);
});

// couloirs parallèles : un circuit en épingle (aller / retour distants de 15 m) ; la grille est entre les deux couloirs
test("épingle : un départ équidistant de deux couloirs ne fait pas perdre les tours", () => {
  const W = 400, G = 15, per = 2 * W + 2 * G;
  const at = (s) => { s = ((s % per) + per) % per; if (s < W) return [s, 0]; if (s < W + G) return [W, s - W]; if (s < 2 * W + G) return [W - (s - W - G), G]; return [0, G - (s - 2 * W - G)]; };
  const mk = (s0, laps, stand) => { const out = []; let t = 0, s = s0; const total = s0 + laps * per; for (let q = 0; q < stand; q++) { const [x, y] = at(s); const g = proj.inv(x, y); out.push({ t: T0 + t++, lat: g[0], lon: g[1], ele: 100 }); } while (s < total) { const [x, y] = at(s), g = proj.inv(x, y); out.push({ t: T0 + t++, lat: g[0], lon: g[1], ele: 100 }); s += 6; } return out; };
  const ref = E.prepareTrack(mk(0, 3, 0), proj), c = E.stripMeta(E.buildCircuit({ track: ref, proj, tLine: 0.5, refLap: "auto", name: "Epingle", version: "1", sectors: [{ category: "roulant" }] }));
  // départ à mi-chemin du retour, décalé de 7,6 m côté « aller » : à peine plus proche de l'aller que du retour
  const sStart = W + G + 250, pts = mk(sStart, 3, 10).map((p, i) => { if (i >= 12) return p; const q = proj.fwd(p.lat, p.lon); const g = proj.inv(q[0], q[1] - 7.6); return { ...p, lat: g[0], lon: g[1] }; });
  const D = E.computeRace({ circuit: c, race: { name: "t", tz_offset_min: 0 }, riders: [{ id: "a", name: "A", points: pts }] });
  const laps = D.laps.filter((l) => l.rider === "a"); assert.ok(laps.length >= 2, "tours détectés : " + laps.length);
  const lt = laps.slice(0, 2).map((l) => l.duration_s); assert.ok(lt.every((d) => Math.abs(d - per / 6) < 6), "durées " + lt);
});

// ligne recoupée une 2e fois 40-60 s plus tard par un couloir voisin (Igny) : un seul passage par tour, le plus proche de la ligne
test("ligne franchie deux fois par tour (boucle voisine) : un seul passage retenu, celui qui est sur la ligne", () => {
  const W = [[-60, 0], [60, 0], [60, 30], [-60, 30], [-60, 15], [60, 15], [200, 100], [200, -300], [-200, -300], [-200, 0], [-60, 0], [60, 0], [60, 30], [-60, 30], [-60, 15], [60, 15], [200, 100]];
  const out = []; let t = 0; for (let k = 1; k < W.length; k++) { const [x0, y0] = W[k - 1], [x1, y1] = W[k], d = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(d / 6)); for (let q = 0; q < n; q++) { const g = proj.inv(x0 + (x1 - x0) * q / n, y0 + (y1 - y0) * q / n); out.push({ t: T0 + t++, lat: g[0], lon: g[1], ele: 100 }); } }
  const tr = E.prepareTrack(out, proj), cr = E.findCrossings(tr, [0, 0], [1, 0]);
  assert.equal(cr.length, 2, "passages : " + cr.map((c) => c.lateral_m.toFixed(0)).join(","));
  assert.ok(cr.every((c) => Math.abs(c.lateral_m) < 3), "tous sur la ligne : " + cr.map((c) => c.lateral_m.toFixed(1)));
});

// compteur en pause automatique à la grille : l'attente laisse un TROU dans l'enregistrement, le départ doit quand même être détecté
test("départ arrêté avec pause automatique du compteur (trou à la grille) : départ et tour de départ détectés", () => {
  const pts = ride({ laps: 4, startS: 120, stand: 30 }).filter((p) => !(p.t - T0 >= 2 && p.t - T0 < 30));
  const D = race([pts]); assert.equal(D.start_laps.length, 1, "tour de départ"); assert.ok(Math.abs(D.categories[0].start_m - 120) < 25, "départ à " + D.categories[0].start_m + " m");
  const det = E.detectStart(E.stripMeta(makeCircuit()), E.prepareTrack(pts, proj)); assert.ok(det.length >= 1 && Math.abs(det[0].s_m - 120) < 25, "détection sur le circuit");
});

// fichiers qui n'ont pas démarré en même temps (enregistrement lancé plus tôt ou plus tard) : le coup de feu doit être trouvé en temps ABSOLU
test("coup de feu : consensus entre coureurs dont les fichiers démarrent à des heures différentes", () => {
  const a = ride({ laps: 4, startS: 120, stand: 80 }), b = ride({ laps: 4, startS: 120, stand: 80 }).slice(40);   // b : fichier démarré 40 s plus tard (attente déjà commencée)
  const D = race([a, b]); assert.match(D.categories[0].gun_source, /2 coureurs/); assert.equal(D.start_laps.length, 2, "tours de départ");
  assert.ok(Math.abs(D.categories[0].gun_utc - (T0 + 80)) < 4, "gun " + (D.categories[0].gun_utc - T0));
});

test("pic de puissance = max de la moyenne sur 5 s dans le secteur (un pic d'1 s ne compte pas)", () => {
  const c = E.stripMeta(makeCircuit()), pw = (s) => (s >= 100 && s < 106 ? 900 : s >= 250 && s < 290 ? 350 : 200);   // 1 s à 900 W (v = 6 m/s) ; effort soutenu à 350 W
  const D = E.computeRace({ circuit: c, race: { name: "t" }, riders: [{ id: "a", name: "A", points: ride({ laps: 3, v: slowSector, power: pw }) }] });
  const s1 = D.results.find((r) => r.rider === "a" && r.sector === 1 && r.lap === 2);
  assert.ok(s1.power_peak_w >= 340 && s1.power_peak_w <= 360, "pic " + s1.power_peak_w + " (un sprint d'1 s à 900 W est lissé)");
});

// #14 : qualité des secteurs
test("trou de signal DANS un secteur : secteur inutilisable et exclu par défaut ; temps de tour et autres secteurs intacts", () => {
  const c = E.stripMeta(makeCircuit()), mk = (g) => ride({ laps: 4, v: slowSector, gapAt: g });
  const D = E.computeRace({ circuit: c, race: { name: "t" }, riders: [{ id: "a", name: "A", points: mk([380, 392]) }, { id: "b", name: "B", points: mk(null) }] });
  const row = (rid, lap, sec) => D.results.find((r) => r.rider === rid && r.lap === lap && r.sector === sec);
  assert.equal(row("a", 2, 3).reliability, "inutilisable"); assert.equal(row("a", 2, 3).excluded_default, true); assert.ok(/trou de signal/.test(row("a", 2, 3).reasons[0]));
  assert.equal(row("a", 3, 3).reliability, "ok"); assert.equal(row("b", 2, 3).reliability, "ok"); assert.equal(D.quality.counts.inutilisable >= 1, true);
  const la = D.laps.filter((l) => l.rider === "a"), lb = D.laps.filter((l) => l.rider === "b"); assert.ok(la.every((l, i) => Math.abs(l.duration_s - lb[i].duration_s) < 1.5), "temps de tour inchangés");
  assert.ok(D.riders[0].warnings.some((w) => /exclu/.test(w)));
  assert.equal(E.isExcluded(D, row("a", 2, 3)), true); D.exclusions["a|2|3"] = false; assert.equal(E.isExcluded(D, row("a", 2, 3)), false);   // forçage utilisateur
  assert.match(E.sectorsCSV(D), /reliability,excluded,reasons/);
});
test("écart latéral systématique : alerte « circuit à revoir », pas d'exclusion automatique", () => {
  const c = E.stripMeta(makeCircuit()), D = E.computeRace({ circuit: c, race: { name: "t" }, riders: [{ id: "a", name: "A", points: ride({ laps: 4, offset: [30, 0] }) }, { id: "b", name: "B", points: ride({ laps: 4, offset: [30, 0] }) }] });
  assert.ok(D.quality.circuit_alerts.length >= 1, "alertes " + D.quality.circuit_alerts.length); assert.equal(D.results.filter((r) => r.excluded_default).length, 0);
});

test("fichier arrêté à 30 m de la ligne : dernier passage estimé et signalé ; arrêt à 300 m : pas d'estimation", () => {
  const c = E.stripMeta(makeCircuit()), full = ride({ laps: 4, startS: 120 }), go = (cut) => E.computeRace({ circuit: c, race: { name: "t", tz_offset_min: 60 }, riders: [{ id: "a", name: "A", points: full.slice(0, full.length - cut) }] });
  const D0 = go(0), D1 = go(25), D2 = go(70);   // départ décalé de 120 m : cut = 25 points (6 m) → arrêt à 30 m avant la ligne ; 70 → 300 m
  const n0 = D0.laps.length;
  assert.equal(D1.laps.length, n0, "arrêt à 30 m de la ligne : même nombre de tours");
  assert.ok(D1.laps[D1.laps.length - 1].estimated_end, "dernier tour marqué estimé");
  assert.ok(Math.abs(D1.laps[D1.laps.length - 1].duration_s - D0.laps[n0 - 1].duration_s) < 1.5, "durée estimée proche du réel");
  assert.equal(D2.laps.length, n0 - 1, "arrêt à 300 m de la ligne : pas d'estimation");
  assert.ok(!D0.laps.some((l) => l.estimated_end));
});
