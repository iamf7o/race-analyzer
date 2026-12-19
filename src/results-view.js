/*! Cyclocross Analyzer — vue des résultats (synthèse, secteurs, deep dive). Consomme un results.json (schema 1). */
(function (root) {
  "use strict";
  const U = root.CXUI;
  function mount(rootEl, D, opts) {
    opts = opts || {};
    const tz = D.race.tz_offset_min || 0;
    const RIDERS = D.riders.filter((r) => D.laps.some((l) => l.rider === r.id));          // rejetés = sans tour : exclus des analyses
    const COL = Object.fromEntries(D.riders.map((r, i) => [r.id, U.PALETTE[i % U.PALETTE.length]]));
    const R = Object.fromEntries(D.riders.map((r) => [r.id, r]));
    const S = Object.fromEntries(D.sectors.map((s) => [s.id, s])), ORDER = D.order, L_M = D.circuit.length_m;
    const groups = {}; RIDERS.forEach((r) => (groups[r.group] = (groups[r.group] || 0) + 1));
    const mainGroup = Object.keys(groups).sort((a, b) => groups[b] - groups[a])[0], multiGroup = Object.keys(groups).length > 1;
    const secName = (s) => "S" + s.id + " · " + (s.label ? s.label + " · " : "") + (s.sub ? (s.sub === "sable" ? "sable" : s.category + " – " + s.sub) : s.category) + " · " + s.length_m + " m";
    const LAPS = {}; D.laps.forEach((l) => (LAPS[l.rider] = LAPS[l.rider] || []).push(l)); Object.values(LAPS).forEach((a) => a.sort((x, y) => x.lap - y.lap));
    const SL = {}; (D.start_laps || []).forEach((x) => (SL[x.rider] = x)); const OFF = (r) => (SL[r] ? 1 : 0), TL = (r, n) => n + OFF(r);   // numérotation affichée : le tour de départ est T1, les tours complets suivent
    // qualité des secteurs : exclus par défaut (trou de signal, saut), forçable ligne par ligne ; un secteur exclu sort des moyennes, meilleurs temps et comparaisons (pas des temps de tour ni du classement)
    D.exclusions = D.exclusions || {};
    const exKey = (r) => r.rider + "|" + r.lap + "|" + r.sector, isExcl = (r) => { const o = D.exclusions[exKey(r)]; return o === undefined || o === null ? !!r.excluded_default : !!o; };
    let RES = {}; const buildRES = () => { RES = {}; D.results.forEach((r) => { if (isExcl(r)) return; ((RES[r.rider] = RES[r.rider] || {})[r.lap] = RES[r.rider][r.lap] || {})[r.sector] = r; }); }; buildRES();
    const flagged = () => D.results.filter((r) => (r.reliability && r.reliability !== "ok") || D.exclusions[exKey(r)] !== undefined);
    const qualityNote = () => { const n = D.results.filter(isExcl).length, m = D.results.filter((r) => !isExcl(r) && r.reliability === "douteux").length; return n || m || (D.quality && D.quality.circuit_alerts.length) ? `<button class="chip on" style="--c:#e8590c" data-act="tab" data-tab="sectors" title="Voir la qualité des données">⚠ ${n} secteur(s) exclu(s)${m ? " · " + m + " douteux" : ""}</button>` : ""; };
    function qualityCard() {
      const lvl = { inutilisable: 0, douteux: 1, ok: 2 }, rows = flagged().sort((a, b) => (isExcl(b) - isExcl(a)) || (lvl[a.reliability] - lvl[b.reliability])); if (!rows.length && !(D.quality && D.quality.circuit_alerts.length)) return "";
      const nEx = D.results.filter(isExcl).length, al = (D.quality && D.quality.circuit_alerts) || [];
      const alerts = al.map((a) => `<p class="note" style="color:#e8590c">⚠ <b>Circuit à revoir ?</b> S${a.sector}${a.rider ? " chez " + esc((R[a.rider] || {}).name || a.rider) : ""} : écart ≈ ${a.lateral_median_m} m au circuit dans ${Math.round(a.share * 100)} % des passages${a.rider ? "" : ", chez plusieurs coureurs"} : plutôt un tracé de référence imprécis qu'un mauvais signal (rien n'est exclu automatiquement pour cela).</p>`).join("");
      const tr = rows.map((r) => { const ex = isExcl(r), forced = D.exclusions[exKey(r)] !== undefined; return `<tr><td><input type="checkbox" data-act="incl" data-key="${esc(exKey(r))}" ${ex ? "" : "checked"} aria-label="Inclure"></td><td>${esc((R[r.rider] || {}).name || r.rider)}</td><td>T${TL(r.rider, r.lap)}</td><td>S${r.sector}</td><td><span class="badge" style="${r.reliability === "inutilisable" ? "color:#c92a2a;border-color:#c92a2a" : r.reliability === "douteux" ? "color:#e8590c;border-color:#e8590c" : ""}">${esc(r.reliability)}</span>${forced ? ' <span class="badge">forcé</span>' : ""}</td><td>${esc((r.reasons || []).join(" ; "))}</td></tr>`; }).join("");
      return `<div class="card" style="margin-bottom:12px"><h2>Qualité des données GPS <span class="note">· ${nEx} secteur(s) exclu(s) des moyennes, meilleurs temps et comparaisons</span></h2>
        <div class="hint">Les temps de tour et le classement ne changent pas (ils reposent sur le passage de la ligne). Les secteurs avec un trou de signal ou un saut de position sont exclus par défaut ; les « douteux » restent comptés. Cochez pour inclure, décochez pour exclure.</div>${alerts}
        ${rows.length ? `<div class="ctl"><button data-act="excl-doubt">Exclure tous les douteux</button><button data-act="excl-reset">Tout remettre par défaut</button></div><details ${rows.length <= 10 || rows.some(isExcl) ? "open" : ""}><summary>${rows.length} ligne(s) à examiner</summary><div class="scroll"><table class="edit"><thead><tr><th>Inclure</th><th>Coureur</th><th>Tour</th><th>Secteur</th><th>Niveau</th><th>Motif</th></tr></thead><tbody>${tr}</tbody></table></div></details>` : ""}</div>`;
    }
    // départ avant la ligne, assez loin (≥ 100 m) pour que le 1er tour ligne→ligne soit lancé : on ne l'exclut pas des stats par défaut
    function flyingFirstLap() { const cs = (D.categories || []).filter((c) => c.start_m !== null && c.start_m !== undefined), Lm = D.circuit && D.circuit.length_m || (D.sectors || []).reduce((m, x) => Math.max(m, x.end_m), 0); return cs.length > 0 && Lm > 0 && cs.every((c) => c.start_m > 50 && Lm - c.start_m >= 100); }
    const st = { tab: "summary", vis: new Set(RIDERS.filter((r) => r.group === mainGroup).map((r) => r.id)), skip1: !(D.start_laps && D.start_laps.length) && !flyingFirstLap(), metric: "mean", bg: opts.bg !== false,
      dd: { rider: null, lap: "avg", sector: null, cmp: null, cmpLap: "avg", mode: "delta" } };
    const GRID = Array.from({ length: Math.floor(L_M / 10) + 1 }, (_, i) => i * 10), NB = GRID.length - 1;
    const { mean, median, std, fmt, fs1, esc } = U;
    const catOf = U.catOf, CAT = U.CAT;
    const vis = () => RIDERS.map((r) => r.id).filter((id) => st.vis.has(id));
    const validLaps = (r) => { const v = LAPS[r].filter((l) => !(st.skip1 && l.lap === 1 && LAPS[r].length > 2) && !l.estimated_end); return (v.length ? v : LAPS[r]).map((l) => l.lap); };   // le dernier tour estimé (fichier arrêté avant la ligne) ne compte pas dans les stats
    const lapDur = (r, n) => LAPS[r].find((l) => l.lap === n).duration_s;
    const secVals = (r, sid) => validLaps(r).map((n) => RES[r][n] && RES[r][n][sid] && RES[r][n][sid].duration_s).filter((x) => x != null);
    const metricFn = { mean, median, best: (a) => Math.min(...a), std };
    const powRows = (r, sid) => validLaps(r).map((n) => RES[r][n] && RES[r][n][sid]).filter((x) => x && x.power_avg_w != null);
    const secStat = (r, sid, m) => { const v = secVals(r, sid); return v.length ? metricFn[m](v) : NaN; };
    const bestId = (vals) => { let b = null; for (const k in vals) if (isFinite(vals[k]) && (b === null || vals[k] < vals[b])) b = k; return b; };
    function curve(r, spec) {
      const laps = validLaps(r); if (!laps.length) return null;
      if (spec === "avg") { const arr = laps.map((n) => D.gaps[r][n]); return { t: GRID.map((_, i) => mean(arr.map((a) => a[i]).filter((x) => x != null))), label: "moyenne" }; }
      if (spec === "best") { const n = laps.reduce((b, k) => (lapDur(r, k) < lapDur(r, b) ? k : b), laps[0]); return { t: D.gaps[r][n], label: "meilleur tour (T" + TL(r, n) + ")" }; }
      const n = +spec; return D.gaps[r][n] ? { t: D.gaps[r][n], label: "tour " + TL(r, n) } : null;
    }
    const heatBg = (v, best, worst = 0.12) => { if (!isFinite(v) || !isFinite(best)) return ""; const q = (v - best) / best; if (q <= 1e-9) return "background:var(--good)"; return "background:rgba(224,49,49," + Math.min(.55, .08 + (q / worst) * .47).toFixed(2) + ")"; };

    /* ---------- carte ---------- */
    const XY = D.ref.xy, RS = D.ref.s, RSEC = D.ref.sec, LL = D.ref.ll;
    const MINX = Math.min(...XY.map((p) => p[0])), MAXX = Math.max(...XY.map((p) => p[0])), MINY = Math.min(...XY.map((p) => p[1])), MAXY = Math.max(...XY.map((p) => p[1]));
    const binSpeed = (t) => { const v = []; for (let i = 0; i < NB; i++) { const dt = t[i + 1] - t[i]; v.push(dt > 0 ? 10 / dt * 3.6 : NaN); } return v; };
    function drawMap(dd, cur, cmp) {
      const W = 560, H = 560, pad = 28, k = Math.min((W - 2 * pad) / (MAXX - MINX), (H - 2 * pad) / (MAXY - MINY));
      const X = (x) => pad + (x - MINX) * k, Y = (y) => pad + (MAXY - y) * k;
      let colors = null, legend = "";
      if (dd.mode === "speed" && cur) { colors = U.smooth(binSpeed(cur.t), 1); legend = `<span><i style="background:linear-gradient(90deg,#d73027,#fee08b,#1a9850)"></i>vitesse 8 → 28 km/h</span>`; }
      if (dd.mode === "delta" && cur && cmp) { const dc = binSpeed(cur.t).map((_, i) => cur.t[i + 1] - cur.t[i] - (cmp.t[i + 1] - cmp.t[i])), d = U.smooth(dc, 2), mx = Math.max(.15, [...d].filter(isFinite).map(Math.abs).sort((a, b) => a - b)[Math.floor(d.length * .95)] || .3); colors = d.map((x) => x / mx); legend = `<span><i style="background:linear-gradient(90deg,#2f9e44,#ddd,#e03131)"></i>gagne ← → perd (vs comparaison)</span>`; }
      let g = "";
      if (st.bg && LL.length > 2) { // transformation affine locale : (lat, lon) -> (x, y) déduite de la polyligne de référence
        let i1 = 0, i2 = 0; LL.forEach((p, i) => { if (Math.abs(p[1] - LL[0][1]) > Math.abs(LL[i1][1] - LL[0][1])) i1 = i; if (Math.abs(p[0] - LL[0][0]) > Math.abs(LL[i2][0] - LL[0][0])) i2 = i; });
        const kx = (XY[i1][0] - XY[0][0]) / (LL[i1][1] - LL[0][1]), ky = (XY[i2][1] - XY[0][1]) / (LL[i2][0] - LL[0][0]);
        const toSVG = (lat, lon) => [X(XY[0][0] + (lon - LL[0][1]) * kx), Y(XY[0][1] + (lat - LL[0][0]) * ky)];
        const lats = LL.map((p) => p[0]), lons = LL.map((p) => p[1]);
        const ex = (Math.max(...lons) - Math.min(...lons)) * U.PAN_MARGIN * 1.2, ey = (Math.max(...lats) - Math.min(...lats)) * U.PAN_MARGIN * 1.2; g += `<clipPath id="mclip"><rect x="${-U.PAN_MARGIN * W}" y="${-U.PAN_MARGIN * W}" width="${W * (1 + 2 * U.PAN_MARGIN)}" height="${H + 2 * U.PAN_MARGIN * W}"/></clipPath><g clip-path="url(#mclip)">${U.tilesSVG(toSVG, { minLat: Math.min(...lats) - 0.0005 - ey, maxLat: Math.max(...lats) + 0.0005 + ey, minLon: Math.min(...lons) - 0.0008 - ex, maxLon: Math.max(...lons) + 0.0008 + ex })}</g>`;
      }
      for (let i = 0; i < XY.length - 1; i++) {
        const sid = RSEC[i], s = S[sid], bin = Math.min(NB - 1, Math.floor(RS[i] / 10)); let col = CAT[catOf(s)];
        if (colors) { const c = colors[bin]; if (dd.mode === "speed") col = isFinite(c) ? U.lerpColor([[215, 48, 39], [254, 224, 139], [26, 152, 80]], (c - 8) / 20) : "#999"; else col = isFinite(c) ? (c > 0 ? U.lerpColor([[221, 221, 221], [224, 49, 49]], Math.min(1, c)) : U.lerpColor([[221, 221, 221], [47, 158, 68]], Math.min(1, -c))) : "#999"; }
        const dim = dd.sector && dd.sector !== sid ? .28 : 1;
        g += `<line data-act="sec" data-sector="${sid}" data-tip="${esc(secName(s))}" x1="${X(XY[i][0]).toFixed(1)}" y1="${Y(XY[i][1]).toFixed(1)}" x2="${X(XY[i + 1][0]).toFixed(1)}" y2="${Y(XY[i + 1][1]).toFixed(1)}" stroke="${col}" stroke-width="${dd.sector === sid ? 9 : 6}" data-sw="${dd.sector === sid ? 9 : 6}" stroke-linecap="butt" opacity="${dim}" style="cursor:pointer"/>`;
      }
      ORDER.forEach((sid) => { const s = S[sid], mid = Math.round((s.start_m + s.end_m) / 2 / 5), p = XY[Math.min(mid, XY.length - 1)]; g += `<g data-act="sec" data-sector="${sid}" style="cursor:pointer"><circle cx="${X(p[0])}" cy="${Y(p[1])}" r="10" data-r="10" fill="var(--card)" stroke="${dd.sector === sid ? "var(--ink)" : "var(--muted)"}" stroke-width="${dd.sector === sid ? 2.5 : 1}" data-sw="${dd.sector === sid ? 2.5 : 1}"/><text data-zs="${X(p[0])},${Y(p[1])},0" transform="translate(${X(p[0])},${Y(p[1])})" x="0" y="4" text-anchor="middle" style="fill:var(--ink);font-weight:700;font-size:11px">${sid}</text></g>`; });
      const p0 = XY[0], p1 = XY[3], ang = Math.atan2(-(p1[1] - p0[1]), p1[0] - p0[0]);
      g += `<g data-zs="${X(p0[0])},${Y(p0[1])},${ang * 180 / Math.PI}" transform="translate(${X(p0[0])},${Y(p0[1])}) rotate(${ang * 180 / Math.PI})"><line x1="0" y1="-14" x2="0" y2="14" stroke="#c2255c" stroke-width="3"/><polygon points="14,0 4,-6 4,6" fill="#c2255c"/></g><text data-zs="${X(p0[0])},${Y(p0[1])},0" transform="translate(${X(p0[0])},${Y(p0[1])})" x="6" y="28" style="fill:#c2255c;font-weight:700">arrivée</text>`;
      if (st.bg) g += `<text x="${W - 6}" y="${H - 6}" text-anchor="end" style="font-size:10px">${U.baseAttr()}</text>`;
      return `<div class="mapwrap">${U.zoomCtl}<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Plan du circuit avec secteurs">${g}</svg></div><div class="legend">${colors ? legend : ["roulant", "technique", "sable"].map((c) => `<span><i style="background:${CAT[c]}"></i>${c}</span>`).join("")}<label class="chk"><input type="checkbox" data-act="bg" ${st.bg ? "checked" : ""}> fond de carte (internet)</label>${U.baseSelect()}<span class="note">clic sur un secteur pour le sélectionner</span></div>`;
    }

    /* ---------- rendu ---------- */
    rootEl.innerHTML = `<div class="bar" data-r="controls"></div><div class="tabs" data-r="tabs"></div><div data-r="view"></div>`;
    const Q = (k) => rootEl.querySelector(`[data-r="${k}"]`);
    function renderControls() {
      Q("controls").innerHTML = `<div class="chips" role="group" aria-label="Coureurs">${RIDERS.map((r) => `<button class="chip ${st.vis.has(r.id) ? "on" : ""}" data-act="rider" data-rider="${r.id}" style="--c:${COL[r.id]}"><span class="dot"></span>${esc(r.name)}${multiGroup ? ` <span class="badge">${esc(r.group)}</span>` : ""}</button>`).join("")}</div>
        <label class="chk"><input type="checkbox" id="skip1" ${st.skip1 ? "checked" : ""}> Exclure le tour 1 des statistiques (départ arrêté)</label>${qualityNote()}`;
      Q("controls").querySelector("#skip1").onchange = (e) => { st.skip1 = e.target.checked; render(); };
      Q("tabs").innerHTML = [["summary", "Synthèse"], ["sectors", "Secteurs"], ["deep", "Deep dive"]].map(([k, l]) => `<button class="tab ${st.tab === k ? "on" : ""}" data-act="tab" data-tab="${k}">${l}</button>`).join("");
    }
    function classCard() {
      const cl = D.classification || []; if (!cl.length) return "";
      const cats = [...new Set(cl.map((x) => x.category))], gunOf = (id) => (D.categories || []).find((c) => c.id === id) || {};
      const body = cats.map((c) => { const rows = cl.filter((x) => x.category === c), g = gunOf(c);
        return `<tr><td colspan="7" class="catrow"><b>${esc(rows[0].label)}</b> <span class="note">· ${g.duration_min ? g.duration_min + " min" : ""}${g.gun_local ? " · coup de feu " + esc(g.gun_local) + " (" + esc(g.gun_source) + ")" : ""}</span></td></tr>` + rows.map((x) => `<tr><td>${x.rank || "–"}</td><td style="text-align:left"><span class="dot" style="background:${COL[x.rider] || "#999"}"></span>${esc(x.name)}</td><td>${x.laps}</td><td>${x.finished ? fmt(x.time_s) : "–"}</td><td>${x.finished ? (x.laps_down ? "+" + x.laps_down + " tour" + (x.laps_down > 1 ? "s" : "") : x.gap_s ? "+" + fmt(x.gap_s) : "") : ""}</td><td>${x.start_lap_s ? fmt(x.start_lap_s) + ' <span class="note">(' + x.start_lap_m + " m)</span>" : ""}</td><td>${x.finished ? "" : '<span class="badge">abandon / fichier arrêté</span>'}</td></tr>`).join(""); }).join("");
      return `<div class="card"><h2>Classement</h2><div class="hint">Temps du coup de feu à la ligne d'arrivée, tours (le tour de départ compte) puis temps · fin de course = premier passage après la durée de la catégorie</div><div class="scroll"><table><thead><tr><th>Rang</th><th style="text-align:left">Coureur</th><th>Tours</th><th>Temps</th><th>Écart</th><th>Tour de départ</th><th></th></tr></thead><tbody>${body}</tbody></table></div></div><div style="height:12px"></div>`;
    }
    function renderSummary() {
      const V = vis(); if (!V.length) return `<div class="card">Sélectionnez au moins un coureur.</div>`;
      const hasSL = V.some((r) => SL[r]);
      const stats = V.map((r) => { const Ls = validLaps(r), d = Ls.map((n) => lapDur(r, n)), all = LAPS[r].map((l) => l.duration_s); return { r, n: d.length, best: Math.min(...d), mean: mean(d), med: median(d), sd: std(d), cv: std(d) / mean(d) * 100, drift: d.length >= 6 ? mean(d.slice(-3)) - mean(d.slice(0, 3)) : NaN, nAll: all.length, bestLap: Ls[d.indexOf(Math.min(...d))], finish: LAPS[r][LAPS[r].length - 1].abs_end }; });
      const bestBy = (k) => stats.reduce((b, s) => (isFinite(s[k]) && (b === null || s[k] < b[k]) ? s : b), null), reg = bestBy("cv") || bestBy("best"), bl = bestBy("best");
      const catTot = (r, cat) => ORDER.filter((sid) => S[sid].category === cat).reduce((a, sid) => a + secStat(r, sid, "mean"), 0);
      const bestCat = (cat) => V.map((r) => ({ r, v: catTot(r, cat) })).filter((x) => isFinite(x.v) && x.v > 0).sort((a, b) => a.v - b.v)[0];
      const bt = bestCat("technique"), br = bestCat("roulant");
      const kpi = (l, v, d, id) => `<div class="card kpi"><div class="l">${l}</div><div class="v" style="color:${COL[id]}">${v}</div><div class="d">${d}</div></div>`;
      let h = `<div class="grid g4">${kpi("Meilleur tour", fmt(bl.best), esc(R[bl.r].name) + " · tour " + TL(bl.r, bl.bestLap), bl.r)}
        ${isFinite(reg.cv) ? kpi("Plus régulier", reg.cv.toFixed(1) + " %", esc(R[reg.r].name) + " · coef. de variation (σ " + reg.sd.toFixed(1) + " s)", reg.r) : kpi("Plus régulier", "–", "pas assez de tours", bl.r)}
        ${bt ? kpi("Plus rapide en technique", fmt(bt.v), esc(R[bt.r].name) + " · somme des secteurs, moy./tour", bt.r) : ""}${br ? kpi("Plus rapide en roulant", fmt(br.v), esc(R[br.r].name) + " · somme des secteurs, moy./tour", br.r) : ""}</div>`;
      h = classCard() + h;
      h += `<div class="card" style="margin-top:12px"><h2>Statistiques par coureur</h2><div class="hint">${st.skip1 ? "Tours 2 et suivants" : "Tous les tours complets (hors tour de départ)"} · dérive = moyenne des 3 derniers tours − 3 premiers (6 tours ou plus)</div><div class="scroll"><table><thead><tr><th>Coureur</th><th>Tours</th><th>Meilleur</th><th>Moyenne</th><th>Médiane</th><th>σ</th><th>CV</th><th>Dérive</th><th>Arrivée (loc.)</th></tr></thead><tbody>
        ${stats.map((s) => `<tr><td><span class="dot" style="background:${COL[s.r]}"></span>${esc(R[s.r].name)}${multiGroup ? `<span class="badge">${esc(R[s.r].group)}</span>` : ""}</td><td>${s.nAll + OFF(s.r)}${s.n !== s.nAll + OFF(s.r) ? ` <span class="note">(${s.n} stat.)</span>` : ""}</td><td style="${heatBg(s.best, bl.best, .05)}">${fmt(s.best)}</td><td>${fmt(s.mean)}</td><td>${fmt(s.med)}</td><td>${isFinite(s.sd) ? s.sd.toFixed(1) + " s" : "–"}</td><td style="${isFinite(s.cv) ? heatBg(s.cv, reg.cv, 1.2) : ""}">${isFinite(s.cv) ? s.cv.toFixed(1) + " %" : "–"}</td><td>${isFinite(s.drift) ? fs1(s.drift) : "–"}</td><td>${U.hms(s.finish, tz)}</td></tr>`).join("")}</tbody></table></div></div>`;
      const maxLap = Math.max(...V.map((r) => LAPS[r].length)), allD = V.flatMap((r) => LAPS[r].map((l) => l.duration_s).concat(SL[r] ? [SL[r].duration_s] : [])), ymin = Math.floor(Math.min(...allD) / 5) * 5 - 5, ymax = Math.ceil(Math.max(...allD) / 5) * 5 + 5, laps1 = Array.from({ length: maxLap + (hasSL ? 1 : 0) }, (_, i) => i + 1);
      const lapChart = U.lineChart({ series: V.filter((r) => SL[r] && LAPS[r][0]).map((r) => ({ color: COL[r], dash: "2 3", markers: true, hollow: (x) => x === 1, pts: [[1, SL[r].duration_s], [LAPS[r][0].lap + 1, LAPS[r][0].duration_s]] })).concat(V.map((r) => ({ id: r, color: COL[r], dash: R[r].group !== mainGroup ? "5 4" : null, markers: true, pts: LAPS[r].map((l) => [TL(r, l.lap), l.duration_s]), hollow: (x) => (st.skip1 && x === 1 && !SL[r]) || !!(LAPS[r][x - OFF(r) - 1] && LAPS[r][x - OFF(r) - 1].estimated_end), click: (x) => ({ rider: r, lap: String(x - OFF(r)) }) }))), xmin: .6, xmax: maxLap + (hasSL ? 1 : 0) + .4, ymin, ymax, xticks: laps1, yfmt: (v) => fmt(v, 0), xfmt: (v) => "T" + v, xs: laps1, tip: (x) => `<b>Tour ${x}</b>` + V.map((r) => { const n = x - OFF(r), d = n === 0 ? SL[r].duration_s : LAPS[r][n - 1] && LAPS[r][n - 1].duration_s; return d == null ? "" : `<br><span style="color:${COL[r]}">●</span> ${esc(R[r].name)} ${fmt(d)}${n === 0 ? " (départ)" : ""}`; }).join(""), ylabel: "durée du tour", aria: "Durée des tours par coureur" });
      const g0 = R[V[0]].group, A = V.filter((r) => R[r].group === g0); let raceChart = `<div class="note">Sélectionnez au moins deux coureurs de la même course.</div>`;
      if (A.length > 1) {
        // 0 = coup de feu (tout le monde à 0). T0 = premier passage de ligne, uniquement si le départ est avant la ligne (ex. Stains) ; sinon on lit l'écart à la fin du tour 1 (ex. Mitry), comme dans « Durée de chaque tour ».
        const gunA = (r) => { const c = (D.categories || []).find((c) => c.id === R[r].category); return c ? c.gun_utc : null; }, gunMode = A.every((r) => gunA(r)), hasT0 = gunMode, off = hasT0 && !A.every((r) => SL[r]) ? 1 : 0;
        const TT = {}; A.forEach((r) => { const a = []; if (gunMode) a.push(gunA(r)); if (!gunMode || hasT0) a.push(LAPS[r][0].abs_start); LAPS[r].forEach((l) => a.push(l.abs_end)); TT[r] = a; });
        const nL = Math.max(...A.map((r) => TT[r].length)) - 1, pts = {}; A.forEach((r) => (pts[r] = []));
        for (let i = 0; i <= nL; i++) { const t = A.map((r) => TT[r][i]), m = Math.min(...t.filter((x) => x !== undefined)); A.forEach((r, j) => { if (t[j] !== undefined) pts[r].push([i, t[j] - m]); }); }
        const ym = Math.max(5, ...Object.values(pts).flat().map((p) => p[1])) * 1.1, xs = Array.from({ length: nL + 1 }, (_, i) => i);
        raceChart = U.lineChart({ series: A.map((r) => ({ color: COL[r], markers: true, pts: pts[r] })), xmin: -.2, xmax: nL + .2, ymin: 0, ymax: ym, xticks: xs, xfmt: (v) => (v === 0 ? "dép." : off && v === 1 ? "1re ligne" : "T" + (v - off)), yfmt: (v) => v + " s", xs, tip: (x) => `<b>${x === 0 ? (gunMode ? "Coup de feu" : "Passage de ligne au départ") : hasT0 && x === 1 && off ? "Premier passage de ligne (fin de la section de départ)" : "Fin du tour " + (x - off)}</b>` + A.filter((r) => pts[r][x]).map((r) => `<br><span style="color:${COL[r]}">●</span> ${esc(R[r].name)} +${pts[r][x][1].toFixed(1)} s`).join(""), ylabel: "retard sur le premier", h: 250 });
      }
      h += `<div class="grid g2" style="margin-top:12px"><div class="card"><h2>Durée de chaque tour</h2><div class="hint">Cliquez un point pour ouvrir ce tour en deep dive${st.skip1 ? " · tour 1 creux = exclu des stats" : ""} · point creux final = passage estimé (fichier arrêté avant la ligne)</div>${lapChart}</div>
        <div class="card"><h2>Évolution de la course</h2><div class="hint">Retard à chaque passage de ligne sur le plus rapide (coureurs du groupe « ${esc(g0)} »)</div>${raceChart}</div></div>`;
      const bad = D.riders.filter((r) => r.status !== "analysé");
      if (bad.length) h += `<div class="card" style="margin-top:12px"><h2>Qualité des fichiers</h2>${bad.map((r) => `<p><b>${esc(r.name)}</b> <span class="flag">${esc(r.status)}</span> — ${r.warnings.map(esc).join(" · ")}</p>`).join("")}</div>`;
      return h;
    }
    function renderSectors() {
      const V = vis(); if (!V.length) return `<div class="card">Sélectionnez au moins un coureur.</div>`;
      const qc = qualityCard();
      const mk = [["mean", "Moyenne"], ["median", "Médiane"], ["best", "Meilleur"], ["std", "Régularité (σ)"]], m = st.metric, val = {};
      V.forEach((r) => { val[r] = {}; ORDER.forEach((sid) => (val[r][sid] = secStat(r, sid, m))); });
      const bestSec = {}; ORDER.forEach((sid) => (bestSec[sid] = Math.min(...V.map((r) => val[r][sid]).filter(isFinite))));
      const rows = ORDER.map((sid) => { const s = S[sid], best = bestSec[sid], who = bestId(Object.fromEntries(V.map((r) => [r, val[r][sid]])));
        return `<tr><td><span class="dot" style="background:${CAT[catOf(s)]}"></span>${esc(secName(s))}</td>${V.map((r) => { const v = val[r][sid]; return `<td class="cell" data-act="go" data-go='${esc(JSON.stringify({ rider: r, sector: sid, lap: "avg" }))}' style="${m === "std" ? "" : heatBg(v, best, .12)}">${m === "std" ? (isFinite(v) ? v.toFixed(2) + " s" : "–") : fmt(v)}${m !== "std" && isFinite(v) ? (v - best > 0.005 ? `<span class="sub2">${fs1(v - best)}</span>` : `<span class="sub2">meilleur</span>`) : ""}</td>`; }).join("")}<td>${m === "std" || !who ? "" : esc(R[who].name)}</td></tr>`; }).join("");
      const subsOf = (cat) => [...new Set(ORDER.filter((sid) => S[sid].category === cat && S[sid].sub).map((sid) => S[sid].sub))];
      const cats = []; [["roulant", "Total roulant"], ["technique", "Total technique"]].forEach(([c, l]) => { if (!ORDER.some((sid) => S[sid].category === c)) return; cats.push([c, l, null]); subsOf(c).forEach((sb) => cats.push([c, "dont " + sb, sb])); });
      const tot = (r, c, sb) => ORDER.filter((sid) => S[sid].category === c && (sb == null || S[sid].sub === sb)).reduce((a, sid) => a + val[r][sid], 0);
      const catRows = m === "std" ? "" : cats.map(([c, l, sb]) => { const T = (r) => tot(r, c, sb), bt = Math.min(...V.map(T)); return `<tr style="${sb ? "font-style:italic;opacity:.85" : "font-weight:600"}"><td>${sb ? "&nbsp;&nbsp;&nbsp;" : ""}<span class="dot" style="background:${CAT[sb === "sable" ? "sable" : c]}"></span>${esc(l)}</td>${V.map((r) => `<td style="${heatBg(T(r), bt, .06)}">${fmt(T(r))}${T(r) - bt > .005 ? `<span class="sub2">${fs1(T(r) - bt)}</span>` : '<span class="sub2">meilleur</span>'}</td>`).join("")}<td>${esc(R[bestId(Object.fromEntries(V.map((r) => [r, T(r)])))].name)}</td></tr>`; }).join("");
      const totalRow = m === "std" ? "" : `<tr style="font-weight:700"><td>Tour complet (somme)</td>${V.map((r) => `<td>${fmt(ORDER.reduce((a, sid) => a + val[r][sid], 0))}</td>`).join("")}<td></td></tr>`;
      const groupsB = ORDER.map((sid) => { const s = S[sid], b = Math.min(...V.map((r) => secStat(r, sid, "mean")).filter(isFinite)); return { label: "S" + sid, sub: s.label ? (s.label.length > 16 ? s.label.slice(0, 15) + "…" : s.label) : s.length_m + " m", go: (bar) => ({ sector: sid, rider: bar.rider, lap: "avg" }), bars: V.map((r) => { const v = secStat(r, sid, "mean") - b; return { v, color: COL[r], rider: r, tip: `<b>${secName(s)}</b><br>${R[r].name} : ${fmt(secStat(r, sid, "mean"))} (${v < 0.005 ? "meilleur" : fs1(v)})` }; }) }; });
      const powCard = !D.has_power ? "" : `<div class="card" style="margin-top:12px"><h2>Puissance par secteur <span class="note">· W moyens (pic = max sur 5 s) · ${st.skip1 ? "tours 2+" : "tous tours"}</span></h2><div class="scroll"><table><thead><tr><th>Secteur</th>${V.map((r) => `<th style="color:${COL[r]}">${esc(R[r].name)}</th>`).join("")}</tr></thead><tbody>${ORDER.map((sid) => `<tr><td><span class="dot" style="background:${CAT[catOf(S[sid])]}"></span>${esc(secName(S[sid]))}</td>${V.map((r) => { const q = powRows(r, sid); return q.length ? `<td>${Math.round(mean(q.map((x) => x.power_avg_w)))} <span class="note">(${Math.max(...q.map((x) => x.power_peak_w))})</span></td>` : "<td class=\"note\">–</td>"; }).join("")}</tr>`).join("")}</tbody></table></div><div class="hint">Moyenne des puissances moyennes de chaque tour retenu, pic = meilleur échantillon enregistré (souvent 1 s). Un coureur sans capteur de puissance affiche –.</div></div>`;
      return qc + `<div class="card"><div class="ctl"><span>Indicateur :</span><div class="seg" role="group">${mk.map(([k, l]) => `<button class="${m === k ? "on" : ""}" data-act="metric" data-metric="${k}">${l}</button>`).join("")}</div><span class="note">${st.skip1 ? "tours 2+" : "tous tours"} · cliquez une cellule pour le deep dive</span></div>
        <div class="scroll" style="margin-top:8px"><table><thead><tr><th>Secteur</th>${V.map((r) => `<th style="color:${COL[r]}">${esc(R[r].name)}</th>`).join("")}<th>Meilleur</th></tr></thead><tbody>${rows}${catRows}${totalRow}</tbody></table></div></div>
        ${powCard}<div class="card" style="margin-top:12px"><h2>Temps perdu par secteur sur le meilleur du champ</h2><div class="hint">Moyenne par tour · une barre haute = secteur où ce coureur perd le plus · cliquez une barre</div><div style="max-width:900px">${U.barChart({ groups: groupsB, ylabel: "s perdues", h: 270 })}</div><div class="legend">${V.map((r) => `<span><i style="background:${COL[r]}"></i>${esc(R[r].name)}</span>`).join("")}</div></div>`;
    }
    function renderDeep() {
      const dd = st.dd, V = vis(); if (!V.length) return `<div class="card">Sélectionnez au moins un coureur.</div>`;
      if (!dd.rider || !V.includes(dd.rider)) { dd.rider = V[0]; dd.lap = "avg"; }
      if (!dd.cmp || !V.includes(dd.cmp) || dd.cmp === dd.rider) { dd.cmp = V.find((x) => x !== dd.rider) || dd.rider; dd.cmpLap = "avg"; }
      const lapOpts = (r) => [["avg", "moyenne (tours" + (st.skip1 ? " 2+" : "") + ")"], ["best", "meilleur tour"], ...LAPS[r].map((l) => [String(l.lap), "tour " + TL(r, l.lap)])];
      const sel = (id, opts, v) => `<select id="${id}">${opts.map(([k, l]) => `<option value="${esc(k)}" ${String(v) === String(k) ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
      const cur = curve(dd.rider, dd.lap), cmp = curve(dd.cmp, dd.cmpLap);
      if (!cur || !cmp) return `<div class="card">Pas assez de tours pour cette sélection.</div>`;
      let h = `<div class="bar"><div class="ctl"><span>Coureur</span>${sel("ddr", RIDERS.filter((r) => st.vis.has(r.id)).map((r) => [r.id, r.name]), dd.rider)}<span>Tour</span>${sel("ddl", lapOpts(dd.rider), dd.lap)}<span>Secteur</span>${sel("dds", [["", "Tous les secteurs"], ...ORDER.map((id) => [String(id), secName(S[id])])], dd.sector || "")}</div>
        <div class="ctl"><span>Comparer à</span>${sel("ddc", RIDERS.filter((r) => st.vis.has(r.id)).map((r) => [r.id, r.name]), dd.cmp)}${sel("ddcl", lapOpts(dd.cmp), dd.cmpLap)}</div>
        <div class="ctl"><span>Carte</span><div class="seg">${[["delta", "Gain / perte"], ["speed", "Vitesse"], ["type", "Type"]].map(([k, l]) => `<button class="${dd.mode === k ? "on" : ""}" data-act="mode" data-mode="${k}">${l}</button>`).join("")}</div></div></div>`;
      const bands = ORDER.map((sid) => ({ x0: S[sid].start_m, x1: S[sid].end_m, color: CAT[catOf(S[sid])], label: String(sid), sel: dd.sector === sid }));
      const gv = GRID.map((_, i) => cur.t[i] - cmp.t[i]), gm = Math.max(1, ...gv.filter(isFinite).map(Math.abs)) * 1.15, xt = [0, 500, 1000, 1500, 2000].filter((x) => x <= L_M);
      const gapChart = U.lineChart({ series: [{ color: COL[dd.rider], pts: GRID.map((g, i) => [g, gv[i]]), w: 2.4 }], xmin: 0, xmax: L_M, ymin: -gm, ymax: gm, bands, yfmt: (v) => v.toFixed(0) + " s", xfmt: (v) => v + " m", xticks: xt, xs: GRID, ylabel: "retard cumulé (+) / avance (−)", tip: (x) => { const i = x / 10, sid = (ORDER.find((id) => x >= S[id].start_m && x < S[id].end_m) || ORDER[ORDER.length - 1]); return `<b>${x} m</b> · ${esc(secName(S[sid]))}<br>écart cumulé ${fs1(gv[i])}`; }, aria: "Écart cumulé" });
      const vc = U.smooth(binSpeed(cur.t), 1), vk = U.smooth(binSpeed(cmp.t), 1);
      const spdChart = U.lineChart({ series: [{ color: COL[dd.cmp], pts: vk.map((v, i) => [i * 10 + 5, v]), dash: "4 3", w: 1.6 }, { color: COL[dd.rider], pts: vc.map((v, i) => [i * 10 + 5, v]), w: 2.2 }], xmin: 0, xmax: L_M, ymin: 5, ymax: 32, bands, yfmt: (v) => v + "", xfmt: (v) => v + " m", xticks: xt, xs: GRID.slice(0, NB).map((x) => x + 5), ylabel: "km/h", tip: (x) => { const i = (x - 5) / 10; return `<b>${x} m</b><br><span style="color:${COL[dd.rider]}">●</span> ${esc(R[dd.rider].name)} ${vc[i].toFixed(1)} km/h<br><span style="color:${COL[dd.cmp]}">●</span> ${esc(R[dd.cmp].name)} ${vk[i].toFixed(1)} km/h`; }, aria: "Profil de vitesse" });
      h += `<div class="grid g2"><div class="card"><h2>Plan · ${esc(R[dd.rider].name)} (${cur.label}) vs ${esc(R[dd.cmp].name)} (${cmp.label})</h2>${drawMap(dd, cur, cmp)}</div>
        <div style="display:grid;gap:12px;align-content:start"><div class="card"><h2>Où le temps se gagne ou se perd</h2><div class="hint">Pente montante = perte sur la comparaison, descendante = gain</div>${gapChart}</div>
        <div class="card"><h2>Vitesse le long du tour</h2><div class="hint">trait plein : ${esc(R[dd.rider].name)} · pointillés : ${esc(R[dd.cmp].name)}</div>${spdChart}</div></div></div>`;
      const r = dd.rider, Ls = LAPS[r].map((l) => l.lap), secMin = {}; ORDER.forEach((sid) => (secMin[sid] = Math.min(...Ls.map((n) => (RES[r][n] && RES[r][n][sid] ? RES[r][n][sid].duration_s : Infinity)))));
      const matrix = `<div class="card" style="margin-top:12px"><h2>${esc(R[r].name)} · temps par tour et par secteur</h2><div class="hint">couleur = écart à son propre meilleur sur le secteur · cliquez une cellule · ⚠ = écart latéral élevé${SL[r] ? " · T1 = tour de départ (secteurs non détaillés)" : ""}</div><div class="scroll"><table><thead><tr><th>Tour</th>${ORDER.map((sid) => `<th data-act="sec" data-sector="${sid}" style="cursor:pointer;${dd.sector === sid ? "color:var(--ink)" : ""}" title="${esc(secName(S[sid]))}">S${sid}</th>`).join("")}<th>Tour</th></tr></thead><tbody>
        ${Ls.map((n) => `<tr class="${String(dd.lap) === String(n) ? "sel" : ""}"><td>T${TL(r, n)}${st.skip1 && n === 1 && !SL[r] ? ' <span class="badge">exclu</span>' : ""}</td>${ORDER.map((sid) => { const x = RES[r][n] && RES[r][n][sid]; if (!x) return "<td>–</td>"; return `<td class="cell" data-act="go" data-go='${esc(JSON.stringify({ lap: String(n), sector: sid }))}' style="${heatBg(x.duration_s, secMin[sid], .15)}" title="${esc(x.confidence)}">${x.duration_s.toFixed(1)}${x.confidence !== "ok" ? '<span class="flag">⚠</span>' : ""}</td>`; }).join("")}<td><b>${fmt(lapDur(r, n))}</b></td></tr>`).join("")}</tbody></table></div></div>`;
      let secCard = "";
      if (dd.sector) {
        const s = S[dd.sector], vv = (rr, l) => (RES[rr][l] && RES[rr][l][s.id] ? RES[rr][l][s.id].duration_s : null), mxL = Math.max(...V.map((rr) => LAPS[rr].length)), laps1 = Array.from({ length: mxL + (V.some((rr) => SL[rr]) ? 1 : 0) }, (_, i) => i + 1), allv = V.flatMap((rr) => LAPS[rr].map((l) => vv(rr, l.lap)).filter((x) => x != null));
        const evo = U.lineChart({ series: V.map((rr) => ({ color: COL[rr], dash: R[rr].group !== mainGroup ? "5 4" : null, markers: true, pts: LAPS[rr].map((l) => [TL(rr, l.lap), vv(rr, l.lap)]), hollow: (x) => st.skip1 && x === 1 && !SL[rr], click: (x) => ({ rider: rr, lap: String(x - OFF(rr)), sector: s.id }) })), xmin: .6, xmax: laps1.length + .4, ymin: Math.floor(Math.min(...allv) - 1), ymax: Math.ceil(Math.max(...allv) + 1), xticks: laps1, xfmt: (v) => "T" + v, yfmt: (v) => v + " s", xs: laps1, tip: (x) => `<b>${esc(secName(s))} · tour ${x}</b>` + V.filter((rr) => vv(rr, x - OFF(rr)) != null).map((rr) => `<br><span style="color:${COL[rr]}">●</span> ${esc(R[rr].name)} ${vv(rr, x - OFF(rr)).toFixed(1)} s`).join(""), ylabel: "temps du secteur", h: 230 });
        const lapN = /^\d+$/.test(String(dd.lap)) ? +dd.lap : null, one = lapN && RES[dd.rider][lapN] && RES[dd.rider][lapN][s.id];
        const info = one ? `<p><b>${esc(R[dd.rider].name)}, tour ${TL(dd.rider, lapN)}</b> : ${one.duration_s.toFixed(1)} s · ${one.avg_speed_kmh.toFixed(1)} km/h${one.power_avg_w != null ? " · " + Math.round(one.power_avg_w) + " W moy. (pic " + one.power_peak_w + " W)" : ""} · incertitude estimée ± ${one.unc_s.toFixed(1)} s · écart latéral max ${one.lateral_max_m.toFixed(1)} m · ${one.confidence === "ok" ? "confiance correcte" : '<span class="flag">' + esc(one.confidence) + "</span>"}</p>` : `<p class="note">Choisissez un tour précis pour voir vitesse, incertitude et écart latéral.</p>`;
        secCard = `<div class="card" style="margin-top:12px"><h2>${esc(secName(s))} <span class="note">· ${s.ref_time_local ? "entrée dans le tour de référence à " + s.ref_time_local + " (heure locale)" : ""}</span></h2>${info}<div style="max-width:760px">${evo}</div><div class="legend">${V.map((rr) => `<span><i style="background:${COL[rr]}"></i>${esc(R[rr].name)}</span>`).join("")}</div></div>`;
      }
      return h + secCard + matrix;
    }
    function render() {
      const y = scrollY; buildRES(); renderControls();
      Q("view").innerHTML = st.tab === "summary" ? renderSummary() : st.tab === "sectors" ? renderSectors() : renderDeep();
      U.wireCharts(Q("view"));
      if (st.tab === "deep") { const mv = rootEl.querySelector(".mapwrap svg"); if (mv) U.attachZoom(mv, st.mapView || (st.mapView = {})); const g = (id) => rootEl.querySelector("#" + id);
        g("ddr") && (g("ddr").onchange = (e) => { st.dd.rider = e.target.value; render(); }); g("ddl") && (g("ddl").onchange = (e) => { st.dd.lap = e.target.value; render(); });
        g("dds") && (g("dds").onchange = (e) => { st.dd.sector = e.target.value ? +e.target.value : null; render(); });
        g("ddc") && (g("ddc").onchange = (e) => { st.dd.cmp = e.target.value; st.dd.cmpLap = "avg"; render(); }); g("ddcl") && (g("ddcl").onchange = (e) => { st.dd.cmpLap = e.target.value; render(); }); }
      scrollTo(0, y);
    }
    rootEl.addEventListener("click", (e) => {
      const t = e.target.closest("[data-act]"); if (!t) return; const a = t.dataset.act;
      if (a === "rider") { const id = t.dataset.rider; st.vis.has(id) ? (st.vis.size > 1 && st.vis.delete(id)) : st.vis.add(id); render(); }
      else if (a === "incl") { const k = t.dataset.key, r = D.results.find((x) => exKey(x) === k); if (r) { const want = !t.checked; if (want === !!r.excluded_default) delete D.exclusions[k]; else D.exclusions[k] = want; render(); } }
      else if (a === "excl-doubt") { D.results.forEach((r) => { if (r.reliability === "douteux") D.exclusions[exKey(r)] = true; }); render(); } else if (a === "excl-reset") { D.exclusions = {}; render(); }
      else if (a === "tab") { st.tab = t.dataset.tab; render(); } else if (a === "metric") { st.metric = t.dataset.metric; render(); } else if (a === "mode") { st.dd.mode = t.dataset.mode; render(); }
      else if (a === "bg") { st.bg = t.checked; render(); }
      else if (a === "sec") { const id = +t.dataset.sector; st.dd.sector = st.dd.sector === id ? null : id; st.tab = "deep"; render(); }
      else if (a === "go") { const g = JSON.parse(t.dataset.go); Object.assign(st.dd, g); if (g.rider && !st.vis.has(g.rider)) st.vis.add(g.rider); st.tab = "deep"; render(); }
    });
    rootEl.addEventListener("mouseover", (e) => { const t = e.target.closest("[data-tip]"); if (t) U.showTip(t.dataset.tip, e); });
    rootEl.addEventListener("mousemove", (e) => { const t = e.target.closest("[data-tip]"); if (t) U.showTip(t.dataset.tip, e); else if (!e.target.closest("svg[data-chart]")) U.hideTip(); });
    if (!RIDERS.length) { rootEl.innerHTML = `<div class="card">Aucun fichier n'a produit de tour exploitable. Voir le statut des fichiers dans l'onglet Course.</div>`; return; }
    render();
  }
  root.CXResultsView = { mount };
})(typeof window !== "undefined" ? window : globalThis);
