// ---------- data renderers: the look is how the measurement is drawn ----------
const GOLD = '#d9b263';
const S = {
  1: { kind: 'area', ink: '#f6f1e6', dim: '#8e96a8', gold: '#e9c47a', fill: 'rgba(120,150,220,.28)', glow: 1, font: 'Raleway', lw: 1.4 },
  2: { kind: 'area', ink: '#ecebe6', dim: '#8a8a84', gold: '#d9b263', fill: 'rgba(236,235,230,.05)', glow: 0, font: 'JetBrains Mono', lw: 1, ruler: 1 },
  3: { kind: 'curtain', ink: '#ffffff', dim: 'rgba(255,255,255,.75)', gold: '#ffffff', fill: '', glow: 1, font: 'Outfit', lw: 1.6 },
  4: { kind: 'area', ink: '#1b2236', dim: '#7a7d8a', gold: '#a8833a', fill: 'rgba(27,34,54,.07)', glow: 0, font: 'Manrope', lw: 1.6, well: 1 },
  5: { kind: 'dots', ink: '#fbeedd', dim: '#c9a9a6', gold: '#f3c969', fill: '', glow: 1, font: 'Manrope', lw: 1.4, ramp: ['#5e2a6e', '#c2456b', '#ec8f3e'] },
  6: { kind: 'bars', ink: '#ffffff', dim: '#8c8c8c', gold: '#d9b263', fill: '', glow: 0, font: 'Inter', lw: 2 },
  7: { kind: 'ridge', ink: '#1c2550', dim: '#6b7088', gold: '#a8833a', fill: '#e6e3dc', glow: 0, font: 'Shippori Mincho', lw: 1 },
  8: { kind: 'rainbow', ink: '#f4f4fb', dim: '#9a9ab0', gold: '#ffe0a3', fill: '', glow: 1, font: 'Manrope', lw: 2 },
  9: { kind: 'area', ink: '#ffb066', dim: '#a98e7c', gold: '#fff0c8', fill: 'ember', glow: 1, font: 'Manrope', lw: 1.6 },
  10: { kind: 'waterfall', ink: '#eef0ff', dim: '#8d92b8', gold: '#e9c47a', fill: '', glow: 1, font: 'Space Grotesk', lw: 1.3 },
  11: { kind: 'caps', ink: '#2a1b3d', dim: '#6d5878', gold: '#e2603f', fill: 'rgba(42,27,61,.2)', glow: 0, font: 'Bricolage Grotesque', lw: 2 },
  12: { kind: 'area', ink: '#5eead4', dim: '#5b9c95', gold: '#d9b263', fill: 'rgba(94,234,212,.2)', glow: 1, font: 'JetBrains Mono', lw: 1.5, scope: 1 },
};
const F1 = 6.3, F2 = 10.2, F3 = 20.4;
const spec = (f) => .92 / Math.pow(f, .95) + .8 * Math.exp(-((f - F2) ** 2) / .8) + .6 * Math.exp(-((f - F1) ** 2) / .45) + .2 * Math.exp(-((f - F3) ** 2) / 2.6);
const lab = (c, st, t, x, y, col, al = 'left', size = 10, w = 500) => { c.font = `${w} ${size}px "${st.font}"`; c.fillStyle = col; c.textAlign = al; c.fillText(t, x, y); };
const cap = (c, st, t, x, y) => { c.save(); c.letterSpacing = '1.4px'; lab(c, st, t.toUpperCase(), x, y, st.dim, 'left', 9, 500); c.restore(); };
function withGlow(c, st, col, fn) { if (st.glow) { c.shadowColor = col; c.shadowBlur = 12; } fn(); c.shadowBlur = 0; }

function spectrum(c, d, x, y, w, h, o = {}) {
  const st = S[d], r = rng(77), full = o.full !== false;
  if (st.kind === 'polar') return polar(c, st, x + w / 2, y + h / 2 + 6, Math.min(w, h) / 2 - 6, full);
  const padT = full ? 40 : 14, base = y + h - (full ? 16 : 0), top = y + padT, H = base - top;
  const fx = (f) => x + (Math.log(f) / Math.log(40)) * w, fy = (f) => base - Math.min(1, spec(f)) * H;
  if (st.well) { c.save(); c.shadowColor = 'rgba(255,255,255,.9)'; c.shadowBlur = 16; c.shadowOffsetX = -6; c.shadowOffsetY = -6; c.fillStyle = '#e9e6e0'; rr(c, x - 10, y - 6, w + 20, h + 8, 22); c.fill(); c.shadowColor = 'rgba(150,138,118,.4)'; c.shadowOffsetX = 8; c.shadowOffsetY = 8; rr(c, x - 10, y - 6, w + 20, h + 8, 22); c.fill(); c.restore(); }
  const pts = []; for (let f = 1; f <= 40; f *= 1.01) pts.push([fx(f), base - Math.min(1, spec(f) + (r() - .5) * .02) * H]);
  const path = () => { c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(...p) : c.moveTo(...p)); };
  const near = (f, f0, tol) => Math.abs(Math.log(f / f0)) < tol;
  if (st.kind === 'area') {
    let g = c.createLinearGradient(0, top, 0, base);
    if (st.fill === 'ember') { g.addColorStop(0, 'rgba(255,170,90,.75)'); g.addColorStop(.5, 'rgba(232,80,42,.4)'); g.addColorStop(1, 'rgba(120,30,20,0)'); } else { g.addColorStop(0, st.fill); g.addColorStop(1, st.fill.replace(/[\d.]+\)$/, '0)')); }
    path(); c.lineTo(x + w, base); c.lineTo(x, base); c.fillStyle = g; c.fill();
    withGlow(c, st, st.ink, () => { path(); c.strokeStyle = st.ink; c.lineWidth = st.lw; c.lineJoin = 'round'; c.stroke(); });
  } else if (st.kind === 'rainbow') {
    const g = c.createLinearGradient(x, 0, x + w, 0); ['#7df9ff', '#8fb4ff', '#a78bfa', '#ff8ad4', '#ffd27d'].forEach((k, i) => g.addColorStop(i / 4, k));
    c.save(); path(); c.lineTo(x + w, base); c.lineTo(x, base); c.clip(); c.globalAlpha = .22; c.fillStyle = g; c.fillRect(x, top - 10, w, H + 10); const fade = c.createLinearGradient(0, top, 0, base); fade.addColorStop(0, 'rgba(8,8,13,0)'); fade.addColorStop(1, 'rgba(8,8,13,1)'); c.globalAlpha = 1; c.fillStyle = fade; c.fillRect(x, top - 10, w, H + 10); c.restore();
    c.shadowColor = '#a78bfa'; c.shadowBlur = 16; path(); c.strokeStyle = g; c.lineWidth = st.lw; c.lineJoin = 'round'; c.stroke(); c.shadowBlur = 0;
  } else if (st.kind === 'bars' || st.kind === 'caps' || st.kind === 'dots' || st.kind === 'curtain') {
    const n = st.kind === 'curtain' ? 52 : st.kind === 'dots' ? 34 : 39, bw = w / n;
    for (let i = 0; i < n; i++) { const f = Math.pow(40, (i + .5) / n), v = Math.min(1, spec(f)), bx = x + i * bw, hh = Math.max(3, v * H);
      const isG = near(f, F1, .06) || near(f, F2, .06), isO = near(f, F3, .05), col = isG ? st.gold : st.ink;
      if (st.kind === 'bars') { c.fillStyle = isG ? st.gold : isO ? '#fff' : i % 1 === 0 ? 'rgba(255,255,255,.34)' : ''; c.fillRect(bx + 1, base - hh, bw - 2, hh); }
      if (st.kind === 'caps') { c.fillStyle = isG ? st.gold : isO ? st.ink : st.fill; rr(c, bx + 1.2, base - hh, bw - 2.4, hh, (bw - 2.4) / 2); c.fill(); }
      if (st.kind === 'dots') { const rows = Math.round(H / bw), on = Math.round(v * rows); for (let k = 0; k < rows; k++) { const lit = k < on; c.fillStyle = lit ? (isG ? st.gold : rgba(mix(st.ramp, k / rows), .95)) : 'rgba(251,238,221,.07)'; if (lit && isG) { c.shadowColor = st.gold; c.shadowBlur = 8; } c.beginPath(); c.arc(bx + bw / 2, base - (k + .5) * bw, lit ? bw * .36 : bw * .16, 0, TAU); c.fill(); c.shadowBlur = 0; } }
      if (st.kind === 'curtain') { const hue = 170 + i / n * 150, g = c.createLinearGradient(0, base - hh - 20, 0, base); g.addColorStop(0, `hsla(${hue},100%,80%,0)`); g.addColorStop(.18, isG ? 'rgba(255,255,255,.98)' : `hsla(${hue},100%,78%,.9)`); g.addColorStop(1, `hsla(${hue},100%,60%,.05)`); c.fillStyle = g; c.fillRect(bx + .6, base - hh - 20, bw - 1.2, hh + 20); }
    }
    if (st.kind === 'curtain') { c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 1.4; c.shadowColor = '#fff'; c.shadowBlur = 10; path(); c.stroke(); c.shadowBlur = 0; }
  } else if (st.kind === 'ridge') {
    const rows = full ? 15 : 12, r2 = rng(5);
    for (let k = rows - 1; k >= 0; k--) { const yo = -k * (H * .042), sc = .62 + .1 * Math.sin(k * 1.3) + r2() * .08, a1 = .7 + r2() * .5, a2 = .6 + r2() * .6;
      c.beginPath(); c.moveTo(x, base + yo); for (let f = 1; f <= 40; f *= 1.012) { const v = .92 / Math.pow(f, .95) + a2 * .8 * Math.exp(-((f - F2 - (r2() - .5) * .02) ** 2) / .8) + a1 * .6 * Math.exp(-((f - F1) ** 2) / .45) + .2 * Math.exp(-((f - F3) ** 2) / 2.6); c.lineTo(fx(f), base + yo - Math.min(1.1, k === 0 ? spec(f) : v) * H * sc * (k === 0 ? 1 / sc * .66 : 1)); }
      c.lineTo(x + w, base + yo); c.closePath(); c.fillStyle = st.fill; c.fill(); c.strokeStyle = k === 0 ? st.ink : 'rgba(28,37,80,.55)'; c.lineWidth = k === 0 ? 1.6 : .8; c.stroke(); }
  } else if (st.kind === 'waterfall') {
    const rows = 46, cols = 104, ch = (H + padT - 30) / rows, cw = w / cols, r2 = rng(9), ramp = ['#0a0b24', '#2a2a8a', '#6a4cf0', '#b9a8ff', '#ffffff'], wy = y + 30;
    for (let k = 0; k < rows; k++) { const a1 = .5 + .6 * Math.max(0, Math.sin(k / 7 + 1)) + r2() * .15, a2 = .6 + .5 * Math.max(0, Math.sin(k / 9)) + r2() * .15, late = k / rows;
      for (let i = 0; i < cols; i++) { const f = Math.pow(40, (i + .5) / cols), v = .5 / Math.pow(f, .95) + a2 * (.4 + late * .6) * .8 * Math.exp(-((f - F2) ** 2) / .8) + a1 * (.3 + late * .7) * .6 * Math.exp(-((f - F1) ** 2) / .45) + .2 * Math.exp(-((f - F3) ** 2) / 2.6) + (r2() - .5) * .06; c.fillStyle = rgba(mix(ramp, Math.pow(Math.min(1, Math.max(0, v)), .8)), 1); c.fillRect(x + i * cw, wy + k * ch, cw + .5, ch + .5); } }
    c.strokeStyle = 'rgba(238,240,255,.25)'; c.lineWidth = 1; c.strokeRect(x + .5, wy + .5, w - 1, rows * ch);
    if (!full) { [F1, F2].forEach(f => { c.fillStyle = st.gold; c.beginPath(); c.moveTo(fx(f) - 4, wy - 2); c.lineTo(fx(f) + 4, wy - 2); c.lineTo(fx(f), wy + 5); c.fill(); }); bracket(c, st, fx(F1), fx(F2), y + 14, '× 1.62', st.gold, 1); }
    if (full) { [F1, F2].forEach(f => { c.fillStyle = st.gold; c.beginPath(); c.moveTo(fx(f) - 4, wy - 2); c.lineTo(fx(f) + 4, wy - 2); c.lineTo(fx(f), wy + 5); c.fill(); c.strokeStyle = 'rgba(233,196,122,.5)'; c.setLineDash([2, 3]); c.beginPath(); c.moveTo(fx(f) + .5, wy + 6); c.lineTo(fx(f) + .5, wy + rows * ch); c.stroke(); c.setLineDash([]); });
      c.fillStyle = st.ink; c.beginPath(); c.moveTo(fx(F3) - 3, wy - 2); c.lineTo(fx(F3) + 3, wy - 2); c.lineTo(fx(F3), wy + 4); c.fill();
      bracket(c, st, fx(F1), fx(F2), y + 14, '× 1.62', st.gold, 1); bracket(c, st, fx(F2), fx(F3), y + 14, '× 2.00', st.dim, 0); lab(c, st, 'now', x + w - 2, wy + rows * ch - 5, st.ink, 'right', 9); axis(c, st, fx, base, x, w); }
    return;
  }
  if (st.ruler) { c.strokeStyle = 'rgba(236,235,230,.5)'; c.lineWidth = 1; c.beginPath(); c.moveTo(x, base + .5); c.lineTo(x + w, base + .5); for (let f = 1; f <= 40; f += f < 10 ? 1 : f < 20 ? 2 : 5) { c.moveTo(fx(f) + .5, base); c.lineTo(fx(f) + .5, base - ([2, 4, 8, 16, 32].includes(f) ? 7 : 3)); } c.stroke(); }
  if (st.scope) { c.strokeStyle = 'rgba(94,234,212,.3)'; c.lineWidth = 1; c.beginPath(); c.moveTo(x, base + .5); c.lineTo(x + w, base + .5); c.stroke(); }
  // peak markers: the golden ratio pair lit, the octave pair shown beside it
  const mk = (f, col, toY) => { c.strokeStyle = col; c.lineWidth = 1; c.setLineDash([2, 3]); c.beginPath(); c.moveTo(fx(f) + .5, fy(f) - 5); c.lineTo(fx(f) + .5, toY); c.stroke(); c.setLineDash([]); withGlow(c, st, col, () => { c.fillStyle = col; c.beginPath(); c.arc(fx(f), fy(f), 3, 0, TAU); c.fill(); }); };
  if (full) { const by = y + 14, by2 = y + 14; mk(F1, st.gold, by + 4); mk(F2, st.gold, by + 4); mk(F3, st.dim, by2 + 4);
    bracket(c, st, fx(F1), fx(F2), by, '× 1.62', st.gold, 1); bracket(c, st, fx(F2), fx(F3), by2, '× 2.00', st.dim, 0);
    lab(c, st, '6.3', fx(F1) - 6, fy(F1) - 2, st.gold, 'right', 10, 500); lab(c, st, '10.2 Hz', fx(F2) + 7, fy(F2) + 2, st.gold, 'left', 10, 500);
    axis(c, st, fx, base, x, w);
  } else { withGlow(c, st, st.gold, () => [F1, F2].forEach(f => { c.fillStyle = st.gold; c.beginPath(); c.arc(fx(f), fy(f), 3.5, 0, TAU); c.fill(); })); bracket(c, st, fx(F1), fx(F2), y + 2, '× 1.62', st.gold, 1); c.strokeStyle = st.gold; c.setLineDash([2, 3]); [F1, F2].forEach(f => { c.beginPath(); c.moveTo(fx(f) + .5, fy(f) - 6); c.lineTo(fx(f) + .5, y + 6); c.stroke(); }); c.setLineDash([]); }
}
function rr(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }
function bracket(c, st, x1, x2, y, t, col, lit) { c.strokeStyle = col; c.lineWidth = lit ? 1.4 : 1; withGlow(c, lit ? st : { glow: 0 }, col, () => { c.beginPath(); c.moveTo(x1 + .5, y + 4); c.lineTo(x1 + .5, y); c.lineTo(x2 + .5, y); c.lineTo(x2 + .5, y + 4); c.stroke(); }); lab(c, st, t, (x1 + x2) / 2, y - 5, col, 'center', lit ? 11 : 10, lit ? 600 : 500); }
function axis(c, st, fx, base, x, w) { [2, 4, 8, 16, 32].forEach(f => { lab(c, st, f, fx(f), base + 13, st.dim, 'center', 9, 400); }); lab(c, st, 'Hz', x + w, base + 13, st.dim, 'right', 9, 400); }
function polar(c, st, cx, cy, R, full) {
  const r0 = R * .34, A = (f) => -Math.PI / 2 + (Math.log(f) / Math.log(40)) * TAU * .86 + .22, rad = (v) => r0 + Math.min(1, v) * (R - r0 - 14), r = rng(3);
  c.strokeStyle = 'rgba(236,235,230,.16)'; c.lineWidth = 1; [r0, (r0 + R - 14) / 2, R - 14].forEach(q => { c.beginPath(); c.arc(cx, cy, q, 0, TAU); c.stroke(); });
  [2, 4, 8, 16, 32].forEach(f => { const a = A(f); c.strokeStyle = 'rgba(236,235,230,.4)'; c.beginPath(); c.moveTo(cx + Math.cos(a) * (R - 14), cy + Math.sin(a) * (R - 14)); c.lineTo(cx + Math.cos(a) * (R - 8), cy + Math.sin(a) * (R - 8)); c.stroke(); if (full) lab(c, st, f, cx + Math.cos(a) * (R + 1), cy + Math.sin(a) * (R + 1) + 3, st.dim, 'center', 9, 400); });
  c.beginPath(); for (let f = 1; f <= 40; f *= 1.008) { const a = A(f), q = rad(spec(f) + (r() - .5) * .02); c.lineTo(cx + Math.cos(a) * q, cy + Math.sin(a) * q); } for (let f = 40; f >= 1; f /= 1.03) { const a = A(f); c.lineTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); } c.closePath(); c.fillStyle = 'rgba(236,235,230,.1)'; c.fill();
  c.beginPath(); for (let f = 1; f <= 40; f *= 1.008) { const a = A(f), q = rad(spec(f) + (r() - .5) * .02); c.lineTo(cx + Math.cos(a) * q, cy + Math.sin(a) * q); } c.strokeStyle = st.ink; c.lineWidth = 1.2; c.stroke();
  const spoke = (f, col, w) => { const a = A(f); c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); c.lineTo(cx + Math.cos(a) * rad(spec(f)), cy + Math.sin(a) * rad(spec(f))); c.stroke(); c.fillStyle = col; c.beginPath(); c.arc(cx + Math.cos(a) * rad(spec(f)), cy + Math.sin(a) * rad(spec(f)), 2.6, 0, TAU); c.fill(); };
  c.shadowColor = st.gold; c.shadowBlur = 12; spoke(F1, st.gold, 1.6); spoke(F2, st.gold, 1.6); c.beginPath(); c.arc(cx, cy, r0 - 7, A(F1), A(F2)); c.strokeStyle = st.gold; c.lineWidth = 2; c.stroke(); c.shadowBlur = 0;
  spoke(F3, st.dim, 1); c.beginPath(); c.arc(cx, cy, r0 - 13, A(F2), A(F3)); c.strokeStyle = st.dim; c.lineWidth = 1; c.stroke();
  if (full) { lab(c, st, '× 1.62', cx, cy - 1, st.gold, 'center', 12, 400); lab(c, st, '× 2.00', cx, cy + 13, st.dim, 'center', 9, 400); const a = A(F2); lab(c, st, '10.2', cx + Math.cos(a) * (rad(spec(F2)) + 14), cy + Math.sin(a) * (rad(spec(F2)) + 14) + 3, st.gold, 'center', 9, 400); const b = A(F1); lab(c, st, '6.3', cx + Math.cos(b) * (rad(spec(F1)) + 13), cy + Math.sin(b) * (rad(spec(F1)) + 13) + 3, st.gold, 'center', 9, 400); }
  else { c.fillStyle = st.gold; c.beginPath(); c.arc(cx, cy, 4, 0, TAU); c.fill(); }
}
function eeg(c, d, x, y, w, rowH, names, q, title) {
  const st = S[d]; if (title) cap(c, st, title, x, y - 8);
  names.forEach((nm, k) => { const cy = y + rowH * (k + .5), ok = q[k], r = rng(40 + k), x0 = x + (names[0].length > 4 ? 64 : 38), x1 = x + w - 14; lab(c, st, nm, x, cy + 3, ok ? st.ink : st.dim, 'left', 10, 500);
    c.beginPath(); let drift = 0; for (let px = x0; px <= x1; px += 1) { const t = (px - x0) / (x1 - x0) * 2.2; let v; if (ok) v = (.55 + .15 * Math.sin(t * 2 + k)) * Math.sin(TAU * F2 * t + k * 1.3) * (.6 + .4 * Math.sin(t * 2.6 + k)) + .42 * Math.sin(TAU * F1 * t + k * 2.1) + .25 * (r() - .5) + .12 * Math.sin(TAU * 21 * t + k); else { drift += (r() - .5) * .5; drift *= .97; v = drift + (r() - .5) * 1.5; } c.lineTo(px, cy - v * rowH * .3); }
    c.strokeStyle = ok ? st.ink : st.dim; c.globalAlpha = ok ? .95 : .5; c.lineWidth = d === 6 ? 1.3 : 1; c.lineJoin = 'round'; withGlow(c, ok ? st : { glow: 0 }, st.ink, () => c.stroke()); c.globalAlpha = 1;
    c.beginPath(); c.arc(x + w - 3, cy, 3, 0, TAU); if (ok) { c.fillStyle = d === 12 ? st.ink : st.gold; c.fill(); } else { c.strokeStyle = st.dim; c.lineWidth = 1.2; c.stroke(); } });
}
function series(seed, n, lo, hi, sm = .9) { const r = rng(seed), out = []; let v = (lo + hi) / 2, t = v; for (let i = 0; i < n; i++) { if (i % 9 === 0) t = lo + r() * (hi - lo); v = v * sm + t * (1 - sm) + (r() - .5) * (hi - lo) * .04; out.push(v); } return out; }
function bands(c, d, x, y, w, h) {
  const st = S[d]; cap(c, st, 'Band power · 4 min', x, y - 8);
  const defs = [['delta', 31, .5, .75, 0], ['theta', 32, .42, .7, 1], ['alpha', 33, .5, .98, 2], ['beta', 34, .18, .4, 0], ['gamma', 35, .05, .2, 0]], n = 120, pw = w - 34;
  defs.forEach(([nm, sd, lo, hi, hl]) => { const s = series(sd, n, lo, hi); if (hl) for (let i = 70; i < n; i++) s[i] = Math.min(1, s[i] + (i - 70) / 50 * .12);
    c.beginPath(); s.forEach((v, i) => c.lineTo(x + i / (n - 1) * pw, y + h - v * h)); c.strokeStyle = hl ? st.gold : st.dim; c.globalAlpha = hl ? 1 : .6; c.lineWidth = hl === 2 ? 1.8 : hl ? 1.3 : .9; withGlow(c, hl === 2 ? st : { glow: 0 }, st.gold, () => c.stroke()); c.globalAlpha = 1;
    if (hl) lab(c, st, nm, x + w, y + h - s[n - 1] * h + 3, st.gold, 'right', 9, 500); });
}
function timeline(c, d, x, y, w, h) {
  const st = S[d], n = 140, g = series(51, n, .2, .95, .88), o = series(52, n, .15, .55, .9), ch = .33, Y = (v) => y + h - v * h;
  for (let i = 60; i < 118; i++) g[i] = Math.max(g[i], .62 + .1 * Math.sin(i / 6));
  c.strokeStyle = st.dim; c.globalAlpha = .7; c.setLineDash([3, 4]); c.lineWidth = 1; c.beginPath(); c.moveTo(x, Y(ch) + .5); c.lineTo(x + w, Y(ch) + .5); c.stroke(); c.setLineDash([]); c.globalAlpha = 1; lab(c, st, 'chance', x + w, Y(ch) + 12, st.dim, 'right', 9, 400);
  c.beginPath(); o.forEach((v, i) => c.lineTo(x + i / (n - 1) * w, Y(v))); c.strokeStyle = st.ink; c.globalAlpha = .45; c.lineWidth = 1; c.stroke(); c.globalAlpha = 1;
  c.save(); c.beginPath(); c.rect(x, y - 4, w, Y(ch) - y + 4); c.clip(); c.beginPath(); c.moveTo(x, Y(ch)); g.forEach((v, i) => c.lineTo(x + i / (n - 1) * w, Y(v))); c.lineTo(x + w, Y(ch)); const gr = c.createLinearGradient(0, y, 0, Y(ch)); const k = hex(st.gold.length === 7 ? st.gold : '#d9b263'); gr.addColorStop(0, rgba(k, .42)); gr.addColorStop(1, rgba(k, 0)); c.fillStyle = gr; c.fill(); c.restore();
  c.beginPath(); g.forEach((v, i) => c.lineTo(x + i / (n - 1) * w, Y(v))); c.strokeStyle = st.gold; c.lineWidth = 1.8; c.lineJoin = 'round'; withGlow(c, st, st.gold, () => c.stroke());
  lab(c, st, 'golden ratio', x, y + 2, st.gold, 'left', 9, 500); lab(c, st, 'octave', x + c.measureText('golden ratio').width + 14, y + 2, st.dim, 'left', 9, 500);
  ['0', '4', '8', '12 min'].forEach((t, i) => lab(c, st, t, x + i / 3 * w, y + h + 14, st.dim, i === 3 ? 'right' : i ? 'center' : 'left', 9, 400));
}
function bare(d, c) {
  if (d === 2) { c.fillStyle = '#060606'; c.fillRect(0, 0, 360, 780); const r0 = rng(7); for (let i = 0; i < 110; i++) { c.fillStyle = `rgba(236,235,230,${.1 + r0() * .3})`; c.fillRect(r0() * 360, r0() * 780, .8, .8); } }
  else if (d === 5) vgrad(c, [[0, '#120a1e'], [.55, '#241029'], [1, '#4a1d2e']]);
  else if (d === 1) { vgrad(c, [[0, '#0e172b'], [1, '#070b15']]); glow(c, 180, 190, 300, '#27407a', .35); }
  else if (d === 10) { c.fillStyle = '#05060f'; c.fillRect(0, 0, 360, 780); glow(c, 180, 200, 320, '#3a2a9a', .3); }
  else P[d](c, 'connect');
}
function panel(c, y, h) { c.fillStyle = 'rgba(10,12,56,.36)'; rr(c, 12, y, 336, h, 22); c.fill(); c.strokeStyle = 'rgba(255,255,255,.16)'; c.lineWidth = 1; c.stroke(); }
function paint(d, s, c) {
  if (s === 'calm') return P[d](c, 'live');
  bare(d, c); const st = S[d];
  if (s === 'hello') { if (d === 3) panel(c, 126, 214); spectrum(c, d, 24, 138, 312, 190, { full: false }); }
  if (s === 'connect') { if (d === 3) panel(c, 338, 128); eeg(c, d, 24, 350, 312, 26, ['Left ear', 'Left brow', 'Right brow', 'Right ear'], [1, 1, 1, 0]); }
  if (s === 'live') { if (d === 3) { panel(c, 94, 216); panel(c, 432, 242); } spectrum(c, d, 24, 100, 312, 200); eeg(c, d, 24, 456, 312, 25, ['TP9', 'AF7', 'AF8', 'TP10'], [1, 1, 1, 1], 'Brainwaves · live'); bands(c, d, 24, 592, 312, 70); }
  if (s === 'home') { if (d === 3) panel(c, 214, 236); cap(c, st, 'Last session · alignment', 24, 232); timeline(c, d, 24, 252, 312, 164); cap(c, st, 'This week · minutes in golden', 24, 572); }
}
