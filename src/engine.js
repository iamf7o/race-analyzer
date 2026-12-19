/*! Cyclocross Analyzer — moteur de calcul (sans dépendance, navigateur + Node).
 *  Aucune IA, aucun réseau : mêmes entrées => mêmes sorties.
 *  Contrat de données : circuit.json (schema 1) en entrée, results.json (schema 1) en sortie. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.CXEngine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const ENGINE_VERSION = "0.1.0", SCHEMA_VERSION = 1;
  const R_EARTH = 6371008.8, DEG = Math.PI / 180;
  const DEFAULTS = { back_m: 8, fwd_m: 40, accept_lateral_m: 25, flag_lateral_m: 10, noise_m: 3, crossing_max_lateral_m: 40, grid_m: 10, end_extrap_m: 60, end_extrap_s: 30, gap_warn_s: 3, gap_bad_s: 8, jump_ms: 25, unusable_lateral_m: 25, circuit_issue_share: 0.4 };

  /* ---------- utilitaires ---------- */
  const median = (a) => { const b = a.filter(Number.isFinite).sort((x, y) => x - y); if (!b.length) return NaN; const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
  const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const bisectLeft = (arr, x) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m; } return lo; };
  const pmod = (a, n) => ((a % n) + n) % n;
  const fnv = (str) => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, "0"); };
  const slug = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "circuit";

  /* ---------- lecture GPX (regex : fonctionne sans DOM) ---------- */
  function parseGPX(text) {
    const warnings = []; const pts = [];
    const name = (/<trk>[\s\S]*?<name>([^<]*)<\/name>/.exec(text) || [])[1] || "";
    const re = /<trkpt\b([^>]*?)(\/>|>([\s\S]*?)<\/trkpt>)/g; let m, noTime = 0, noCoord = 0;
    while ((m = re.exec(text))) {
      const lat = parseFloat((/\blat\s*=\s*"([^"]+)"/.exec(m[1]) || [])[1]);
      const lon = parseFloat((/\blon\s*=\s*"([^"]+)"/.exec(m[1]) || [])[1]);
      if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) { noCoord++; continue; }
      const body = m[3] || ""; const ts = (/<time>\s*([^<\s]+)\s*<\/time>/.exec(body) || [])[1];
      const t = ts ? Date.parse(ts) / 1000 : NaN; if (!isFinite(t)) { noTime++; continue; }
      const ele = parseFloat((/<ele>\s*([^<\s]+)\s*<\/ele>/.exec(body) || [])[1]);
      const pw = parseFloat((/<(?:\w+:)?(?:power|PowerInWatts|watts)>\s*([^<\s]+)\s*<\/(?:\w+:)?(?:power|PowerInWatts|watts)>/i.exec(body) || [])[1]);
      pts.push({ t, lat, lon, ele: isFinite(ele) ? ele : null, power: isFinite(pw) && pw >= 0 && pw < 3000 ? pw : null });
    }
    if (noTime) warnings.push(noTime + " point(s) sans horodatage ignoré(s)");
    if (noCoord) warnings.push(noCoord + " point(s) à coordonnées invalides ignoré(s)");
    return { name, points: pts, warnings };
  }

  /* ---------- projection métrique locale (équirectangulaire, précise à < 0,1 m sur 3 km) ---------- */
  function makeProjection(lat0, lon0) {
    const c = Math.cos(lat0 * DEG), kx = R_EARTH * DEG * c, ky = R_EARTH * DEG;
    return { lat0, lon0, fwd: (lat, lon) => [(lon - lon0) * kx, (lat - lat0) * ky], inv: (x, y) => [lat0 + y / ky, lon0 + x / kx] };
  }

  /* ---------- trace préparée + qualité ---------- */
  function prepareTrack(points, proj) {
    const tr = { t: [], x: [], y: [], lat: [], lon: [], ele: [], pw: [], t0: null, dropped: 0 }; let last = -Infinity;
    for (const p of points) {
      if (!(p.t > last)) { tr.dropped++; continue; }
      last = p.t; if (tr.t0 === null) tr.t0 = p.t;
      const xy = proj.fwd(p.lat, p.lon);
      tr.t.push(p.t - tr.t0); tr.x.push(xy[0]); tr.y.push(xy[1]); tr.lat.push(p.lat); tr.lon.push(p.lon); tr.ele.push(p.ele); tr.pw.push(p.power == null ? null : p.power);
    }
    tr.n = tr.t.length; { const pv = tr.pw.filter((x) => x !== null); tr.has_power = tr.n > 0 && pv.length >= 0.5 * tr.n && pv.some((x) => x > 0); }
    const dts = [], v = [new Array(1).fill(0)[0]]; let gaps = 0, outliers = 0, stationary = 0, vmax = 0, dist = 0;
    for (let i = 1; i < tr.n; i++) {
      const dt = tr.t[i] - tr.t[i - 1], d = Math.hypot(tr.x[i] - tr.x[i - 1], tr.y[i] - tr.y[i - 1]); dts.push(dt); dist += d;
      if (dt > 5) gaps++; if (d < 0.05) stationary++; const sp = d / dt; if (sp > vmax) vmax = sp; if (sp > 25) outliers++;
    }
    tr.quality = { point_count: tr.n, duration_s: tr.n ? tr.t[tr.n - 1] : 0, distance_m: dist, median_interval_s: median(dts), gaps_gt5s: gaps, non_monotonic_dropped: tr.dropped,
      stationary_points: stationary, vmax_kmh: vmax * 3.6, speed_outliers: outliers, start_utc: tr.t0, has_power: tr.has_power };
    return tr;
  }
  const posAt = (tr, t) => { const j = bisectLeft(tr.t, t); if (j <= 0) return [tr.x[0], tr.y[0]]; if (j >= tr.n) return [tr.x[tr.n - 1], tr.y[tr.n - 1]]; const f = (t - tr.t[j - 1]) / (tr.t[j] - tr.t[j - 1]); return [tr.x[j - 1] + f * (tr.x[j] - tr.x[j - 1]), tr.y[j - 1] + f * (tr.y[j] - tr.y[j - 1])]; };

  /* ---------- ligne de départ/arrivée à partir d'un horodatage ---------- */
  function headingAt(tr, tSec) {
    for (const [a, b] of [[-3, 3], [-5, 10], [0, 30], [-30, 0], [0, 60]]) {
      const p1 = posAt(tr, tSec + a), p2 = posAt(tr, tSec + b), d = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      if (d > 8) return [(p2[0] - p1[0]) / d, (p2[1] - p1[1]) / d];
    }
    return null;
  }
  function findCrossings(tr, P, dir, maxLat) {
    maxLat = maxLat || DEFAULTS.crossing_max_lateral_m; const out = [], px = -dir[1], py = dir[0]; let lastRaw = -Infinity;
    let prev = (tr.x[0] - P[0]) * dir[0] + (tr.y[0] - P[1]) * dir[1];
    for (let i = 1; i < tr.n; i++) {
      const d = (tr.x[i] - P[0]) * dir[0] + (tr.y[i] - P[1]) * dir[1];
      if (prev < 0 && d >= 0) {
        const f = -prev / (d - prev), x = tr.x[i - 1] + f * (tr.x[i] - tr.x[i - 1]), y = tr.y[i - 1] + f * (tr.y[i] - tr.y[i - 1]);
        const lat = (x - P[0]) * px + (y - P[1]) * py, t = tr.t[i - 1] + f * (tr.t[i] - tr.t[i - 1]);
        if (Math.abs(lat) < maxLat) {
          // un tour de CX dure bien plus de 90 s : deux passages si rapprochés (ex. boucle ou couloir voisin qui recoupe la ligne un peu plus loin) = UN seul passage,
          // celui qui est le plus près de la position de la ligne
          const c = { t, x, y, i, lateral_m: lat };
          if (out.length && t - lastRaw <= 90) { if (Math.abs(lat) < Math.abs(out[out.length - 1].lateral_m)) out[out.length - 1] = c; } else out.push(c);
          lastRaw = t;
        }
      }
      prev = d;
    }
    return out;
  }

  /* ---------- construction du circuit ---------- */
  function resample(xy, step) {
    const cum = [0]; for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
    const total = cum[cum.length - 1], n = Math.ceil(total / step), out = []; let j = 1;
    for (let k = 0; k < n; k++) { const s = k * step; while (j < cum.length - 1 && cum[j] < s) j++; const f = cum[j] > cum[j - 1] ? (s - cum[j - 1]) / (cum[j] - cum[j - 1]) : 0; out.push([xy[j - 1][0] + f * (xy[j][0] - xy[j - 1][0]), xy[j - 1][1] + f * (xy[j][1] - xy[j - 1][1])]); }
    return { xy: out, cum, total };
  }
  /** Normalise une liste de secteurs : le premier commence à la ligne ; les suivants à une position (s, en m) ; trie, fusionne les limites à moins de 5 m. */
  function normSectors(specs, L, posOf, timeOf) {
    const sp = specs.map((s, idx) => ({ ...s, _s: idx === 0 ? 0 : posOf(s) })).sort((p, q) => p._s - q._s), kept = [];
    for (const s of sp) { if (s._s >= L - 4 && kept.length) continue; if (!kept.length || s._s - kept[kept.length - 1]._s >= 5) kept.push(s); }
    return kept.map((s, i) => { const start = Math.round(s._s), end = i + 1 < kept.length ? Math.round(kept[i + 1]._s) : L;
      return { id: i + 1, start_m: start, end_m: end, length_m: end - start, category: s.category || "roulant", sub: s.sub || "", label: s.label || "", ref_time_utc: timeOf ? timeOf(s._s, i) : null }; });
  }
  const hashCircuit = (c) => fnv(JSON.stringify([c.ref.xy, c.sectors.map((s) => [s.start_m, s.end_m, s.category, s.sub])]));
  /** Copie du circuit avec une nouvelle liste de secteurs [{s, category, sub, label}] (positions en mètres depuis la ligne). */
  function withSectors(circuit, specs) {
    const meta = circuit._meta, out = { ...circuit, sectors: normSectors(specs, circuit.length_m, (sp) => sp.s, meta ? (sv, i) => (i === 0 ? meta.refStartT + meta.t0 : meta.timeAtS(sv) + meta.t0) : null) };
    out.hash = hashCircuit(out); return out;
  }
  /** opts: {track, proj, tLine (s depuis le début de la trace), refLap:'auto'|n, name, version, sectors:[{t|s, category, sub, label}], source:{file}} */
  function buildCircuit(o) {
    const tr = o.track, P = posAt(tr, o.tLine), dir = headingAt(tr, o.tLine);
    if (!dir) throw new Error("Impossible de déterminer le sens de circulation à cet horodatage (le coureur est à l'arrêt).");
    const cr = findCrossings(tr, P, dir);
    if (cr.length < 2) throw new Error("Moins de deux passages sur la ligne : choisissez un autre horodatage ou un fichier contenant au moins un tour complet.");
    let j = o.refLap === undefined || o.refLap === "auto" ? (cr.length >= 3 ? 1 : 0) : Math.max(0, Math.min(cr.length - 2, +o.refLap));
    const a = cr[j], b = cr[j + 1], poly = [[a.x, a.y]];
    const jl = bisectLeft(tr.t, a.t), jr = bisectLeft(tr.t, b.t);
    for (let i = jl; i < jr; i++) if (tr.t[i] > a.t && tr.t[i] < b.t) poly.push([tr.x[i], tr.y[i]]);
    poly.push([b.x, b.y]);
    const rs = resample(poly, 1), L = rs.xy.length;
    // temps -> abscisse curviligne le long de la référence
    const times = [a.t], cumAt = [0]; { let k = 1; for (let i = jl; i < jr; i++) if (tr.t[i] > a.t && tr.t[i] < b.t) { times.push(tr.t[i]); cumAt.push(rs.cum[k]); k++; } times.push(b.t); cumAt.push(rs.total); }
    const sAtTime = (t) => { t = Math.max(a.t, Math.min(b.t, t)); const q = bisectLeft(times, t); if (q <= 0) return 0; const f = (t - times[q - 1]) / (times[q] - times[q - 1] || 1); return cumAt[q - 1] + f * (cumAt[q] - cumAt[q - 1]); };
    const timeAtS = (s) => { const q = bisectLeft(cumAt, s); if (q <= 0) return a.t; if (q >= cumAt.length) return b.t; const f = (s - cumAt[q - 1]) / (cumAt[q] - cumAt[q - 1] || 1); return times[q - 1] + f * (times[q] - times[q - 1]); };
    const sectors = normSectors(o.sectors || [{ category: "roulant" }], L, (sp) => (sp.s !== undefined ? sp.s : sAtTime(sp.t)), (sv, i) => (i === 0 ? a.t + tr.t0 : timeAtS(sv) + tr.t0));
    const lat0 = tr.lat[0], lon0 = tr.lon[0], proj = o.proj;
    const circuit = { schema_version: SCHEMA_VERSION, kind: "cx-circuit", id: slug(o.name || "circuit"), name: o.name || "Circuit", version: o.version || "1",
      created_utc: new Date().toISOString(), engine_version: ENGINE_VERSION,
      projection: { type: "local-equirectangular", lat0: proj.lat0, lon0: proj.lon0 }, length_m: L,
      ref: { step_m: 1, xy: rs.xy.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]) },
      line: { source_file: (o.source && o.source.file) || "", time_utc: new Date((o.tLine + tr.t0) * 1000).toISOString(), heading_deg: Math.round((Math.atan2(dir[0], dir[1]) / DEG + 360) % 360), reference_lap_start_utc: new Date((a.t + tr.t0) * 1000).toISOString() },
      sectors };
    circuit.hash = hashCircuit(circuit);
    circuit._meta = { crossings: cr.map((c) => ({ t: c.t, t_utc: c.t + tr.t0, lateral_m: c.lateral_m })), refLap: j, sAtTime, timeAtS, refStartT: a.t, refEndT: b.t, t0: tr.t0, lat0, lon0 };
    return circuit;
  }
  const stripMeta = (c) => { const o = { ...c }; delete o._meta; return o; };

  /* ---------- correspondance trace / circuit (projection avec contrainte de progression) ---------- */
  function refArrays(circuit) { return { X: circuit.ref.xy.map((p) => p[0]), Y: circuit.ref.xy.map((p) => p[1]), L: circuit.ref.xy.length }; }
  // le suivi part du point du circuit le plus proche du premier point : à la grille, plusieurs passages du circuit (couloirs parallèles, épingle)
  // peuvent être presque aussi proches ; on essaie donc plusieurs points de départ plausibles et on garde celui qui colle le mieux à toute la trace
  function matchTrack(tr, ref, P) {
    P = { ...DEFAULTS, ...(P || {}) }; const { X, Y, L } = ref, d0 = new Float64Array(L); let bd0 = Infinity;
    for (let k = 0; k < L; k++) { d0[k] = Math.hypot(X[k] - tr.x[0], Y[k] - tr.y[0]); if (d0[k] < bd0) bd0 = d0[k]; }
    const cands = []; for (let k = 0; k < L; k++) { if (d0[k] > bd0 + 25) continue; let isMin = true; for (let q = -12; q <= 12 && isMin; q++) if (q && d0[pmod(k + q, L)] < d0[k]) isMin = false; if (isMin) cands.push(k); }
    cands.sort((a, b) => d0[a] - d0[b]); const tops = []; cands.forEach((k) => { if (tops.length < 5 && tops.every((t) => Math.abs(cdiff(k, t, L)) > 20)) tops.push(k); });
    let bestRes = null, bestCost = Infinity;
    for (const k0 of tops.length ? tops : [0]) { const r = matchFrom(tr, ref, P, k0); let c = 0; for (let i = 0; i < tr.n; i++) c += r.lat[i] + (r.lat[i] > P.accept_lateral_m ? 50 : 0); if (c < bestCost - 1e-9) { bestCost = c; bestRes = r; } }
    return bestRes;
  }
  function matchFrom(tr, ref, P, best) {
    const { X, Y, L } = ref, n = tr.n, su = new Float64Array(n), lat = new Float64Array(n); const bd = Math.hypot(X[best] - tr.x[0], Y[best] - tr.y[0]);
    let s = best, bad = 0; su[0] = s; lat[0] = bd;
    for (let i = 1; i < n; i++) {
      const base = Math.trunc(s); let kk = 0, dm = Infinity;
      for (let k = 0; k < P.back_m + P.fwd_m; k++) { const idx = pmod(base - P.back_m + k, L), d = Math.hypot(X[idx] - tr.x[i], Y[idx] - tr.y[i]); if (d < dm) { dm = d; kk = k; } }
      const off = kk - P.back_m; s = dm < P.accept_lateral_m ? s + off : s + Math.max(off, 0); su[i] = s; lat[i] = dm;
      // re-synchronisation : si le suivi décroche (>= 5 points consécutifs hors tolérance) alors que le coureur est bien sur le tracé
      // ailleurs, on repart du point du circuit le plus proche vers l'AVANT (jamais en arrière : pas de tour sauté ni compté deux fois)
      bad = dm < P.accept_lateral_m ? 0 : bad + 1;
      if (bad >= 5) {
        let bk = -1, bf = Infinity; const b0 = Math.trunc(s);
        for (let k = 0; k < L; k++) { if (Math.hypot(X[k] - tr.x[i], Y[k] - tr.y[i]) < P.flag_lateral_m) { const fd = pmod(k - b0, L); if (fd < bf) { bf = fd; bk = k; } } }
        if (bk >= 0) { s = b0 + bf; su[i] = s; lat[i] = Math.hypot(X[bk] - tr.x[i], Y[bk] - tr.y[i]); bad = 0; }
      }
    }
    let run = -Infinity; for (let i = 0; i < n; i++) { if (su[i] > run) run = su[i]; su[i] = run; }  // progression monotone
    return { su, lat };
  }
  function tAt(su, t, target) { const j = bisectLeft(su, target); if (j <= 0 || j >= su.length) return null; const a = su[j - 1], b = su[j]; return b > a ? t[j - 1] + ((target - a) / (b - a)) * (t[j] - t[j - 1]) : t[j]; }

  /* ---------- profil de vitesse le long du circuit (médiane des tours) ---------- */
  function speedProfile(circuit, tracks, P) {
    const ref = refArrays(circuit), L = ref.L, nb = Math.ceil(L / 10), perLap = [];
    for (const tr of tracks) {
      const m = matchTrack(tr, ref, P), sp = new Array(tr.n).fill(NaN);
      for (let i = 1; i < tr.n; i++) { const dt = tr.t[i] - tr.t[i - 1]; sp[i] = dt > 0 ? Math.hypot(tr.x[i] - tr.x[i - 1], tr.y[i] - tr.y[i - 1]) / dt * 3.6 : NaN; }
      const sm = sp.map((_, i) => { let s = 0, c = 0; for (let q = i - 2; q <= i + 2; q++) if (q >= 0 && q < tr.n && isFinite(sp[q])) { s += sp[q]; c++; } return c ? s / c : NaN; });
      const k0 = Math.floor(m.su[0] / L) + 1, k1 = Math.floor(m.su[tr.n - 1] / L);   // tours complets seulement
      for (let k = k0 + (k1 - k0 >= 2 ? 1 : 0); k < k1; k++) { const sum = new Array(nb).fill(0), cnt = new Array(nb).fill(0);
        for (let i = 0; i < tr.n; i++) if (m.su[i] >= k * L && m.su[i] < (k + 1) * L && isFinite(sm[i])) { const b = Math.min(nb - 1, Math.floor((m.su[i] - k * L) / 10)); sum[b] += sm[i]; cnt[b]++; }
        perLap.push(sum.map((s, b) => (cnt[b] ? s / cnt[b] : NaN))); }
    }
    const v = []; for (let b = 0; b < nb; b++) v.push(median(perLap.map((l) => l[b])));
    for (let b = 0; b < nb; b++) if (!isFinite(v[b])) { let q = b - 1; while (q >= 0 && !isFinite(v[q])) q--; v[b] = q >= 0 ? v[q] : 0; }
    return { v_kmh: v, laps_used: perLap.length };
  }
  function curvatureProfile(circuit) {
    const ref = refArrays(circuit), L = ref.L, nb = Math.ceil(L / 10), ma = (a, w) => a.map((_, i) => { let s = 0; for (let q = -(w >> 1); q <= (w >> 1); q++) s += a[pmod(i + q, a.length)]; return s / w; });
    const sx = ma(ref.X, 9), sy = ma(ref.Y, 9); let prev = null, off = 0; const hd = sx.map((_, i) => { const ip = (i + 1) % L, im = (i - 1 + L) % L, h = Math.atan2(sy[ip] - sy[im], sx[ip] - sx[im]); if (prev !== null) { while (h + off - prev > Math.PI) off -= 2 * Math.PI; while (h + off - prev < -Math.PI) off += 2 * Math.PI; } prev = h + off; return h + off; });
    const curv = hd.map((_, i) => Math.abs(hd[Math.min(L - 1, i + 1)] - hd[Math.max(0, i - 1)]) / 2 / DEG * 10);
    const c = ma(curv, 15), out = []; for (let b = 0; b < nb; b++) { let s = 0, n = 0; for (let i = b * 10; i < Math.min(L, b * 10 + 10); i++) { s += c[i]; n++; } out.push(s / n); } return out;
  }
  /** Proposition de secteurs (règles déterministes : lent ou sinueux = technique). */
  function suggestSectors(circuit, tracks, P) {
    const sp = speedProfile(circuit, tracks, P), cv = curvatureProfile(circuit), nb = cv.length, v = sp.v_kmh;
    const z = (a) => { const m = mean(a), sd = Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)) || 1; return a.map((x) => (x - m) / sd); };
    const zv = z(v), zc = z(cv), raw = zv.map((x, i) => (-x + zc[i]) / 2);
    const score = raw.map((_, i) => { let s = 0, c = 0; for (let q = i - 2; q <= i + 2; q++) if (q >= 0 && q < nb) { s += raw[q]; c++; } return s / c; });
    const tech = score.map((x) => x > 0.3);
    const runs = (a) => { const r = []; let st = 0; for (let i = 1; i <= a.length; i++) if (i === a.length || a[i] !== a[st]) { r.push([st, i, a[st]]); st = i; } return r; };
    let r = runs(tech), ch = true;
    while (ch) { ch = false; r = runs(tech); for (const [a, b, val] of r) if (b - a < 5 && r.length > 2) { for (let i = a; i < b; i++) tech[i] = !val; ch = true; break; } }
    r = runs(tech); while (r.length > 11) { let k = 0; r.forEach((q, i) => { if (q[1] - q[0] < r[k][1] - r[k][0]) k = i; }); for (let i = r[k][0]; i < r[k][1]; i++) tech[i] = !r[k][2]; r = runs(tech); }
    return r.map(([a, b, val]) => ({ s: a * 10, category: val ? "technique" : "roulant", sub: "" }));
  }

  /* ---------- calcul d'une course ---------- */
  /* ---------- départ, coup de feu, fin de course ---------- */
  const cdiff = (a, b, L) => { let d = (a - b) % L; if (d > L / 2) d -= L; if (d < -L / 2) d += L; return d; };
  // départs arrêtés : >= 15 s quasi immobile puis mise en mouvement. t = instant de la mise en mouvement (secondes relatives à tr.t0), s = abscisse (m) modulo L
  // point de départ pour l'indice i de la trace : sur le circuit (abscisse issue du suivi) ou HORS circuit (ex. portion d'accès jamais reparcourue) :
  // dans ce cas on garde la position réelle (x, y) et on prend comme abscisse le point où la trace rejoint le circuit
  function startPoint(tr, m, L, i, P) {
    if (m.lat[i] <= P.accept_lateral_m) return { s_m: Math.round(pmod(m.su[i], L)) };
    let j = i; while (j < tr.n - 1 && m.lat[j] > P.flag_lateral_m) j++;
    let ap = 0; for (let q = i + 1; q <= j; q++) ap += Math.hypot(tr.x[q] - tr.x[q - 1], tr.y[q] - tr.y[q - 1]);
    return { s_m: Math.round(pmod(m.su[j], L)), off_circuit: true, x: Math.round(tr.x[i] * 10) / 10, y: Math.round(tr.y[i] * 10) / 10, approach_m: Math.round(ap) };
  }
  function standingStarts(tr, m, L, P) {
    const n = tr.n, sp = new Float64Array(n), out = [], tmax = tr.t[0] + ((P && P.start_search_min) || 40) * 60;
    for (let i = 1; i < n; i++) { const dt = tr.t[i] - tr.t[i - 1]; sp[i] = dt > 0 ? Math.hypot(tr.x[i] - tr.x[i - 1], tr.y[i] - tr.y[i - 1]) / dt : 0; }
    for (let i = 15; i < n - 10 && tr.t[i] < tmax; i++) {
      let still = true; for (let q = i - 15; q < i; q++) if (sp[q] > 1.5) { still = false; break; }
      if (!still) continue;
      let go = -1; for (let q = i; q <= i + 10 && q < n; q++) if (sp[q] > 1.5) { go = q; break; }
      if (go < 0) continue; let fast = false; for (let q = go; q <= go + 8 && q < n; q++) if (sp[q] > 4) { fast = true; break; }
      if (!fast) continue;
      const sp0 = startPoint(tr, m, L, go - 1, { ...DEFAULTS, ...(P || {}) }); out.push({ t: tr.t[go - 1], s: sp0.s_m, i: go - 1, x: tr.x[go - 1], y: tr.y[go - 1], off: !!sp0.off_circuit, sp: sp0 });
      i = go + 60;
    }
    // départ arrêté avec PAUSE AUTOMATIQUE du compteur : l'attente à la grille laisse un trou dans l'enregistrement (sans déplacement), puis ça repart vite à la reprise
    for (let i = 1; i < n - 8 && tr.t[i] < tmax; i++) {
      if (tr.t[i] - tr.t[i - 1] < 8 || Math.hypot(tr.x[i] - tr.x[i - 1], tr.y[i] - tr.y[i - 1]) > 25) continue;
      let fast = false; for (let q = i + 1; q <= i + 8 && q < n; q++) if (sp[q] > 4) { fast = true; break; }
      if (!fast || out.some((o) => Math.abs(o.t - tr.t[i]) < 30)) continue;
      const sp0 = startPoint(tr, m, L, i, { ...DEFAULTS, ...(P || {}) }); out.push({ t: tr.t[i] - 1, s: sp0.s_m, i, x: tr.x[i], y: tr.y[i], off: !!sp0.off_circuit, sp: sp0, paused: true });
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  }
  // consensus : l'instant partagé par le plus de coureurs (± win s) ; position = médiane circulaire
  function consensus(lists, L, win, near) {
    const flat = []; lists.forEach((arr, r) => arr.forEach((x) => { const ok = near === null || near === undefined || (typeof near === "object" ? Math.hypot(x.x - near.x, x.y - near.y) < 60 : Math.abs(cdiff(x.s, near, L)) < 60); if (ok) flat.push({ t: x.t, s: x.s, r, off: x.off, x: x.x, y: x.y, sp: x.sp }); }));
    let best = null;
    for (const a of flat) {
      const mem = new Map(); for (const b of flat) if (Math.abs(b.t - a.t) <= win) { const c = mem.get(b.r); if (!c || Math.abs(b.t - a.t) < Math.abs(c.t - a.t)) mem.set(b.r, b); }
      const arr = [...mem.values()]; if (!best || arr.length > best.arr.length || (arr.length === best.arr.length && a.t < best.t0)) best = { arr, t0: a.t };
    }
    if (!best) return null;
    const s0 = best.arr[0].s, offs = best.arr.map((x) => cdiff(x.s, s0, L));
    return { t: median(best.arr.map((x) => x.t)), s: pmod(s0 + median(offs), L), n: best.arr.length, off: best.arr[0].off, xy: best.arr[0].off ? [best.arr[0].x, best.arr[0].y] : null };
  }
  // pour la page Circuit : départs arrêtés détectés dans la trace de référence (t absolu UTC, s en m)
  function detectStart(circuit, tr, P) {
    P = { ...DEFAULTS, ...(P || {}) }; const ref = refArrays(circuit), m = matchTrack(tr, ref, P);
    return standingStarts(tr, m, ref.L, P).map((x) => ({ t_utc: tr.t0 + x.t, ...x.sp }));
  }
  function startAtTime(circuit, tr, tAbs, P) {
    P = { ...DEFAULTS, ...(P || {}) }; const ref = refArrays(circuit), m = matchTrack(tr, ref, P), t = tAbs - tr.t0;
    let b = 0, bd = Infinity; for (let i = 0; i < tr.n; i++) { const d = Math.abs(tr.t[i] - t); if (d < bd) { bd = d; b = i; } }
    return bd > 30 ? null : { t_utc: tAbs, ...startPoint(tr, m, ref.L, b, P) };
  }
  // départ désigné par un clic (x, y en m dans la projection du circuit) : on s'appuie sur la TRACE (suivi de progression) pour lever les ambiguïtés
  // quand plusieurs passages du circuit sont proches, et on accepte un départ hors circuit tant que le clic est sur la trace (< 30 m)
  function startFromClick(circuit, tr, x, y, P) {
    P = { ...DEFAULTS, ...(P || {}) }; const ref = refArrays(circuit);
    if (tr && tr.n) { let b = 0, bd = Infinity; for (let i = 0; i < tr.n; i++) { const d = Math.hypot(tr.x[i] - x, tr.y[i] - y); if (d < bd) { bd = d; b = i; } } if (bd < 30) return startPoint(tr, matchTrack(tr, ref, P), ref.L, b, P); }
    let b = 0, bd = Infinity; for (let k = 0; k < ref.L; k++) { const d = Math.hypot(ref.X[k] - x, ref.Y[k] - y); if (d < bd) { bd = d; b = k; } } return { s_m: b };
  }
  // puissance moyenne et pic (W) entre deux instants (secondes relatives) : échantillons enregistrés, zéros inclus (arrêts de pédalage)
  function powerStats(tr, ta, tb) {
    if (!tr.has_power) return { avg: null, peak: null, n: 0 };
    // pic = MAXIMUM de la puissance moyenne glissante sur 5 s à l'intérieur du secteur (un secteur de moins de 5 s : pic = moyenne)
    const ts = [], vs = []; let s = 0; for (let i = bisectLeft(tr.t, ta); i < tr.n && tr.t[i] < tb; i++) { const v = tr.pw[i]; if (v === null) continue; ts.push(tr.t[i]); vs.push(v); s += v; }
    const n = vs.length; if (!n) return { avg: null, peak: null, n: 0 };
    const avg = s / n; let peak = avg, w0 = 0, ws = 0, found = false;
    for (let j = 0; j < n; j++) { ws += vs[j]; while (ts[j] - ts[w0] > 5) { ws -= vs[w0]; w0++; } if (ts[j] - ts[w0] >= 4 && j - w0 >= 2) { const m = ws / (j - w0 + 1); if (!found || m > peak) { peak = m; found = true; } } }
    return { avg: Math.round(avg * 10) / 10, peak: Math.round(peak), n };
  }
  function suAtTime(su, t, x) { const j = bisectLeft(t, x); if (j <= 0) return su[0]; if (j >= t.length) return su[t.length - 1]; const f = (x - t[j - 1]) / (t[j] - t[j - 1] || 1); return su[j - 1] + f * (su[j] - su[j - 1]); }

  function computeRace(o) {
    const P = { ...DEFAULTS, ...(o.params || {}) }, circuit = o.circuit, proj = makeProjection(circuit.projection.lat0, circuit.projection.lon0);
    const ref = refArrays(circuit), L = ref.L, sectors = circuit.sectors, tz = o.race.tz_offset_min || 0;
    const cats = (o.race.categories || []).map((c) => ({ id: c.id, label: c.label || c.id, duration_min: c.duration_min || null, gun_local_s: c.gun_local_s == null || c.gun_local_s === "" ? null : +c.gun_local_s }));
    const catOf = (id) => cats.find((c) => c.id === id) || null;
    const out = { schema_version: SCHEMA_VERSION, kind: "cx-results", engine_version: ENGINE_VERSION, generated_utc: new Date().toISOString(), params: P,
      circuit: { id: circuit.id, name: circuit.name, version: circuit.version, hash: circuit.hash, length_m: L }, race: { ...o.race, tz_offset_min: tz },
      categories: [], riders: [], sectors: sectors.map((s) => ({ ...s })), order: sectors.map((s) => s.id), laps: [], results: [], start_laps: [], start_results: [], classification: [], gaps: {} };
    delete out.race.categories;
    const hhmmss = (e) => new Date((e + tz * 60) * 1000).toISOString().substr(11, 8);
    out.sectors.forEach((s) => { s.ref_time_local = s.ref_time_utc ? hhmmss(s.ref_time_utc) : ""; });
    const circStart = circuit.start && isFinite(circuit.start.s_m) ? circuit.start.s_m : null;
    const circOff = circuit.start && circuit.start.off_circuit && isFinite(circuit.start.x) && isFinite(circuit.start.y) ? { x: circuit.start.x, y: circuit.start.y } : null;

    // 1) lecture, suivi et passages de ligne de chaque coureur
    const ctxs = [];
    for (const r of o.riders) {
      const cat = catOf(r.category);
      const rider = { id: r.id, name: r.name, group: cat ? cat.label : (r.group || "Course"), category: cat ? cat.id : null, file: r.file || "", status: "analysé", warnings: [], info: [], quality: null, laps_detected: 0, finished: null, race_laps: null, race_time_s: null };
      out.riders.push(rider);
      if (!r.points || r.points.length < 10) { rider.status = "rejeté"; rider.warnings.push("Fichier vide, illisible ou sans horodatage."); continue; }
      const tr = prepareTrack(r.points, proj); rider.quality = tr.quality;
      if (tr.n < 10) { rider.status = "rejeté"; rider.warnings.push("Moins de 10 points exploitables."); continue; }
      const m = matchTrack(tr, ref, P), su = m.su, t = tr.t, cross = [], kmax = Math.floor(su[tr.n - 1] / L);
      for (let k = 0; k <= kmax; k++) { const tt = tAt(su, t, k * L); if (tt !== null) cross.push([k, tt]); }
      // fichier arrêté juste avant la ligne (ex. Garmin stoppé à 30-50 m de l'arrivée) : dernier passage extrapolé à la vitesse de fin de fichier, signalé « estimé »
      { const n = tr.n, kx = kmax + 1, rem = kx * L - su[n - 1], j5 = Math.max(0, bisectLeft(t, t[n - 1] - 15)), dtv = t[n - 1] - t[j5], vend = dtv > 0 ? (su[n - 1] - su[j5]) / dtv : 0;
        if (cross.length >= 1 && rem > 0 && rem <= P.end_extrap_m && vend >= 1.5 && rem / vend <= P.end_extrap_s) { cross.push([kx, t[n - 1] + rem / vend, true]); rider.warnings.push("Le fichier s'arrête à " + Math.round(rem) + " m de la ligne : dernier passage estimé à la vitesse de fin de fichier (+" + (rem / vend).toFixed(0) + " s)."); } }
      if (cross.length < 2) { rider.status = "rejeté"; rider.warnings.push("Aucun tour complet détecté : la trace ne franchit pas deux fois la ligne (circuit différent ou fichier partiel)."); continue; }
      ctxs.push({ r, rider, cat, tr, m, su, t, cross, cands: standingStarts(tr, m, L, P) });
    }

    // 2) coup de feu et position de départ par catégorie
    const dayBase = ctxs.length ? Math.floor((ctxs[0].tr.t0 + tz * 60) / 86400) * 86400 - tz * 60 : 0;
    const catInfo = {};
    for (const c of cats) {
      const mem = ctxs.filter((x) => x.cat && x.cat.id === c.id), info = { id: c.id, label: c.label, duration_min: c.duration_min, gun_utc: null, gun_local: "", gun_source: "non détecté", start_m: circStart, start_source: circStart !== null ? "circuit" : "non détecté", start_off: circOff ? [circOff.x, circOff.y] : null, n_riders: mem.length };
      if (c.gun_local_s !== null && isFinite(c.gun_local_s)) { info.gun_utc = dayBase + c.gun_local_s; info.gun_source = "saisi"; }
      // les départs détectés sont relatifs au début de CHAQUE fichier : on les passe en temps absolu avant de chercher le consensus entre coureurs
      const cs = mem.length ? consensus(mem.map((x) => x.cands.map((c) => ({ ...c, t: c.t + x.tr.t0 }))), L, 25, circOff || circStart) : null;
      if (cs) { if (info.gun_utc === null) { info.gun_utc = cs.t; info.gun_source = "détecté (" + cs.n + " coureur" + (cs.n > 1 ? "s" : "") + ")"; } if (circStart === null) { info.start_m = Math.round(cs.s); info.start_source = "détecté"; if (cs.off) info.start_off = cs.xy; } }
      if (info.gun_utc !== null) info.gun_local = hhmmss(info.gun_utc);
      catInfo[c.id] = info; out.categories.push(info);
    }

    // 3) tours, secteurs, fin de course
    // trous de signal et sauts de position dans la fenêtre [ta, tb] d'un secteur (paires de points qui la recouvrent)
    const gapJump = (tr, ta, tb) => {
      let gap = 0, jump = 0; const med = Math.max(1, tr.quality.median_interval_s || 1);
      for (let i = Math.max(1, bisectLeft(tr.t, ta)); i < tr.n && tr.t[i - 1] < tb; i++) {
        const dt = tr.t[i] - tr.t[i - 1]; if (dt > gap) gap = dt;
        if (dt > 0 && dt <= 3 * med + 1) { const v = Math.hypot(tr.x[i] - tr.x[i - 1], tr.y[i] - tr.y[i - 1]) / dt; if (v > jump) jump = v; }
      }
      return { gap, jump, med };
    };
    const sectorRow = (ctx, k, sec, lapno) => {
      const { su, t, tr, m } = ctx, A = k * L + sec.start_m, B = k * L + sec.end_m, tsa = tAt(su, t, A), tsb = tAt(su, t, B); if (tsa === null || tsb === null) return null;
      let latmax = 0, np = 0; for (let i = bisectLeft(su, A); i < tr.n && su[i] <= B; i++) { np++; if (m.lat[i] > latmax) latmax = m.lat[i]; }
      const dur = tsb - tsa, len = sec.end_m - sec.start_m, unc = Math.SQRT2 * P.noise_m / (len / dur);
      let conf = "ok"; if (latmax > P.flag_lateral_m) conf = "à vérifier (écart latéral > " + P.flag_lateral_m + " m)"; else if (unc / dur > 0.15) conf = "peu fiable (secteur court)";
      const pwr = powerStats(tr, tsa, tsb);
      // fiabilité : fiable / douteux / inutilisable (+ motifs). Les trous et sauts rendent le chrono du secteur inutilisable ; l'écart latéral est jugé au 2e passage (voir « circuit à revoir »)
      const gj = gapJump(tr, tsa, tsb), reasons = []; let level = "ok", latOnly = false;
      if (gj.gap > Math.max(P.gap_bad_s, 3 * gj.med)) { level = "inutilisable"; reasons.push("trou de signal de " + Math.round(gj.gap) + " s"); }
      else if (gj.gap > Math.max(P.gap_warn_s, 2.5 * gj.med)) { level = "douteux"; reasons.push("trou de signal de " + Math.round(gj.gap) + " s"); }
      if (gj.jump > P.jump_ms) { level = "inutilisable"; reasons.push("saut de position (" + Math.round(gj.jump * 3.6) + " km/h)"); }
      if (latmax > P.unusable_lateral_m) { if (level === "ok") { level = "inutilisable"; latOnly = true; } reasons.push("écart de " + Math.round(latmax) + " m au circuit"); }
      else if (latmax > P.flag_lateral_m) { if (level === "ok") level = "douteux"; reasons.push("écart de " + Math.round(latmax) + " m au circuit"); }
      if (conf.startsWith("peu fiable")) { if (level === "ok") level = "douteux"; reasons.push("secteur très court"); }
      return { rider: ctx.r.id, lap: lapno, sector: sec.id, category: sec.category, start_s: tsa, end_s: tsb, duration_s: dur, power_avg_w: pwr.avg, power_peak_w: pwr.peak, length_m: len, avg_speed_kmh: len / dur * 3.6, lateral_max_m: latmax, n_points: np, unc_s: unc, confidence: conf, gap_max_s: Math.round(gj.gap * 10) / 10, reliability: level, reasons, lat_only: latOnly, excluded_default: level === "inutilisable" };
    };
    for (const ctx of ctxs) {
      const { r, rider, cat, tr, m, su, t } = ctx, ci = cat ? catInfo[cat.id] : null, gunKnown = ci && ci.gun_utc !== null;
      let C = ctx.cross.slice(), t0lap = null, gunRel = null, finished = null;
      if (gunKnown) {
        gunRel = ci.gun_utc - tr.t0; C = C.filter((c) => c[1] > gunRel);
        if (!C.length) { rider.status = "rejeté"; rider.warnings.push("Aucun passage de ligne après le coup de feu (" + ci.gun_local + ")."); continue; }
        // tour de départ : de la mise en route à la première ligne, si le départ n'est pas sur la ligne
        if (gunRel >= t[0] - 5 && ci.start_m !== null) {
          let sg, off, covered;
          if (ci.start_off) {   // départ hors circuit : écart géographique à la grille ; distance = chemin réellement parcouru ; secteurs à partir du point de jonction
            const gi = Math.max(0, Math.min(tr.n - 1, bisectLeft(t, gunRel))), ge = Math.max(gi, Math.min(tr.n - 1, bisectLeft(t, C[0][1])));
            off = Math.hypot(tr.x[gi] - ci.start_off[0], tr.y[gi] - ci.start_off[1]); covered = 0; for (let q = gi + 1; q <= ge; q++) covered += Math.hypot(tr.x[q] - tr.x[q - 1], tr.y[q] - tr.y[q - 1]);
            sg = (C[0][0] - 1) * L + ci.start_m;
          } else { sg = suAtTime(su, t, gunRel); off = Math.abs(cdiff(pmod(sg, L), ci.start_m, L)); covered = C[0][0] * L - sg; }
          if (off > 60) rider.info.push("Pas sur la grille au coup de feu (écart " + Math.round(off) + " m) : tour de départ ignoré.");
          else if (covered >= Math.max(100, 0.5 * L)) t0lap = { k: C[0][0] - 1, sg, covered };   // départ APRÈS la ligne : presque un tour à couvrir ; départ juste AVANT la ligne (ex. Stains, ~105 m) : pas de tour de départ, T0 = passage de la ligne
        } else if (gunRel < t[0] - 5) rider.info.push("Le fichier commence après le coup de feu : tour de départ non analysé.");
        if (ci.duration_min) { const tend = gunRel + ci.duration_min * 60, f = C.findIndex((c) => c[1] >= tend); if (f >= 0) { C = C.slice(0, f + 1); finished = true; } else finished = false; }
      }
      // tour de départ (T0)
      if (t0lap) {
        const k = t0lap.k, tb = C[0][1], row = { rider: r.id, lap: 0, duration_s: tb - gunRel, covered_m: Math.round(t0lap.covered), start_m: Math.round(pmod(t0lap.sg, L)), start_local: hhmmss(tr.t0 + gunRel), end_local: hhmmss(tr.t0 + tb), sectors: 0 };
        for (const sec of sectors) if (k * L + sec.start_m >= t0lap.sg - 3) { const sr = sectorRow(ctx, k, sec, 0); if (sr) { out.start_results.push(sr); row.sectors++; } }
        out.start_laps.push(row);
      }
      let latFlagged = 0, latFar = 0; for (let i = 0; i < tr.n; i++) if (m.lat[i] > P.accept_lateral_m) latFar++;
      for (let li = 0; li < C.length - 1; li++) {
        const [k, ta] = C[li], tb = C[li + 1][1], lapno = li + 1;
        out.laps.push({ rider: r.id, lap: lapno, estimated_end: !!C[li + 1][2], duration_s: tb - ta, start_s: ta, end_s: tb, abs_start: tr.t0 + ta, abs_end: tr.t0 + tb, start_local: hhmmss(tr.t0 + ta), power_avg_w: powerStats(tr, ta, tb).avg });
        const grid = []; for (let g = 0; g <= L; g += P.grid_m) { const q = tAt(su, t, k * L + g); grid.push(q === null ? null : Math.round((q - ta) * 100) / 100); }
        (out.gaps[r.id] = out.gaps[r.id] || {})[lapno] = grid;
        for (const sec of sectors) { const sr = sectorRow(ctx, k, sec, lapno); if (sr) { if (sr.confidence.startsWith("à vérifier")) latFlagged++; out.results.push(sr); } }
      }
      rider.laps_detected = C.length - 1; rider.finished = finished; rider.has_power = !!tr.has_power; if (tr.has_power) out.has_power = true;
      if (gunKnown) {
        rider.race_laps = rider.laps_detected + (t0lap ? 1 : 0);
        if (finished === true) rider.race_time_s = C[C.length - 1][1] - gunRel;
        else if (finished === false) rider.info.push("Abandon ou fichier arrêté avant l'arrivée : " + rider.race_laps + " tour(s) complet(s) analysé(s), tour incomplet ignoré.");
      }
      if (cat && !gunKnown) rider.info.push("Coup de feu non détecté pour « " + cat.label + " » : pas de fin de course ni de classement (saisissez l'heure du départ dans les réglages).");
      if (ctx.cands.length === 0 && gunKnown && ci.gun_source.startsWith("détecté")) rider.info.push("Départ arrêté non détecté dans ce fichier : coup de feu pris sur les autres coureurs.");
      const q = tr.quality;
      if (q.median_interval_s > 2) rider.warnings.push("Fréquence d'enregistrement faible (" + q.median_interval_s.toFixed(1) + " s entre points) : chronos moins précis.");
      if (q.gaps_gt5s > 0) rider.warnings.push(q.gaps_gt5s + " trou(s) de signal de plus de 5 s.");
      if (q.speed_outliers > 0) rider.warnings.push(q.speed_outliers + " saut(s) GPS (vitesse impossible).");
      if (latFar / tr.n > 0.05) rider.warnings.push(Math.round(latFar / tr.n * 100) + " % des points à plus de " + P.accept_lateral_m + " m du circuit (trajectoire très différente ou échauffement inclus).");
      if (latFlagged > 0) rider.warnings.push(latFlagged + " secteur(s) avec un écart latéral élevé.");
      if (rider.laps_detected < 2 && finished !== false) rider.warnings.push("Un seul tour complet détecté.");
      if (rider.warnings.length) rider.status = "à vérifier";
    }

    // 3b) qualité : un même secteur douteux chez beaucoup de coureurs / à (presque) chaque tour d'un coureur = problème du CIRCUIT, pas de la trace : on n'exclut pas, on alerte
    { const rows = out.results.concat(out.start_results), bySec = {}, byRS = {};
      rows.forEach((r) => { (bySec[r.sector] = bySec[r.sector] || []).push(r); (byRS[r.rider + "|" + r.sector] = byRS[r.rider + "|" + r.sector] || []).push(r); });
      const far = (r) => r.lateral_max_m > P.flag_lateral_m, alerts = [], issueSec = new Set(), issueRS = new Set();
      for (const sid in bySec) { const a = bySec[sid], sh = a.filter(far).length / a.length; if (a.length >= 4 && sh >= P.circuit_issue_share) { issueSec.add(+sid); alerts.push({ sector: +sid, rider: null, share: Math.round(sh * 100) / 100, rows: a.length, lateral_median_m: Math.round(median(a.filter(far).map((r) => r.lateral_max_m))) }); } }
      for (const key in byRS) { const a = byRS[key], sh = a.filter(far).length / a.length, [rid, sid] = key.split("|"); if (a.length >= 3 && sh >= 0.6 && !issueSec.has(+sid)) { issueRS.add(key); alerts.push({ sector: +sid, rider: rid, share: Math.round(sh * 100) / 100, rows: a.length, lateral_median_m: Math.round(median(a.filter(far).map((r) => r.lateral_max_m))) }); } }
      rows.forEach((r) => { if (r.lat_only && (issueSec.has(r.sector) || issueRS.has(r.rider + "|" + r.sector))) { r.reliability = "douteux"; r.excluded_default = false; r.reasons.push("écart systématique : circuit à revoir"); } });
      const cnt = { ok: 0, douteux: 0, inutilisable: 0 }; rows.forEach((r) => cnt[r.reliability]++);
      out.quality = { thresholds: { gap_warn_s: P.gap_warn_s, gap_bad_s: P.gap_bad_s, jump_ms: P.jump_ms, unusable_lateral_m: P.unusable_lateral_m, flag_lateral_m: P.flag_lateral_m }, counts: cnt, circuit_alerts: alerts };
      out.riders.forEach((rd) => { const n = rows.filter((r) => r.rider === rd.id && r.excluded_default).length; if (n) { rd.warnings.push(n + " secteur(s) exclu(s) par défaut (trou de signal, saut ou écart important) : voir « Qualité des données »."); rd.status = "à vérifier"; } });
    }
    out.exclusions = {};   // forçages de l'utilisateur : "coureur|tour|secteur" -> true (exclu) / false (inclus)
    // 4) classement par catégorie : tours (décroissant) puis temps ; abandons à la suite
    for (const c of cats) {
      const mem = out.riders.filter((x) => x.category === c.id && x.race_laps !== null);
      mem.sort((a, b) => (b.race_laps - a.race_laps) || ((a.race_time_s === null) - (b.race_time_s === null)) || ((a.race_time_s || 0) - (b.race_time_s || 0)));
      const lead = mem.find((x) => x.race_time_s !== null);
      mem.forEach((x, i) => { const sl = out.start_laps.find((s) => s.rider === x.id);
        out.classification.push({ category: c.id, label: c.label, rank: x.race_time_s !== null ? i + 1 : null, rider: x.id, name: x.name, laps: x.race_laps, time_s: x.race_time_s, finished: x.finished === true,
          gap_s: lead && x.race_time_s !== null && x.race_laps === lead.race_laps ? x.race_time_s - lead.race_time_s : null, laps_down: lead && x.race_time_s !== null ? lead.race_laps - x.race_laps : null,
          start_lap_s: sl ? sl.duration_s : null, start_lap_m: sl ? sl.covered_m : null }); });
    }
    // géométrie pour la carte (pas de 5 m)
    const xs = ref.X, ys = ref.Y, minx = Math.min(...xs), miny = Math.min(...ys), xy = [], ll = [], ss = [], sec = [];
    for (let i = 0; i <= L; i += 5) { const idx = Math.min(i, L - 1), p = [xs[idx], ys[idx]]; xy.push([Math.round((p[0] - minx) * 10) / 10, Math.round((p[1] - miny) * 10) / 10]); const g = proj.inv(p[0], p[1]); ll.push([+g[0].toFixed(6), +g[1].toFixed(6)]); ss.push(i); const sc = sectors.find((s) => i >= s.start_m && i < s.end_m) || sectors[sectors.length - 1]; sec.push(sc.id); }
    out.ref = { xy, ll, s: ss, sec };
    return out;
  }

  /* ---------- exports ---------- */
  const q = (v) => { const s = String(v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const toCSV = (rows, cols) => [cols.join(",")].concat(rows.map((r) => cols.map((c) => q(r[c] === undefined || r[c] === null ? "" : (typeof r[c] === "number" ? +r[c].toFixed(3) : r[c]))).join(","))).join("\n");
  const lapsCSV = (D) => toCSV(D.laps, ["rider", "lap", "start_local", "duration_s", "power_avg_w", "abs_start", "abs_end"]);
  const isExcluded = (D, r) => { const k = r.rider + "|" + r.lap + "|" + r.sector, o = D.exclusions && D.exclusions[k]; return o === undefined || o === null ? !!r.excluded_default : !!o; };
  const sectorsCSV = (D) => toCSV(D.results.map((r) => ({ ...r, sub: (D.sectors.find((s) => s.id === r.sector) || {}).sub, excluded: isExcluded(D, r) ? 1 : 0, reasons: (r.reasons || []).join(" ; ") })), ["rider", "lap", "sector", "category", "sub", "duration_s", "length_m", "avg_speed_kmh", "power_avg_w", "power_peak_w", "lateral_max_m", "unc_s", "confidence", "reliability", "excluded", "reasons"]);

  return { ENGINE_VERSION, SCHEMA_VERSION, DEFAULTS, parseGPX, makeProjection, prepareTrack, posAt, headingAt, findCrossings, buildCircuit, withSectors, stripMeta, matchTrack, speedProfile, curvatureProfile, suggestSectors, computeRace, detectStart, startAtTime, startFromClick, lapsCSV, sectorsCSV, isExcluded, median, mean, slug, refArrays };
});
