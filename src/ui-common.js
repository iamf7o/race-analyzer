/*! Cyclocross Analyzer — éléments d'interface partagés (graphiques SVG, infobulle, fond de carte). Sans dépendance. */
(function (root) {
  "use strict";
  const U = {};
  U.PALETTE = ["#e8590c", "#1c7ed6", "#2f9e44", "#9c36b5", "#d6336c", "#0c8599", "#f08c00", "#5c7cfa", "#74b816", "#495057"];
  U.CAT = { roulant: "#4c9be8", technique: "#d9534f", sable: "#e6a817" };
  U.catOf = (s) => (s.sub === "sable" ? "sable" : s.category);
  U.esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  U.mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  U.median = (a) => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
  U.std = (a) => { if (a.length < 2) return NaN; const m = U.mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
  U.fmt = (t, d = 1) => { if (!isFinite(t)) return "–"; const s = Math.abs(t), m = Math.floor(s / 60), r = (s - m * 60).toFixed(d).padStart(d ? d + 3 : 2, "0"); return (t < 0 ? "−" : "") + (m ? m + ":" + r : s.toFixed(d) + " s"); };
  U.fs1 = (t) => (t >= 0 ? "+" : "−") + Math.abs(t).toFixed(1) + " s";
  U.hms = (epoch, tzMin) => new Date((epoch + tzMin * 60) * 1000).toISOString().substr(11, 8);
  U.smooth = (a, k = 1) => a.map((_, i) => { let s = 0, n = 0; for (let j = i - k; j <= i + k; j++) if (a[j] != null && isFinite(a[j])) { s += a[j]; n++; } return n ? s / n : NaN; });
  U.lerpColor = (stops, t) => { t = Math.max(0, Math.min(1, t)); const k = t * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(k)), f = k - i, a = stops[i], b = stops[i + 1]; return "rgb(" + a.map((v, j) => Math.round(v + (b[j] - v) * f)).join(",") + ")"; };

  /* ---- infobulle ---- */
  function tipEl() { let t = document.getElementById("tip"); if (!t) { t = document.createElement("div"); t.id = "tip"; document.body.appendChild(t); } return t; }
  U.showTip = (html, e) => { const tip = tipEl(); tip.innerHTML = html; tip.style.display = "block"; const w = tip.offsetWidth, h = tip.offsetHeight; let x = e.clientX + 14, y = e.clientY + 14; if (x + w > innerWidth - 6) x = e.clientX - w - 14; if (y + h > innerHeight - 6) y = e.clientY - h - 14; tip.style.left = x + "px"; tip.style.top = y + "px"; };
  U.hideTip = () => { tipEl().style.display = "none"; };

  /* ---- graphiques ---- */
  let chartId = 0; const CHARTS = {};
  U.niceTicks = (a, b, n = 5) => { const span = b - a, step0 = span / n, p = Math.pow(10, Math.floor(Math.log10(step0))), f = step0 / p, step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p, out = []; for (let v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) out.push(+v.toFixed(10)); return out; };
  U.lineChart = function (o) {
    const id = "c" + chartId++, W = 760, H = o.h || 270, m = { l: 54, r: 14, t: 24, b: 36 };
    const sx = (x) => m.l + (x - o.xmin) / (o.xmax - o.xmin) * (W - m.l - m.r), sy = (y) => H - m.b - (y - o.ymin) / (o.ymax - o.ymin) * (H - m.t - m.b);
    let g = "";
    (o.bands || []).forEach((b) => { g += `<rect x="${sx(b.x0)}" y="${m.t}" width="${Math.max(1, sx(b.x1) - sx(b.x0))}" height="${H - m.t - m.b}" fill="${b.color}" opacity="${b.sel ? .28 : .1}"/>`; if (b.label) g += `<text x="${(sx(b.x0) + sx(b.x1)) / 2}" y="${m.t + 10}" text-anchor="middle" style="font-weight:${b.sel ? 700 : 400}">${b.label}</text>`; });
    U.niceTicks(o.ymin, o.ymax).forEach((v) => { g += `<line class="gridl" x1="${m.l}" x2="${W - m.r}" y1="${sy(v)}" y2="${sy(v)}"/><text x="${m.l - 6}" y="${sy(v) + 4}" text-anchor="end">${o.yfmt ? o.yfmt(v) : v}</text>`; });
    (o.xticks || U.niceTicks(o.xmin, o.xmax)).forEach((v) => { g += `<text x="${sx(v)}" y="${H - m.b + 15}" text-anchor="middle">${o.xfmt ? o.xfmt(v) : v}</text>`; });
    if (o.ymin < 0 && o.ymax > 0) g += `<line class="axis" x1="${m.l}" x2="${W - m.r}" y1="${sy(0)}" y2="${sy(0)}" style="stroke:var(--muted)"/>`;
    g += `<line class="axis" x1="${m.l}" x2="${W - m.r}" y1="${H - m.b}" y2="${H - m.b}"/>`;
    o.series.forEach((s) => {
      const pts = s.pts.filter((p) => p[1] != null && isFinite(p[1]));
      g += `<polyline fill="none" stroke="${s.color}" stroke-width="${s.w || 2}" ${s.dash ? 'stroke-dasharray="' + s.dash + '"' : ""} points="${pts.map((p) => sx(p[0]).toFixed(1) + "," + sy(p[1]).toFixed(1)).join(" ")}"/>`;
      if (s.markers) pts.forEach((p) => { const hol = s.hollow && s.hollow(p[0]); g += `<circle ${s.click ? "data-act='go' data-go='" + U.esc(JSON.stringify(s.click(p[0]))) + "'" : ""} cx="${sx(p[0]).toFixed(1)}" cy="${sy(p[1]).toFixed(1)}" r="${s.click ? 5 : 3.5}" fill="${hol ? "var(--card)" : s.color}" stroke="${s.color}" stroke-width="2" style="${s.click ? "cursor:pointer" : ""}"/>`; });
    });
    if (o.ylabel) g += `<text x="${m.l}" y="12" style="font-size:11px">${o.ylabel}</text>`;
    g += `<line id="${id}g" y1="${m.t}" y2="${H - m.b}" stroke="var(--muted)" stroke-dasharray="3 3" style="display:none"/>`;
    (o.marks || []).forEach((k) => { g += `<line x1="${sx(k.x)}" x2="${sx(k.x)}" y1="${m.t}" y2="${H - m.b}" stroke="${k.color || "#c2255c"}" stroke-width="1.5" ${k.dash ? 'stroke-dasharray="4 3"' : ""}/>`; });
    CHARTS[id] = { o, sx, m, W, H };
    return `<svg id="${id}" data-chart="${id}" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${U.esc(o.aria || "graphique")}">${g}</svg>`;
  };
  U.barChart = function (o) {
    const W = 760, H = o.h || 260, m = { l: 54, r: 14, t: 24, b: 40 };
    const all = o.groups.flatMap((g) => g.bars.map((b) => b.v)).filter(isFinite), ymin = Math.min(0, ...all) * 1.15, ymax = Math.max(0.5, ...all) * 1.15;
    const sy = (y) => H - m.b - (y - ymin) / (ymax - ymin) * (H - m.t - m.b); let g = "";
    U.niceTicks(ymin, ymax).forEach((v) => { g += `<line class="gridl" x1="${m.l}" x2="${W - m.r}" y1="${sy(v)}" y2="${sy(v)}"/><text x="${m.l - 6}" y="${sy(v) + 4}" text-anchor="end">${v}</text>`; });
    const gw = (W - m.l - m.r) / o.groups.length;
    o.groups.forEach((gr, i) => {
      const n = gr.bars.length, bw = Math.min(26, gw * .8 / n), x0 = m.l + gw * i + gw / 2 - bw * n / 2;
      gr.bars.forEach((b, j) => { if (!isFinite(b.v)) return; const y1 = sy(Math.max(0, b.v)), y2 = sy(Math.min(0, b.v)); g += `<rect data-tip="${U.esc(b.tip)}" ${gr.go ? "data-act='go' data-go='" + U.esc(JSON.stringify(gr.go(b))) + "'" : ""} x="${x0 + j * bw}" y="${y1}" width="${bw - 2}" height="${Math.max(1, y2 - y1)}" fill="${b.color}" rx="2" style="cursor:pointer"/>`; });
      g += `<text x="${m.l + gw * i + gw / 2}" y="${H - m.b + 15}" text-anchor="middle">${gr.label}</text>`;
      if (gr.sub) g += `<text x="${m.l + gw * i + gw / 2}" y="${H - m.b + 28}" text-anchor="middle" style="font-size:10px">${gr.sub}</text>`;
    });
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${sy(0)}" y2="${sy(0)}" style="stroke:var(--muted)"/>`;
    if (o.ylabel) g += `<text x="${m.l}" y="12">${o.ylabel}</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" width="100%">${g}</svg>`;
  };
  U.wireCharts = function (rootEl) {
    rootEl.querySelectorAll("svg[data-chart]").forEach((svg) => {
      const c = CHARTS[svg.dataset.chart]; if (!c || !c.o.tip) return; const guide = svg.querySelector("#" + svg.id + "g");
      svg.addEventListener("mousemove", (e) => {
        const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * c.W, x = c.o.xmin + (px - c.m.l) / (c.W - c.m.l - c.m.r) * (c.o.xmax - c.o.xmin);
        let best = c.o.xs[0]; c.o.xs.forEach((v) => { if (Math.abs(v - x) < Math.abs(best - x)) best = v; });
        guide.setAttribute("x1", c.sx(best)); guide.setAttribute("x2", c.sx(best)); guide.style.display = ""; U.showTip(c.o.tip(best), e);
      });
      svg.addEventListener("mouseleave", () => { guide.style.display = "none"; U.hideTip(); });
    });
  };

  /* ---- fond de carte OpenStreetMap (tuiles raster, nécessite internet ; invisible si hors ligne) ----
   * toSVG(lat, lon) -> [X, Y] en coordonnées du SVG ; bbox = {minLat, maxLat, minLon, maxLon} */
  U.base = "sat"; // "sat" (Esri World Imagery) | "plan" (CARTO Voyager) ; OSM refuse les pages ouvertes en file://
  U.baseAttr = () => (U.base === "plan" ? "© OpenStreetMap, © CARTO" : "Imagerie © Esri, Maxar, Earthstar Geographics");
  U.baseSelect = () => `<select data-act="base" title="Type de fond de carte"><option value="sat"${U.base === "sat" ? " selected" : ""}>satellite</option><option value="plan"${U.base === "plan" ? " selected" : ""}>plan</option></select>`;
  U.tileURL = (z, x, y) => U.base === "plan" ? `https://a.basemaps.cartocdn.com/rastertiles/voyager/${z}/${x}/${y}.png` : `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
  U.tilesSVG = function (toSVG, bbox) {
    const tx = (lon, z) => (lon + 180) / 360 * Math.pow(2, z), ty = (lat, z) => (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * Math.pow(2, z);
    const lonOf = (x, z) => x / Math.pow(2, z) * 360 - 180, latOf = (y, z) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / Math.pow(2, z)))) * 180 / Math.PI;
    let z = U.base === "sat" ? 19 : 18; for (; z > 12; z--) { const nx = Math.floor(tx(bbox.maxLon, z)) - Math.floor(tx(bbox.minLon, z)) + 1, ny = Math.floor(ty(bbox.minLat, z)) - Math.floor(ty(bbox.maxLat, z)) + 1; if (nx * ny <= 48) break; }
    let out = ""; const x0 = Math.floor(tx(bbox.minLon, z)), x1 = Math.floor(tx(bbox.maxLon, z)), y0 = Math.floor(ty(bbox.maxLat, z)), y1 = Math.floor(ty(bbox.minLat, z));
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const nw = toSVG(latOf(y, z), lonOf(x, z)), se = toSVG(latOf(y + 1, z), lonOf(x + 1, z));
      out += `<image draggable="false" pointer-events="none" href="${U.tileURL(z, x, y)}" onerror="this.style.display='none'" referrerpolicy="no-referrer" x="${nw[0].toFixed(1)}" y="${nw[1].toFixed(1)}" width="${(se[0] - nw[0] + 0.6).toFixed(1)}" height="${(se[1] - nw[1] + 0.6).toFixed(1)}" preserveAspectRatio="none" opacity="1"/>`;
    }
    return out;
  };
  // zoom (molette, boutons) et déplacement (glisser) d'une carte SVG ; `view` conserve le cadrage entre deux rendus
  U.PAN_MARGIN = 0.3;
  U.zoomCtl = '<div class="zoomctl"><button type="button" data-zoom="in" title="Zoom avant">+</button><button type="button" data-zoom="out" title="Zoom arrière">−</button><button type="button" data-zoom="reset" title="Vue d\'ensemble">⤢</button><span class="panpad"><button type="button" data-pan="u" title="Haut">▲</button><button type="button" data-pan="l" title="Gauche">◀</button><button type="button" data-pan="r" title="Droite">▶</button><button type="button" data-pan="d" title="Bas">▼</button></span></div>';
  U.attachZoom = function (svg, view) {
    if (!svg || !svg.viewBox || !svg.viewBox.baseVal) return;
    const vb = svg.viewBox.baseVal, W = vb.width, H = vb.height; if (!view.w) Object.assign(view, { x: 0, y: 0, w: W, h: H });
    const M = U.PAN_MARGIN * W;   // on peut sortir du cadre de 30 % de la largeur de la trace, même au zoom minimal
    const clamp = () => { view.x = Math.min(Math.max(-M, view.x), W - view.w + M); view.y = Math.min(Math.max(-M, view.y), H - view.h + M); };
    const apply = () => {
      clamp(); svg.setAttribute("viewBox", view.x + " " + view.y + " " + view.w + " " + view.h);
      // pastilles, traits, flèches et textes gardent à peu près la même taille À L'ÉCRAN quand on zoome (sinon ils grossissent avec la carte)
      const f = Math.max(view.w / W, 0.12); svg.dataset.k = f;
      svg.querySelectorAll("[data-sw]").forEach((e) => e.setAttribute("stroke-width", (+e.dataset.sw * f).toFixed(2)));
      svg.querySelectorAll("[data-r]").forEach((e) => e.setAttribute("r", (+e.dataset.r * f).toFixed(2)));
      svg.querySelectorAll("[data-fs]").forEach((e) => (e.style.fontSize = (+e.dataset.fs * f).toFixed(2) + "px"));
      svg.querySelectorAll("[data-zs]").forEach((e) => { const [x, y, a] = e.dataset.zs.split(",").map(Number); e.setAttribute("transform", `translate(${x},${y}) rotate(${a || 0}) scale(${f})`); });
    };
    const zoomAt = (fx, fy, f) => { const nw = Math.min(W, Math.max(W / 16, view.w * f)), nh = nw * H / W; view.x += (view.w - nw) * fx; view.y += (view.h - nh) * fy; view.w = nw; view.h = nh; apply(); };
    apply();
    svg.addEventListener("wheel", (e) => { e.preventDefault(); const r = svg.getBoundingClientRect(); zoomAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, e.deltaY < 0 ? 0.8 : 1.25); }, { passive: false });
    let drag = null;
    svg.style.userSelect = "none"; svg.style.webkitUserSelect = "none"; svg.style.touchAction = "none";
    svg.addEventListener("dragstart", (e) => e.preventDefault());          // pas de « glisser-déposer d'image » du navigateur sur les tuiles
    svg.addEventListener("pointerdown", (e) => { if (e.button !== 0) return; drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }; try { svg.setPointerCapture(e.pointerId); } catch (_) {} });
    svg.addEventListener("pointermove", (e) => { if (!drag) return; const r = svg.getBoundingClientRect(), dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (!drag.moved && Math.hypot(dx, dy) < 5) return; drag.moved = true; view.x = drag.vx - dx * view.w / r.width; view.y = drag.vy - dy * view.h / r.height; apply(); if (U.hideTip) U.hideTip(); });
    const end = () => { if (drag && drag.moved) { svg.__dragged = true; setTimeout(() => (svg.__dragged = false), 60); } drag = null; };
    svg.addEventListener("pointerup", end); svg.addEventListener("pointercancel", end); svg.addEventListener("lostpointercapture", end);
    svg.addEventListener("click", (e) => { if (svg.__dragged) { svg.__dragged = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
    if (svg.parentNode) svg.parentNode.querySelectorAll("[data-zoom]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); if (b.dataset.zoom === "reset") { Object.assign(view, { x: 0, y: 0, w: W, h: H }); apply(); } else zoomAt(0.5, 0.5, b.dataset.zoom === "in" ? 0.6 : 1 / 0.6); }));
    if (svg.parentNode) svg.parentNode.querySelectorAll("[data-pan]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const k = b.dataset.pan; view.x += (k === "l" ? -1 : k === "r" ? 1 : 0) * view.w * 0.25; view.y += (k === "u" ? -1 : k === "d" ? 1 : 0) * view.h * 0.25; apply(); }));
  };
  root.CXUI = U;
})(typeof window !== "undefined" ? window : globalThis);
