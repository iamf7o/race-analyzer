/*! Cyclocross Analyzer — application locale (Circuit → Course → Résultats). Aucune donnée n'est envoyée : tout se calcule dans le navigateur. */
(function () {
  "use strict";
  const E = CXEngine, U = CXUI, esc = U.esc, LS_KEY = "cxa.circuits.v1";
  const PRISTINE = "<!doctype html>\n" + document.documentElement.outerHTML;   // page telle que chargée, avant tout rendu (export partageable)
  const $ = (s, el) => (el || document).querySelector(s);
  const store = { load() { try { return JSON.parse(localStorage.getItem(LS_KEY) || "[]"); } catch (e) { return []; } }, save(a) { try { localStorage.setItem(LS_KEY, JSON.stringify(a)); } catch (e) { /* stockage indisponible : l'export reste possible */ } } };
  const tzAt = (epoch) => -new Date((epoch || Date.now() / 1000) * 1000).getTimezoneOffset();
  const tzLabel = (m) => "UTC" + (m >= 0 ? "+" : "−") + Math.floor(Math.abs(m) / 60) + (Math.abs(m) % 60 ? ":" + String(Math.abs(m) % 60).padStart(2, "0") : "");
  const readText = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsText(f); });
  const download = (name, text, type) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: type || "application/json" })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); };
  const parseHMS = (t) => { const m = /^\s*(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?\s*$/.exec(t || ""); return m ? +m[1] * 3600 + +m[2] * 60 + (+m[3] || 0) : null; };
  const cleanName = (f) => f.replace(/\.gpx$/i, "").replace(/[_\-.]+/g, " ").replace(/^\s*[0-9a-f]{6,}\s+/i, "").trim() || f;

  const newDraft = () => ({ mode: "new", fileName: "", track: null, proj: null, tz: tzAt(), lineText: "", tLine: null, refLap: "auto", base: null, circuit: null, prof: null, sectors: [{ s: 0, category: "roulant", sub: "", label: "" }], name: "", version: "1", error: "", info: "", clickMode: null });
  const S = { tab: "circuit", lib: [], draft: newDraft(), race: { name: "", date: "", tz: tzAt(), circuitId: "", files: [], msg: "", cats: [{ id: "1-2", label: "Cat 1-2", duration_min: 50, gun: "" }, { id: "3-4", label: "Cat 3-4", duration_min: 40, gun: "" }] }, results: null, resultsEl: null, bg: true };
  let mapT = null;

  /* ---------- bibliothèque de circuits ---------- */
  const persisted = () => S.lib.filter((c) => !c._builtin);
  // un circuit déjà enregistré sous le même nom ET la même version ne peut pas être écrasé par un contenu différent (#16) : il faut changer le nom ou la version
  const circSig = (c) => JSON.stringify([c.hash, c.name, c.sectors.map((s) => [s.start_m, s.end_m, s.category, s.sub || "", s.label || ""]), c.start ? [c.start.s_m, !!c.start.off_circuit, c.start.x, c.start.y, c.start.time_utc || null] : null]);
  function commitCircuit(d) {
    const c = d.circuit; if (!c) return false;
    const old = S.lib.find((x) => x.id === c.id && x.version === c.version);
    if (old && !old._builtin && circSig(old) !== circSig(c)) { d.error = "Un circuit « " + old.name + " » v" + old.version + " existe déjà avec un contenu différent. Changez le nom (ou la version) pour enregistrer vos modifications : les analyses faites avec l'ancien modèle restent valables."; return false; }
    if (old && old._builtin && circSig(old) !== circSig(c)) { d.error = "« " + old.name + " » est un exemple fourni : changez le nom pour enregistrer vos modifications."; return false; }
    addToLib(c); const id = c.id + "@" + c.version; if (S.race.circuitId !== id) { S.race.circuitId = id; S.results = null; S.resultsEl = null; }   // le nouveau modèle devient le circuit par défaut de l'étape Course
    d.error = ""; return true;
  }
  function addToLib(c, builtin) { const clean = E.stripMeta(c); if (builtin) clean._builtin = true; S.lib = S.lib.filter((x) => !(x.id === clean.id && x.version === clean.version)); S.lib.push(clean); if (!builtin) store.save(persisted()); }

  /* ---------- circuit : fichier de référence, ligne, secteurs ---------- */
  async function loadRefFile(file) {
    const d = (S.draft = newDraft()); d.fileName = file.name; d.name = cleanName(file.name);
    try {
      const g = E.parseGPX(await readText(file)); if (g.points.length < 10) throw new Error("Aucun point horodaté exploitable dans ce fichier (" + g.points.length + ").");
      d.proj = E.makeProjection(g.points[0].lat, g.points[0].lon); d.track = E.prepareTrack(g.points, d.proj); d.tz = tzAt(d.track.t0); d.clickMode = "line"; d.info = g.warnings.join(" · ");
    } catch (e) { d.error = e.message; }
    render();
  }
  function applyLine() {
    const d = S.draft; d.error = ""; d.base = d.circuit = d.prof = null; if (!d.track) return;
    const hms = parseHMS(d.lineText); if (hms === null) { if (d.lineText) d.error = "Horodatage illisible : utilisez hh:mm:ss (heure locale)."; d.tLine = null; return; }
    const localStart = d.track.t0 + d.tz * 60, day = Math.floor(localStart / 86400) * 86400; let ep = day + hms - d.tz * 60; if (ep < d.track.t0 - 1) ep += 86400;
    const t = ep - d.track.t0; if (t < 0 || t > d.track.t[d.track.n - 1]) { d.error = "Cet horodatage est hors du fichier (" + U.hms(d.track.t0, d.tz) + " → " + U.hms(d.track.t0 + d.track.t[d.track.n - 1], d.tz) + ", " + tzLabel(d.tz) + ")."; d.tLine = null; return; }
    d.tLine = t; if (d.clickMode === "line") d.clickMode = null; rebuildBase();
  }
  function autoStartRaw() {
    const d = S.draft; if (!d.base || !d.track) return;
    const c = E.detectStart(d.base, d.track);
    if (c.length) { const x = c[0]; d.start = { ...x, time_utc: Math.round(x.t_utc), source: "détecté" }; delete d.start.t_utc; d.startText = U.hms(x.t_utc, d.tz); d.startNote = c.length > 1 ? c.length + " départs arrêtés trouvés : le premier est retenu." : ""; }
    else { d.start = null; d.startText = ""; d.startNote = "Aucun départ arrêté détecté dans ce fichier : le départ sera supposé sur la ligne."; }
  }
  function applyStart() {
    const d = S.draft; d.error = ""; if (!d.base || !d.track) return;
    if (!d.startText.trim()) { d.start = null; d.startNote = ""; return refreshSectors(); }
    const hms = parseHMS(d.startText); if (hms === null) { d.error = "Horodatage illisible : utilisez hh:mm:ss (heure locale)."; return; }
    const day = Math.floor((d.track.t0 + d.tz * 60) / 86400) * 86400; let ep = day + hms - d.tz * 60; if (ep < d.track.t0 - 1) ep += 86400;
    const x = E.startAtTime(d.base, d.track, ep); if (!x) { d.error = "Cet horodatage est hors du fichier de référence."; return; }
    d.start = { ...x, time_utc: Math.round(ep), source: "saisi" }; delete d.start.t_utc; d.startNote = ""; refreshSectors();
  }
  function rebuildBase() {
    const d = S.draft;
    try {
      d.base = E.buildCircuit({ track: d.track, proj: d.proj, tLine: d.tLine, refLap: d.refLap, name: d.name || "Circuit", version: d.version, sectors: [{ category: "roulant" }], source: { file: d.fileName } });
      d.prof = E.speedProfile(d.base, [d.track]); if (!(d.start && d.start.source === "saisi")) autoStartRaw(); refreshSectors();
    } catch (e) { d.error = e.message; d.base = d.circuit = d.prof = null; }
  }
  function refreshSectors() { const d = S.draft, b = d.base; if (!b) return; d.circuit = E.withSectors(b, d.sectors); d.circuit.name = d.name || b.name; d.circuit.version = d.version; d.circuit.id = E.slug(d.circuit.name); d.sectors = d.circuit.sectors.map((s) => ({ s: s.start_m, category: s.category, sub: s.sub, label: s.label })); if (d.start) d.circuit.start = d.start; else delete d.circuit.start; }
  function openSaved(id) {
    const c = S.lib.find((x) => x.id + "@" + x.version === id); if (!c) return; const d = (S.draft = newDraft());
    d.mode = "saved"; d.base = JSON.parse(JSON.stringify(c)); d.start = c.start || null; d.startText = c.start && c.start.time_utc ? U.hms(Date.parse(c.start.time_utc) / 1000, d.tz) : ""; d.name = c.name; d.version = c.version; d.fileName = (c.line && c.line.source_file) || ""; d.sectors = c.sectors.map((s) => ({ s: s.start_m, category: s.category, sub: s.sub, label: s.label })); refreshSectors(); render();
  }
  const meta = () => (S.draft.base && S.draft.base._meta) || null;
  const SUBS = { technique: [["", "non qualifié"], ["sable", "sable"], ["escaliers", "escaliers"], ["gros D+", "gros D+"]], roulant: [["", "non qualifié"], ["pavés", "pavés"]] };
  const subOptions = (cur, cat) => { const o = (SUBS[cat] || SUBS.technique).slice(); if (cur && !o.some(([v]) => v === cur)) o.push([cur, cur]); return o.map(([v, l]) => `<option value="${esc(v)}" ${v === (cur || "") ? "selected" : ""}>${esc(l)}</option>`).join(""); };
  function setSectorField(i, f, v) {
    const d = S.draft, sec = d.sectors[i]; d.error = "";
    if (f === "s") { sec.s = Math.max(0, Math.round(+v || 0)); }
    else if (f === "time") { const m = meta(), hms = parseHMS(v); if (!m || hms === null) { d.error = "Horodatage illisible (hh:mm:ss, heure locale)."; return; }
      const localStart = m.t0 + d.tz * 60, day = Math.floor(localStart / 86400) * 86400; let ep = day + hms - d.tz * 60; if (ep < m.t0 + m.refStartT - 1) ep += 86400; const t = ep - m.t0;
      if (t < m.refStartT - 1 || t > m.refEndT + 1) { d.error = "Cet horodatage n'est pas dans le tour de référence (" + U.hms(m.refStartT + m.t0, d.tz) + " → " + U.hms(m.refEndT + m.t0, d.tz) + ")."; return; } sec.s = Math.round(m.sAtTime(t)); }
    else { sec[f] = v; if (f === "category") sec.sub = ""; }
    refreshSectors();
  }

  /* ---------- carte du circuit ---------- */
  function circuitMap() {
    const d = S.draft, c = d.circuit || d.base, tr = d.track; if (!c && !tr) return `<div class="note">Chargez un GPX de référence ou ouvrez un circuit enregistré.</div>`;
    const proj = c ? E.makeProjection(c.projection.lat0, c.projection.lon0) : d.proj, ref = c ? c.ref.xy : [], px = [], py = [];
    ref.forEach((p) => { px.push(p[0]); py.push(p[1]); }); if (tr) for (let i = 0; i < tr.n; i += 3) { px.push(tr.x[i]); py.push(tr.y[i]); }
    const MINX = Math.min(...px), MAXX = Math.max(...px), MINY = Math.min(...py), MAXY = Math.max(...py), W = 640, H = 560, pad = 24, k = Math.min((W - 2 * pad) / (MAXX - MINX || 1), (H - 2 * pad) / (MAXY - MINY || 1));
    const X = (x) => pad + (x - MINX) * k, Y = (y) => pad + (MAXY - y) * k; mapT = { k, pad, MINX, MAXY, W, H };
    let g = "";
    if (S.bg) { const mg = U.PAN_MARGIN * W / k, a = proj.inv(MINX - mg, MINY - mg), b = proj.inv(MAXX + mg, MAXY + mg); g += `<clipPath id="cclip"><rect x="${-U.PAN_MARGIN * W}" y="${-U.PAN_MARGIN * W}" width="${W * (1 + 2 * U.PAN_MARGIN)}" height="${H + 2 * U.PAN_MARGIN * W}"/></clipPath><g clip-path="url(#cclip)">${U.tilesSVG((lat, lon) => { const p = proj.fwd(lat, lon); return [X(p[0]), Y(p[1])]; }, { minLat: a[0] - 0.0004, maxLat: b[0] + 0.0004, minLon: a[1] - 0.0006, maxLon: b[1] + 0.0006 })}</g>`; }
    if (tr) { let pts = ""; for (let i = 0; i < tr.n; i += 2) pts += X(tr.x[i]).toFixed(1) + "," + Y(tr.y[i]).toFixed(1) + " "; g += `<polyline points="${pts}" fill="none" stroke="#868e96" stroke-width="1.5" data-sw="1.5" opacity=".6" ${d.clickMode === "line" ? 'style="cursor:crosshair"' : ""}/>`; }
    if (c) {
      c.sectors.forEach((s) => { let pts = ""; for (let i = s.start_m; i <= Math.min(s.end_m, ref.length - 1); i += 2) pts += X(ref[i][0]).toFixed(1) + "," + Y(ref[i][1]).toFixed(1) + " "; g += `<polyline points="${pts}" fill="none" stroke="${U.CAT[U.catOf(s)]}" data-col="${U.CAT[U.catOf(s)]}" data-sid="${s.id}" stroke-width="6" data-sw="6" stroke-linecap="butt" data-tip="${esc("S" + s.id + " · " + (s.label || s.sub || s.category) + " · " + s.length_m + " m")}"/>`; });
      c.sectors.forEach((s) => { const p = ref[Math.min(Math.round((s.start_m + s.end_m) / 2), ref.length - 1)]; g += `<circle data-sid="${s.id}" cx="${X(p[0])}" cy="${Y(p[1])}" r="9" data-r="9" fill="var(--card)" stroke="var(--ink)" stroke-width="1.5" data-sw="1.5"/><text data-zs="${X(p[0])},${Y(p[1])},0" transform="translate(${X(p[0])},${Y(p[1])})" x="0" y="4" text-anchor="middle" style="fill:var(--ink);font-weight:700;font-size:10px">${s.id}</text>`; });
      const p0 = ref[0], p1 = ref[Math.min(6, ref.length - 1)], ang = Math.atan2(-(p1[1] - p0[1]), p1[0] - p0[0]);
      g += `<g data-zs="${X(p0[0])},${Y(p0[1])},${ang * 180 / Math.PI}" transform="translate(${X(p0[0])},${Y(p0[1])}) rotate(${ang * 180 / Math.PI})"><line x1="0" y1="-15" x2="0" y2="15" stroke="#c2255c" stroke-width="3.5"/><polygon points="16,0 5,-7 5,7" fill="#c2255c"/></g><text data-zs="${X(p0[0])},${Y(p0[1])},0" transform="translate(${X(p0[0])},${Y(p0[1])})" x="8" y="30" style="fill:#c2255c;font-weight:700">arrivée</text>`;
      if (d.start && isFinite(d.start.s_m) && d.start.s_m < ref.length) { const q = d.start.off_circuit && isFinite(d.start.x) ? [d.start.x, d.start.y] : ref[d.start.s_m], jn = ref[d.start.s_m]; if (d.start.off_circuit) g += `<line x1="${X(q[0])}" y1="${Y(q[1])}" x2="${X(jn[0])}" y2="${Y(jn[1])}" stroke="#2f9e44" stroke-width="2" data-sw="2" stroke-dasharray="5 4"/>`; g += `<g data-tip="${esc((d.start.off_circuit ? "Départ hors circuit (rejoint le circuit à " + d.start.s_m + " m après la ligne, approche ≈ " + (d.start.approach_m || 0) + " m)" : "Départ à " + d.start.s_m + " m après la ligne") + " (" + (d.start.source || "") + ")")}"><g data-zs="${X(q[0])},${Y(q[1])},0" transform="translate(${X(q[0])},${Y(q[1])})"><circle cx="0" cy="0" r="8" fill="#2f9e44" stroke="#fff" stroke-width="2"/><path d="M-3,4 V-5 L5,-2 L-3,1" fill="#fff"/></g></g><text data-zs="${X(q[0])},${Y(q[1])},0" transform="translate(${X(q[0])},${Y(q[1])})" x="12" y="4" style="fill:#2f9e44;font-weight:700;paint-order:stroke;stroke:#fff;stroke-width:3px">départ${d.start.source === "détecté" ? " (suggéré)" : ""}</text>`; }
    }
    if (S.bg) g += `<text x="${W - 6}" y="${H - 6}" text-anchor="end" style="font-size:10px">${U.baseAttr()}</text>`;
    const banner = d.clickMode === "line" ? "Cliquez sur la trace grise à l'endroit de la ligne d'arrivée" : d.clickMode === "sector" ? "Cliquez sur le circuit pour ajouter une limite de secteur" : d.clickMode === "start" ? "Cliquez sur la trace à l'endroit du départ (grille), sur le circuit ou en dehors" : "";
    return `${banner ? `<div class="banner">${banner} <button class="btn" data-act="cancel-click">Annuler</button></div>` : ""}<div class="mapwrap">${U.zoomCtl}<svg id="cmap" viewBox="0 0 ${W} ${H}" style="${d.clickMode ? "cursor:crosshair" : ""}">${g}</svg></div><div class="legend">${["roulant", "technique", "sable"].map((x) => `<span><i style="background:${U.CAT[x]}"></i>${x}</span>`).join("")}<label class="chk"><input type="checkbox" data-act="bg" ${S.bg ? "checked" : ""}> fond de carte (internet)</label>${U.baseSelect()}</div>`;
  }
  function mapClick(e) {
    const d = S.draft; if (!d.clickMode || !mapT) return; const svg = $("#cmap"), r = svg.getBoundingClientRect();
    const vb = svg.viewBox.baseVal, sx = vb.x + (e.clientX - r.left) / r.width * vb.width, sy = vb.y + (e.clientY - r.top) / r.height * vb.height, x = (sx - mapT.pad) / mapT.k + mapT.MINX, y = mapT.MAXY - (sy - mapT.pad) / mapT.k;
    if (d.clickMode === "line" && d.track) { const tr = d.track; let b = 0, bd = Infinity; for (let i = 0; i < tr.n; i++) { const q = Math.hypot(tr.x[i] - x, tr.y[i] - y); if (q < bd) { bd = q; b = i; } } d.lineText = U.hms(tr.t0 + tr.t[b], d.tz); d.clickMode = null; applyLine(); }
    else if (d.clickMode === "start" && (d.circuit || d.base)) { const sp = E.startFromClick(d.circuit || d.base, d.track, x, y); d.start = { ...sp, source: "placé" }; d.startText = ""; d.startNote = ""; d.clickMode = null; refreshSectors(); }
    else if (d.clickMode === "sector" && d.circuit) { const ref = d.circuit.ref.xy; let b = 0, bd = Infinity; for (let i = 0; i < ref.length; i++) { const q = Math.hypot(ref[i][0] - x, ref[i][1] - y); if (q < bd) { bd = q; b = i; } } d.sectors.push({ s: b, category: "technique", sub: "", label: "" }); d.clickMode = null; refreshSectors(); }
    render();
  }

  /* ---------- pages ---------- */
  function viewCircuit() {
    const d = S.draft, c = d.circuit, m = meta(), tr = d.track, q = tr && tr.quality;
    const tzOpts = Array.from({ length: 27 }, (_, i) => (i - 12) * 60).map((v) => `<option value="${v}" ${v === d.tz ? "selected" : ""}>${tzLabel(v)}${v === 60 ? " (France, hiver)" : v === 120 ? " (France, été)" : v === 0 ? "" : ""}</option>`).join("");
    const libOpts = S.lib.map((x) => `<option value="${esc(x.id + "@" + x.version)}">${esc(x.name)} · v${esc(x.version)}${x._builtin ? " (exemple)" : ""}</option>`).join("");
    let h = `<div class="cols"><div class="stack">`;
    h += `<div class="card"><h2>1 · Source</h2>
      <p class="hint">Un GPX de référence : une sortie contenant au moins un tour complet du circuit (idéalement 2 tours ou plus).</p>
      <input type="file" id="refFile" accept=".gpx,application/gpx+xml">
      ${tr ? `<p class="kv"><b>${esc(d.fileName)}</b> · ${q.point_count} points · ${U.fmt(q.duration_s, 0)} · début ${U.hms(tr.t0, d.tz)} (${tzLabel(d.tz)}) · 1 point toutes les ${q.median_interval_s.toFixed(1)} s${q.gaps_gt5s ? ` · <span class="flag">${q.gaps_gt5s} trou(s) &gt; 5 s</span>` : ""}</p>` : ""}
      ${d.info ? `<p class="flag">${esc(d.info)}</p>` : ""}
      <div class="ctl" style="margin-top:8px"><span>ou circuit enregistré :</span><select id="libSel">${libOpts || "<option value=''>(aucun)</option>"}</select><button class="btn" data-act="open-saved">Ouvrir</button><label class="btn file">Importer circuit.json<input type="file" id="impCircuit" accept=".json,application/json" hidden></label></div></div>`;
    if (tr) {
      const cr = (m && m.crossings) || [];
      h += `<div class="card"><h2>2 · Ligne d'arrivée</h2>
        <p class="hint">C'est la ligne qui découpe les tours. Saisissez l'heure à laquelle un coureur la franchit (comme sur Strava), ou cliquez sur la trace.</p>
        <div class="ctl"><span>Fuseau</span><select id="tzSel">${tzOpts}</select><span>Heure locale</span><input type="text" id="lineTxt" placeholder="hh:mm:ss" value="${esc(d.lineText)}" size="9"><button class="btn" data-act="pick-line">Choisir sur la carte</button></div>
        ${d.tLine !== null ? `<p class="note">= ${U.hms(tr.t0 + d.tLine, 0)} UTC</p>` : ""}
        ${cr.length ? `<div class="scroll"><table><thead><tr><th>Tour</th><th>Début</th><th>Durée</th><th>Tour de référence</th></tr></thead><tbody>${cr.slice(0, -1).map((x, i) => `<tr><td>${i + 1}</td><td>${U.hms(x.t_utc, d.tz)}</td><td>${U.fmt(cr[i + 1].t - x.t)}</td><td><input type="radio" name="refLap" value="${i}" ${m.refLap === i ? "checked" : ""}></td></tr>`).join("")}</tbody></table></div><p class="note">${cr.length} passages détectés = ${cr.length - 1} tours complets entre deux passages${d.start && d.base && (d.base.length_m - d.start.s_m) >= 100 ? ", auxquels s'ajoute le <b>tour de départ</b> (du départ à la 1re ligne, ≈ " + ((d.start.off_circuit ? (d.start.approach_m || 0) : 0) + d.base.length_m - d.start.s_m) + " m) : " + cr.length + " tours en tout dans la course" : ""}. Le tour de référence donne la forme du circuit : choisissez un tour propre, sans chute ni erreur de trajectoire.</p>` : ""}</div>`;
    }
    if (d.base) h += `<div class="card"><h2>2b · Ligne de départ <span class="note">· si elle n'est pas sur la ligne d'arrivée</span></h2>
        <p class="hint">Le départ est rarement sur la ligne d'arrivée. Une position est suggérée d'après le GPX de référence (arrêt de quelques secondes puis accélération). Vous pouvez la déplacer en cliquant sur le plan (le fond satellite aide) ou saisir l'heure à laquelle le coureur démarre.</p>
        <div class="ctl"><span>Heure locale du départ</span><input type="text" id="startTxt" placeholder="hh:mm:ss" value="${esc(d.startText || "")}" size="9" ${tr ? "" : "disabled"}>${tr ? `<button class="btn" data-act="detect-start" title="Relancer la suggestion automatique">Détecter</button>` : ""}<button class="btn" data-act="pick-start">Placer sur la carte</button>${d.start ? `<button class="btn" data-act="clear-start" title="Le départ est alors supposé sur la ligne ou détecté sur les coureurs">Retirer</button>` : ""}</div>
        ${d.start ? (d.start.off_circuit ? `<p class="note">Départ <b>hors circuit</b> (${esc(d.start.source || "")}) : la trace rejoint le circuit à <b>${d.start.s_m} m</b> après la ligne, après ≈ ${d.start.approach_m || 0} m d'approche · le tour de départ fait ≈ ${(d.start.approach_m || 0) + (d.base.length_m || 0) - d.start.s_m} m.</p>` : `<p class="note">Départ à <b>${d.start.s_m} m</b> après la ligne (${esc(d.start.source || "circuit")}) · le tour de départ fait ≈ ${(d.base.length_m || 0) - d.start.s_m} m${d.base.length_m - d.start.s_m < 100 ? " (trop court : pas de tour de départ)" : ""}.</p>`) : ""}${d.startNote ? `<p class="note">${esc(d.startNote)}</p>` : ""}</div>`;
    h += `</div><div class="stack"><div class="card sticky"><h2>Plan</h2>${circuitMap()}</div>`;
    if (d.prof && c) {
      const v = d.prof.v_kmh, bands = c.sectors.map((s) => ({ x0: s.start_m, x1: s.end_m, color: U.CAT[U.catOf(s)], label: String(s.id) })), xs = v.map((_, i) => i * 10 + 5);
      h += `<div class="card"><h2>Vitesse médiane le long du tour</h2><div class="hint">${d.prof.laps_used} tour(s) du fichier de référence · aide à repérer sable, épingles et chicanes (vitesse mini)</div>${U.lineChart({ series: [{ color: "#1b1f24", pts: v.map((y, i) => [i * 10 + 5, y]), w: 1.8 }], xmin: 0, xmax: c.length_m, ymin: 0, ymax: Math.ceil(Math.max(...v) / 5) * 5 + 2, bands, xfmt: (x) => x + " m", yfmt: (y) => y + "", xs, ylabel: "km/h", tip: (x) => `<b>${x} m</b> · ${v[(x - 5) / 10].toFixed(1)} km/h`, h: 230 })}</div>`;
    }
    h += `</div></div>`;
    if (c) {
      const lat = m ? `${U.hms(m.refStartT + m.t0, d.tz)} → ${U.hms(m.refEndT + m.t0, d.tz)}` : "";
      h += `<div class="grid" style="grid-template-columns:minmax(0,2.3fr) minmax(280px,1fr);margin-top:12px;align-items:start"><div class="card"><h2>3 · Secteurs <span class="note">· ${c.length_m} m · ${c.sectors.length} secteur(s)</span></h2>
        <p class="hint">Le premier secteur commence à la ligne. Ajoutez des limites par position, par horodatage${m ? ` (dans le tour de référence : ${lat})` : ""} ou en cliquant sur la carte.</p>
        <div class="scroll"><table class="edit"><thead><tr><th>N°</th><th>Début (m)</th><th>Heure locale</th><th>Catégorie</th><th>Sous-cat.</th><th>Surnom</th><th>Long.</th><th></th></tr></thead><tbody>
        ${c.sectors.map((s, i) => `<tr data-sr="${s.id}"><td>${s.id}</td><td>${i === 0 ? "0 (ligne)" : `<input type="number" data-i="${i}" data-f="s" value="${s.start_m}" min="1" max="${c.length_m - 5}" style="width:72px">`}</td><td>${i === 0 ? (m ? U.hms(m.refStartT + m.t0, d.tz) : "") : `<input type="text" data-i="${i}" data-f="time" value="${m ? U.hms(m.timeAtS(s.start_m) + m.t0, d.tz) : ""}" size="9" ${m ? "" : "disabled"}>`}</td>
          <td><select data-i="${i}" data-f="category"><option ${s.category === "roulant" ? "selected" : ""}>roulant</option><option ${s.category === "technique" ? "selected" : ""}>technique</option></select></td><td><select data-i="${i}" data-f="sub">${subOptions(s.sub, s.category)}</select></td><td><input type="text" data-i="${i}" data-f="label" value="${esc(s.label)}" maxlength="50" size="22" placeholder="ex. épingle du bois"></td><td>${s.length_m} m</td><td>${i ? `<button class="btn" data-act="del-sector" data-i="${i}" title="Supprimer la limite">✕</button>` : ""}</td></tr>`).join("")}</tbody></table></div>
        <div class="ctl" style="margin-top:8px"><button class="btn" data-act="add-sector">+ Limite</button><button class="btn" data-act="pick-sector">+ Limite (clic carte)</button>${tr ? `<button class="btn" data-act="suggest" title="Règles déterministes : lent ou sinueux = technique">Suggérer des secteurs</button>` : ""}<button class="btn" data-act="reset-sectors">Un seul secteur</button></div>
        <p class="note">Les sous-catégories (sable, escaliers, pavés…) restent comprises dans les totaux roulant / technique ; elles sont détaillées en « dont … ».</p></div>
        <div class="card"><h2>4 · Enregistrer</h2><div class="ctl"><span>Nom</span><input type="text" id="cName" value="${esc(d.name)}" size="20"><span>Version</span><input type="text" id="cVer" value="${esc(d.version)}" size="5"></div>
        <div class="ctl" style="margin-top:8px"><button class="btn primary" data-act="save-circuit">Enregistrer dans ce navigateur</button><button class="btn" data-act="dl-circuit">Télécharger circuit.json</button><button class="btn" data-act="go-race">Étape suivante : Course →</button></div>
        <p class="note" title="Empreinte du circuit : ${esc(c.hash)}">${d.msg ? `<b>${esc(d.msg)}</b> ` : ""}Les résultats indiquent la version du circuit utilisée (v${esc(d.version)}).</p></div></div>`;
    }
    return h + (d.error ? `<div class="card err">${esc(d.error)}</div>` : "");
  }
  function viewRace() {
    const r = S.race, libOpts = S.lib.map((x) => `<option value="${esc(x.id + "@" + x.version)}" ${r.circuitId === x.id + "@" + x.version ? "selected" : ""}>${esc(x.name)} · v${esc(x.version)}${x._builtin ? " (exemple)" : ""}</option>`).join("");
    const rows = r.files.map((f, i) => `<tr><td>${esc(f.fileName)}</td><td><input type="text" data-fi="${i}" data-ff="rider" value="${esc(f.rider)}" size="14"></td><td><select data-fi="${i}" data-ff="cat">${r.cats.map((c) => `<option value="${esc(c.id)}" ${f.cat === c.id ? "selected" : ""}>${esc(c.label)}</option>`).join("")}</select></td><td>${f.q ? f.q.point_count + " pts · " + U.fmt(f.q.duration_s, 0) + " · " + U.hms(f.q.start_utc, r.tz) : ""}</td>
      <td>${f.status ? `<span class="st st-${f.status === "analysé" ? "ok" : f.status === "rejeté" ? "bad" : "warn"}">${esc(f.status)}</span> ${f.laps != null ? f.laps + " tour(s)" + (f.laps !== f.lapsComplete ? " <span class=\"sub2\">(dont départ)</span>" : "") : ""}<span class="sub2">${(f.warnings || []).map(esc).join(" · ")}</span>${(f.info || []).length ? `<span class="sub2">ℹ ${(f.info || []).map(esc).join(" · ")}</span>` : ""}` : (f.parseWarn ? `<span class="flag">${esc(f.parseWarn)}</span>` : "")}</td><td><button class="btn" data-act="rm-file" data-i="${i}">✕</button></td></tr>`).join("");
    return `<div class="card"><h2>Course à analyser</h2><div class="ctl"><span>Circuit</span><select id="rcCirc">${libOpts || "<option value=''>(aucun : créez-en un à l'étape 1)</option>"}</select><span>Nom de la course</span><input type="text" id="rcName" value="${esc(r.name)}" size="22" placeholder="ex. CX Stains"><span>Date</span><input type="text" id="rcDate" value="${esc(r.date)}" size="11" placeholder="aaaa-mm-jj"><span>Fuseau</span><select id="rcTz">${Array.from({ length: 27 }, (_, i) => (i - 12) * 60).map((v) => `<option value="${v}" ${v === r.tz ? "selected" : ""}>${tzLabel(v)}</option>`).join("")}</select></div></div>
      <div class="card" style="margin-top:12px"><h2>Fichiers GPX</h2><div class="dropzone" id="drop">Déposez les GPX ici <span class="note">ou</span> <label class="btn file">Choisir des fichiers<input type="file" id="raceFiles" accept=".gpx,application/gpx+xml" multiple hidden></label></div>
      <p class="hint">Un coureur par fichier. La <b>catégorie</b> donne la durée de la course (fin au premier passage de ligne après ce délai) et sépare les courses : seuls les coureurs d'une même catégorie sont classés et comparés entre eux.</p>
      ${r.files.length ? `<div class="scroll"><table class="edit"><thead><tr><th>Fichier</th><th>Coureur</th><th>Catégorie</th><th>Contenu</th><th>Statut</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : ""}
      <h2 style="margin-top:14px">Réglages des catégories</h2>
      <div class="scroll"><table class="edit"><thead><tr><th>Catégorie</th><th>Durée (min)</th><th>Coup de feu (heure locale)</th><th>Détecté / utilisé</th><th></th></tr></thead><tbody>${r.cats.map((c, i) => { const ci = S.results && (S.results.categories || []).find((x) => x.id === c.id); return `<tr><td><input type="text" data-ci="${i}" data-cf="label" value="${esc(c.label)}" size="14"></td><td><input type="number" data-ci="${i}" data-cf="duration_min" value="${c.duration_min || ""}" min="5" max="180" style="width:64px"></td><td><input type="text" data-ci="${i}" data-cf="gun" value="${esc(c.gun)}" placeholder="auto" size="9"></td><td class="note">${ci ? (ci.gun_local ? esc(ci.gun_local) + " · " + esc(ci.gun_source) + (ci.start_m !== null ? " · départ à " + ci.start_m + " m de la ligne (" + esc(ci.start_source) + ")" : "") : "non détecté : saisissez l'heure du départ") : "vide = détecté dans les fichiers"}</td><td>${r.cats.length > 1 ? `<button class="btn" data-act="rm-cat" data-i="${i}">✕</button>` : ""}</td></tr>`; }).join("")}</tbody></table></div>
      <div class="ctl" style="margin-top:6px"><button class="btn" data-act="add-cat">+ Catégorie</button><span class="note">La fin de course est le premier passage de ligne après (coup de feu + durée). Un coureur qui abandonne reste analysé sur ses tours complets.</span></div>
      <div class="ctl" style="margin-top:10px"><button class="btn primary" data-act="run" ${r.files.length && r.circuitId ? "" : "disabled"}>Analyser la course</button>${S.results ? `<button class="btn" data-act="go-results">Voir les résultats →</button>` : ""}<span class="note">${esc(r.msg)}</span></div></div>`;
  }
  async function addRaceFiles(files) {
    const r = S.race; for (const f of files) {
      const item = { id: "r" + (r.files.length + 1) + "_" + Date.now(), fileName: f.name, rider: cleanName(f.name), cat: (r.files[r.files.length - 1] && r.files[r.files.length - 1].cat) || (r.cats[0] || {}).id || "", points: [] };
      try { const g = E.parseGPX(await readText(f)); item.points = g.points; item.parseWarn = g.points.length < 10 ? "Aucun point horodaté exploitable." : g.warnings.join(" · ");
        if (g.points.length >= 10) { const pr = E.makeProjection(g.points[0].lat, g.points[0].lon), tr = E.prepareTrack(g.points, pr); item.q = tr.quality; if (!r.files.length) { r.tz = tzAt(tr.t0); r.date = new Date((tr.t0 + r.tz * 60) * 1000).toISOString().slice(0, 10); } } }
      catch (e) { item.parseWarn = "Lecture impossible : " + e.message; } r.files.push(item); }
    S.results = null; S.resultsEl = null; render();
  }
  function runRace() {
    const r = S.race, c = S.lib.find((x) => x.id + "@" + x.version === r.circuitId); if (!c) { r.msg = "Choisissez un circuit."; return render(); }
    try {
      const t0 = performance.now(), names = new Set();
      const D = E.computeRace({ circuit: c, race: { name: r.name || "Course", date: r.date, tz_offset_min: r.tz, categories: r.cats.map((c) => { const g = parseHMS(c.gun); return { id: c.id, label: c.label, duration_min: +c.duration_min || null, gun_local_s: g === null ? null : g }; }) }, riders: r.files.map((f, i) => { let n = f.rider || "Coureur " + (i + 1); while (names.has(n)) n += "'"; names.add(n); return { id: "r" + (i + 1), name: n, category: f.cat, file: f.fileName, points: f.points }; }) });
      D.riders.forEach((rd, i) => { Object.assign(r.files[i], { status: rd.status, warnings: rd.warnings, info: rd.info, laps: rd.race_laps != null ? rd.race_laps : rd.laps_detected, lapsComplete: rd.laps_detected }); });
      S.results = D; S.resultsEl = null; r.msg = "Calcul terminé en " + Math.round(performance.now() - t0) + " ms.";
    } catch (e) { r.msg = "Erreur : " + e.message; }
    render();
  }
  function viewResults() {
    if (!S.results) return `<div class="card">Pas encore de résultats. Analysez une course à l'étape 2, ou <label class="btn file">ouvrez un results.json<input type="file" id="impResults" accept=".json" hidden></label>.</div>`;
    const D = S.results, wrap = document.createElement("div");
    wrap.innerHTML = `<div class="bar"><b>${esc(D.race.name)}</b><span class="note">circuit ${esc(D.circuit.name)} v${esc(D.circuit.version)} · moteur ${esc(D.engine_version)}</span><span style="flex:1"></span><button class="btn primary" data-act="dl-share" title="Un seul fichier HTML qui s'ouvre directement sur cette analyse, sans rien installer">Page partageable (.html)</button><button class="btn" data-act="dl-results">results.json</button><button class="btn" data-act="dl-laps">tours.csv</button><button class="btn" data-act="dl-secs">secteurs.csv</button></div><div id="rv"></div>`;
    if (!S.resultsEl) { S.resultsEl = document.createElement("div"); CXResultsView.mount(S.resultsEl, D, { bg: S.bg }); }
    wrap.querySelector("#rv").appendChild(S.resultsEl); return wrap;
  }

  /* ---------- rendu général ---------- */
  // en cas d'erreur d'affichage, on explique au lieu de laisser une page blanche (issue #6)
  const fatalHTML = (err) => `<div class="card"><h2>L'affichage a échoué</h2><p class="note">${esc(String((err && err.message) || err))}</p><p class="hint">Les données ne sont pas perdues. Envoyez ce message pour qu'on corrige.</p>${S.results ? '<button class="btn" data-act="dl-results">Télécharger results.json</button>' : ""}</div>`;
  window.addEventListener("error", (e) => { const v = document.getElementById("view"); if (v && !v.children.length && !v.textContent.trim()) v.innerHTML = fatalHTML(e.error || e.message); });
  let pressing = false, pending = false;
  document.addEventListener("pointerdown", () => (pressing = true), true);
  document.addEventListener("pointerup", () => { pressing = false; if (pending) setTimeout(() => pending && render(), 0); }, true);
  document.addEventListener("change", (e) => { if (e.target && e.target.tagName === "SELECT") pressing = false; }, true);   // la liste déroulante native avale le pointerup : sans ça le rendu restait en attente
  const softRender = () => { if (pressing) pending = true; else render(); };   // évite de remplacer le bouton cliqué avant la fin du clic
  function render() {
    pending = false; hlId = null; const y = scrollY, tabs = [["circuit", "1 · Circuit"], ["race", "2 · Course"], ["results", "3 · Résultats"]];
    $("#tabs").innerHTML = tabs.map(([k, l]) => `<button class="tab ${S.tab === k ? "on" : ""}" data-act="tab" data-tab="${k}">${l}</button>`).join("");
    const v = $("#view"); let out;
    try { out = S.tab === "circuit" ? viewCircuit() : S.tab === "race" ? viewRace() : viewResults(); } catch (err) { console.error(err); out = fatalHTML(err); }
    if (typeof out === "string") v.innerHTML = out; else v.replaceChildren(out);
    const g = (id) => document.getElementById(id), on = (id, ev, fn) => { const el = g(id); if (el) el[ev] = fn; };
    if (S.tab === "circuit") {
      on("refFile", "onchange", (e) => e.target.files[0] && loadRefFile(e.target.files[0]));
      on("impCircuit", "onchange", async (e) => { try { const c = JSON.parse(await readText(e.target.files[0])); if (c.kind !== "cx-circuit") throw new Error("Ce fichier n'est pas un circuit.json."); addToLib(c); S.draft = newDraft(); S.draft.msg = ""; S.race.circuitId = c.id + "@" + c.version; openSaved(S.race.circuitId); } catch (err) { S.draft.error = "Import impossible : " + err.message; render(); } });
      on("tzSel", "onchange", (e) => { S.draft.tz = +e.target.value; applyLine(); softRender(); });
      on("startTxt", "onchange", (e) => { S.draft.startText = e.target.value; applyStart(); softRender(); });
      on("lineTxt", "onchange", (e) => { S.draft.lineText = e.target.value; applyLine(); softRender(); });
      on("cName", "onchange", (e) => { S.draft.name = e.target.value; refreshSectors(); softRender(); }); on("cVer", "onchange", (e) => { S.draft.version = e.target.value || "1"; refreshSectors(); softRender(); });
      document.querySelectorAll('input[name="refLap"]').forEach((el) => (el.onchange = () => { S.draft.refLap = +el.value; rebuildBase(); softRender(); }));
      document.querySelectorAll("[data-f]").forEach((el) => (el.onchange = () => { setSectorField(+el.dataset.i, el.dataset.f, el.value); softRender(); }));
      const svg = g("cmap"); if (svg) { svg.onclick = mapClick; U.attachZoom(svg, S.draft.view || (S.draft.view = {})); }
    } else if (S.tab === "race") {
      on("rcCirc", "onchange", (e) => (S.race.circuitId = e.target.value)); on("rcName", "onchange", (e) => (S.race.name = e.target.value)); on("rcDate", "onchange", (e) => (S.race.date = e.target.value)); on("rcTz", "onchange", (e) => (S.race.tz = +e.target.value));
      on("raceFiles", "onchange", (e) => addRaceFiles([...e.target.files]));
      document.querySelectorAll("[data-cf]").forEach((el) => (el.onchange = () => { S.race.cats[+el.dataset.ci][el.dataset.cf] = el.value; S.results = null; S.resultsEl = null; softRender(); }));
      document.querySelectorAll("[data-ff]").forEach((el) => (el.onchange = () => { S.race.files[+el.dataset.fi][el.dataset.ff] = el.value; }));
      const dz = g("drop"); if (dz) { dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("over"); }; dz.ondragleave = () => dz.classList.remove("over"); dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove("over"); addRaceFiles([...e.dataTransfer.files].filter((f) => /\.gpx$/i.test(f.name))); }; }
    } else on("impResults", "onchange", async (e) => { try { const D = JSON.parse(await readText(e.target.files[0])); if (D.kind !== "cx-results") throw new Error("Ce fichier n'est pas un results.json."); S.results = D; S.resultsEl = null; } catch (err) { alert("Import impossible : " + err.message); } render(); });
    scrollTo(0, y);
  }
  let hlId = null;
  document.addEventListener("mouseover", (e) => {   // survol d'une ligne du tableau des secteurs : le secteur entier passe en vert sur la carte
    const r = e.target.closest && e.target.closest("tr[data-sr]"), id = r ? r.dataset.sr : null; if (id === hlId) return; hlId = id;
    document.querySelectorAll("#cmap polyline[data-sid]").forEach((p) => { const on = id !== null && p.dataset.sid === id; p.setAttribute("stroke", on ? "#2f9e44" : p.dataset.col); p.dataset.sw = on ? 11 : 6; p.setAttribute("stroke-width", (on ? 11 : 6) * (+p.ownerSVGElement.dataset.k || 1)); p.setAttribute("opacity", id !== null && !on ? 0.4 : 1); });
  });
  document.addEventListener("change", (e) => { const t = e.target; if (t.dataset && t.dataset.act === "base") { U.base = t.value; S.resultsEl = null; render(); } });
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-act]"); if (!t || t.tagName === "SELECT" || t.closest("#view .mapwrap svg[data-chart]") && false) return; const a = t.dataset.act, d = S.draft;
    if (t.closest("[data-r='view']")) return;                                   // les clics internes aux résultats sont gérés par la vue
    switch (a) {
      case "detect-start": { const d = S.draft; if (d.start) d.start.source = "détecté"; autoStartRaw(); refreshSectors(); render(); break; }
      case "add-cat": { const n = S.race.cats.length + 1; S.race.cats.push({ id: "c" + Date.now(), label: "Catégorie " + n, duration_min: 45, gun: "" }); S.results = null; S.resultsEl = null; render(); break; }
      case "rm-cat": { const i = +t.dataset.i, id = S.race.cats[i].id; S.race.cats.splice(i, 1); S.race.files.forEach((f) => { if (f.cat === id) f.cat = (S.race.cats[0] || {}).id || ""; }); S.results = null; S.resultsEl = null; render(); break; }
      case "tab": S.tab = t.dataset.tab; render(); break;
      case "bg": S.bg = t.checked; S.resultsEl = null; render(); break;
      case "pick-start": d.clickMode = "start"; render(); break; case "clear-start": d.start = null; d.startText = ""; d.startNote = ""; refreshSectors(); render(); break;
      case "pick-line": d.clickMode = "line"; render(); break; case "pick-sector": d.clickMode = "sector"; render(); break; case "cancel-click": d.clickMode = null; render(); break;
      case "open-saved": openSaved($("#libSel").value); break;
      case "add-sector": { const c = d.circuit; if (!c) break; let big = c.sectors[0]; c.sectors.forEach((s) => { if (s.length_m > big.length_m) big = s; }); d.sectors.push({ s: Math.round((big.start_m + big.end_m) / 2), category: "technique", sub: "", label: "" }); refreshSectors(); render(); break; }
      case "del-sector": d.sectors.splice(+t.dataset.i, 1); refreshSectors(); render(); break;
      case "reset-sectors": d.sectors = [{ s: 0, category: "roulant", sub: "", label: "" }]; refreshSectors(); render(); break;
      case "suggest": if (d.base && d.track && (d.sectors.length < 2 || confirm("Remplacer les secteurs actuels par la suggestion ?"))) { d.sectors = E.suggestSectors(d.base, [d.track]).map((s, i) => ({ ...s, s: i === 0 ? 0 : s.s, label: "" })); refreshSectors(); render(); } break;
      case "save-circuit": if (d.circuit) { if (!commitCircuit(d)) { render(); break; } d.msg = "✓ « " + d.circuit.name + " » v" + d.circuit.version + " enregistré dans ce navigateur à " + new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) + " : il est disponible à l'étape Course."; render(); } break;
      case "dl-circuit": if (d.circuit) download(d.circuit.id + ".circuit.json", JSON.stringify(E.stripMeta(d.circuit))); break;
      case "go-race": if (d.circuit && !commitCircuit(d)) { render(); break; } S.tab = "race"; render(); break;
      case "rm-file": S.race.files.splice(+t.dataset.i, 1); S.results = null; S.resultsEl = null; render(); break;
      case "run": runRace(); break; case "go-results": S.tab = "results"; render(); break;
      case "dl-share": {
        const D = S.results, js = JSON.stringify(D).replace(/</g, "\\u003c").replace(/[\u2028\u2029]/g, " ");
        const base = PRISTINE.replace(/^(<!doctype html>\s*<html[^>]*><head>)<script id="cxa-preload">[^<]*<\/script>/, (m, h) => h).replace(/<title>[\s\S]*?<\/title>/, () => "<title>" + esc(D.race.name || "Course") + " · Cyclocross Analyzer</title>");
        download(E.slug(D.race.name || "course") + ".html", base.replace("<head>", () => '<head><script id="cxa-preload">window.__PRELOAD__=' + js + ";<\/script>"), "text/html"); break; }
      case "dl-results": download((S.results.race.name || "course") + ".results.json", JSON.stringify(S.results)); break;
      case "dl-laps": download("tours.csv", E.lapsCSV(S.results), "text/csv"); break; case "dl-secs": download("secteurs.csv", E.sectorsCSV(S.results), "text/csv"); break;
    }
  });
  document.addEventListener("mouseover", (e) => { const t = e.target.closest("#cmap [data-tip]"); if (t) U.showTip(t.dataset.tip, e); });
  document.addEventListener("mouseout", (e) => { if (e.target.closest("#cmap [data-tip]")) U.hideTip(); });

  /* ---------- démarrage ---------- */
  (async function boot() {
    store.load().forEach((c) => addToLib(c));
    let sample = window.__SAMPLE__; if (!sample) { try { sample = await (await fetch("samples/cx_stains.circuit.json")).json(); } catch (e) { sample = null; } }
    if (sample) addToLib(sample, true);
    S.race.circuitId = S.lib.length ? S.lib[S.lib.length - 1].id + "@" + S.lib[S.lib.length - 1].version : "";
    if (window.__PRELOAD__ && window.__PRELOAD__.kind === "cx-results") { S.results = window.__PRELOAD__; S.tab = "results"; }   // page partagée : ouverture directe sur l'analyse
    window.__CXA__ = { S, E, render };   // pour les tests automatisés
    render();
  })();
})();
