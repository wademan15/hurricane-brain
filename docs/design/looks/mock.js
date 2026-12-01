const PHI = 1.618033988749895, TAU = Math.PI * 2;
const rng = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const gauss = (r) => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(TAU * r());
const lerp = (a, b, t) => a + (b - a) * t;
const hex = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (stops, t) => { t = Math.max(0, Math.min(1, t)) * (stops.length - 1); const i = Math.min(stops.length - 2, Math.floor(t)), f = t - i, a = hex(stops[i]), b = hex(stops[i + 1]); return a.map((v, k) => Math.round(lerp(v, b[k], f))); };
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
function glow(c, x, y, r, col, a) { const g = c.createRadialGradient(x, y, 0, x, y, r); const k = typeof col === 'string' ? hex(col) : col; g.addColorStop(0, rgba(k, a)); g.addColorStop(1, rgba(k, 0)); c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2); }
function vgrad(c, stops, H = 780) { const g = c.createLinearGradient(0, 0, 0, H); stops.forEach(([p, col]) => g.addColorStop(p, col)); c.fillStyle = g; c.fillRect(0, 0, 360, H); }
function grain(c, seed, a, col = '255,255,255') { const r = rng(seed); for (let i = 0; i < 9000; i++) { c.fillStyle = `rgba(${col},${a * r()})`; c.fillRect(r() * 360, r() * 780, 1, 1); } }

const I = {
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r=".6" fill="currentColor"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M14.5 5.5 8 12l6.5 6.5"/></svg>',
  sound: '<svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4Z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2.5"/></svg>',
  home: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/></svg>',
  wave: '<svg viewBox="0 0 24 24"><path d="M2.5 12c2.2 0 2.2-6 4.4-6s2.2 12 4.4 12 2.2-9 4.4-9 2.200 3 5.800 3"/></svg>',
  chart: '<svg viewBox="0 0 24 24"><path d="M5 19v-6M12 19V5M19 19v-9"/></svg>',
  me: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5c1-3.6 3.8-5 7-5s6 1.400 7 5"/></svg>',
};
const ic = (n, c = '') => `<span class="ic ${c}">${I[n]}</span>`;
const wm = (c = '') => `<svg class="wm ${c}"><use href="#wm"/></svg>`;

// Headband seen from the front and slightly above: a slim halo open at the back, ear pieces dropping behind the ears, three forehead sensors and two ear sensors.
function headset(o, id) {
  const pads = o.pads || [1, 1, 1, 0];
  const lit = (on) => on ? o.lit : o.dim;
  const gl = (on) => on && o.glow !== false ? `filter="url(#g${id})"` : '';
  const band = o.line
    ? `<path d="M52 92C52 40 108 22 160 22s108 18 108 70" fill="none" stroke="${o.b1}" stroke-width="1.2" opacity=".55"/>
       <path d="M46 96c0 46 50 78 114 78s114-32 114-78" fill="none" stroke="${o.b1}" stroke-width="1.2"/>
       <path d="M40 98c0 52 54 86 120 86s120-34 120-86" fill="none" stroke="${o.b1}" stroke-width="1.2"/>
       <path d="M40 98c0-5 6-5 6-2M280 98c0-5-6-5-6-2" fill="none" stroke="${o.b1}" stroke-width="1.2"/>`
    : `<ellipse cx="160" cy="206" rx="104" ry="9" fill="${o.shadow || 'rgba(0,0,0,.35)'}" filter="url(#b${id})"/>
       <path d="M52 92C52 40 108 22 160 22s108 18 108 70" fill="none" stroke="url(#bk${id})" stroke-width="5" stroke-linecap="round"/>
       <path d="M43 97c0 49 52 82 117 82s117-33 117-82" fill="none" stroke="url(#bf${id})" stroke-width="11" stroke-linecap="round"/>
       <path d="M44 93c2 45 53 76 116 76s114-31 116-76" fill="none" stroke="${o.hi}" stroke-width="1.4" stroke-linecap="round" opacity=".7"/>`;
  const pod = (x, flip, on) => o.line
    ? `<rect x="${x - 9}" y="88" width="18" height="52" rx="9" fill="${o.bg}" stroke="${o.b1}" stroke-width="1.2" transform="rotate(${flip * 8} ${x} 92)"/>
       <rect x="${x - 3}" y="100" width="6" height="28" rx="3" fill="${on ? o.lit : 'none'}" stroke="${lit(on)}" stroke-width="1.2" transform="rotate(${flip * 8} ${x} 92)" ${gl(on)}/>`
    : `<g transform="rotate(${flip * 8} ${x} 92)"><rect x="${x - 11}" y="84" width="22" height="60" rx="11" fill="url(#pd${id})"/>
       <rect x="${x - 10}" y="85" width="20" height="58" rx="10" fill="none" stroke="${o.hi}" stroke-width="1" opacity=".45"/>
       <rect x="${x - 3.5}" y="98" width="7" height="32" rx="3.5" fill="${lit(on)}" ${gl(on)}/></g>`;
  const fp = (d, on) => `<path d="${d}" fill="none" stroke="${lit(on)}" stroke-width="${o.line ? 3 : 4.5}" stroke-linecap="round" ${gl(on)}/>`;
  return `<svg viewBox="0 0 320 226"><defs>
    <linearGradient id="bf${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${o.b1}"/><stop offset="1" stop-color="${o.b2}"/></linearGradient>
    <linearGradient id="bk${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${o.b2}"/><stop offset="1" stop-color="${o.b3 || o.b2}"/></linearGradient>
    <linearGradient id="pd${id}" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${o.b1}"/><stop offset="1" stop-color="${o.b3 || o.b2}"/></linearGradient>
    <filter id="g${id}" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <filter id="b${id}" x="-50%" y="-300%" width="200%" height="700%"><feGaussianBlur stdDeviation="9"/></filter></defs>
    ${band}
    ${fp('M96 160c12 6 22 9.500 34 11.500', pads[1])}${fp('M148 174.500c8 .700 16 .700 24 0', 1)}${fp('M190 171.500c12-2 22-5.500 34-11.500', pads[2])}
    ${pod(42, 1, pads[0])}${pod(278, -1, pads[3])}
  </svg>`;
}

// ---------- backgrounds ----------
const P = {};
const pos = (s, m) => m[s];
P[1] = (c, s) => {
  vgrad(c, [[0, '#0e172b'], [1, '#070b15']]);
  const [cx, cy, k, a] = pos(s, { hello: [180, 176, .86, .9], connect: [180, 560, .9, .28], live: [180, 300, 1.3, 1], home: [180, 196, .78, .9] });
  glow(c, cx, cy, 300 * k, '#27407a', .5 * a);
  for (let i = 0; i < 11; i++) { const r = 22 * Math.pow(PHI, i * .5) * k; c.beginPath(); c.ellipse(cx, cy + 62 * k, r, r * .34, 0, 0, TAU); c.strokeStyle = `rgba(246,241,230,${.42 * a * Math.pow(.8, i)})`; c.lineWidth = 1; c.stroke(); }
  if (s === 'connect') return;
  const g = c.createLinearGradient(0, cy + 40 * k, 0, cy + 190 * k); g.addColorStop(0, 'rgba(217,178,99,.5)'); g.addColorStop(1, 'rgba(217,178,99,0)'); c.fillStyle = g; c.beginPath(); c.ellipse(cx, cy + 110 * k, 5 * k, 80 * k, 0, 0, TAU); c.fill();
  glow(c, cx, cy - 34 * k, 130 * k, '#d9b263', .34); glow(c, cx, cy - 34 * k, 54 * k, '#ffe3a6', .8);
  const o = c.createRadialGradient(cx - 7 * k, cy - 42 * k, 2, cx, cy - 34 * k, 26 * k); o.addColorStop(0, '#fff6dc'); o.addColorStop(.6, '#e9c47a'); o.addColorStop(1, '#c79a47'); c.fillStyle = o; c.beginPath(); c.arc(cx, cy - 34 * k, 24 * k, 0, TAU); c.fill();
};
P[2] = (c, s) => {
  c.fillStyle = '#060606'; c.fillRect(0, 0, 360, 780);
  const r0 = rng(7); for (let i = 0; i < 150; i++) { c.fillStyle = `rgba(236,235,230,${.15 + r0() * .5})`; const z = r0() < .1 ? 1.4 : .8; c.fillRect(r0() * 360, r0() * 780, z, z); }
  const [cx, cy, k, a] = pos(s, { hello: [318, 176, 1.02, .8], connect: [180, 230, 1.05, .22], live: [180, 268, 1, 1], home: [296, 200, .95, .8] });
  const R = [58, 92, 126, 150].map(v => v * k);
  c.strokeStyle = `rgba(236,235,230,${.28 * a})`; c.lineWidth = 1;
  R.forEach(r => { c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.stroke(); });
  for (let d = 0; d < 360; d += 3) { const m = d % 30 === 0, t = d * Math.PI / 180, r1 = R[3], r2 = R[3] + (m ? 12 : d % 15 === 0 ? 8 : 4) * k; c.beginPath(); c.moveTo(cx + Math.cos(t) * r1, cy + Math.sin(t) * r1); c.lineTo(cx + Math.cos(t) * r2, cy + Math.sin(t) * r2); c.strokeStyle = `rgba(236,235,230,${(m ? .8 : .35) * a})`; c.stroke(); }
  c.strokeStyle = `rgba(236,235,230,${.14 * a})`; c.beginPath(); c.moveTo(cx - R[3] - 30, cy); c.lineTo(cx + R[3] + 30, cy); c.moveTo(cx, cy - R[3] - 30); c.lineTo(cx, cy + R[3] + 30); c.stroke();
  if (s !== 'connect') {
    const arc = (r, v, col, w) => { c.beginPath(); c.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + TAU * v); c.strokeStyle = col; c.lineWidth = w; c.lineCap = 'butt'; c.stroke(); const t = -Math.PI / 2 + TAU * v; c.fillStyle = col; c.beginPath(); c.arc(cx + Math.cos(t) * r, cy + Math.sin(t) * r, w * 1.5, 0, TAU); c.fill(); };
    arc(R[0], .33, 'rgba(236,235,230,.4)', 1.5); arc(R[1], .41, '#ecebe6', 1.5); c.shadowColor = '#d9b263'; c.shadowBlur = 14; arc(R[2], .72, '#d9b263', 2.5); c.shadowBlur = 0;
    c.fillStyle = '#d9b263'; c.beginPath(); c.arc(cx, cy, 5 * k, 0, TAU); c.fill();
  }
};
P[3] = (c, s) => {
  const sd = { hello: 3, connect: 11, live: 5, home: 9 }[s], r = rng(sd);
  c.fillStyle = '#0a0f3c'; c.fillRect(0, 0, 360, 780);
  c.filter = 'blur(46px)'; c.globalCompositeOperation = 'lighter';
  const cols = ['#12d6c2', '#6a3df0', '#ff4fa8', '#2f7bff', '#16e0a0', '#b44bff'];
  for (let i = 0; i < 9; i++) { c.fillStyle = rgba(hex(cols[i % 6]), .5); c.beginPath(); c.ellipse(r() * 360, 80 + r() * 640, 90 + r() * 110, 120 + r() * 160, r() * 3, 0, TAU); c.fill(); }
  c.filter = 'blur(7px)';
  for (let i = 0; i < 26; i++) { const x0 = r() * 400 - 20, ph = r() * 6, w = 6 + r() * 16, top = 60 + r() * 220, len = 240 + r() * 360, col = hex(cols[(i * 5) % 6]); const g = c.createLinearGradient(0, top, 0, top + len); g.addColorStop(0, rgba(col, 0)); g.addColorStop(.25, rgba(col, .22)); g.addColorStop(1, rgba(col, 0)); c.fillStyle = g; c.beginPath(); for (let y = top; y <= top + len; y += 8) c.lineTo(x0 + Math.sin(y / 90 + ph) * 26, y); for (let y = top + len; y >= top; y -= 8) c.lineTo(x0 + w + Math.sin(y / 90 + ph) * 26, y); c.fill(); }
  c.filter = 'none'; c.globalCompositeOperation = 'source-over';
  vgrad(c, [[0, 'rgba(6,8,40,.4)'], [.3, 'rgba(6,8,40,.08)'], [.6, 'rgba(6,8,40,.26)'], [1, 'rgba(6,8,40,.66)']]);
  grain(c, 2, .05);
};
P[4] = (c, s) => {
  vgrad(c, [[0, '#f1eee9'], [1, '#e4e0d8']]);
  const m = pos(s, { hello: [180, 250, 92], connect: null, live: [180, 290, 128], home: [180, 196, 86] }); if (!m) return;
  const [cx, cy, R] = m;
  c.save(); c.shadowColor = 'rgba(140,126,104,.5)'; c.shadowBlur = 44; c.shadowOffsetX = 18; c.shadowOffsetY = 20; c.fillStyle = '#ebe8e2'; c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.fill(); c.restore();
  c.save(); c.shadowColor = 'rgba(255,255,255,.95)'; c.shadowBlur = 34; c.shadowOffsetX = -14; c.shadowOffsetY = -14; c.fillStyle = '#ebe8e2'; c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.fill(); c.restore();
  let g = c.createLinearGradient(cx - R, cy - R, cx + R, cy + R); g.addColorStop(0, '#f8f6f2'); g.addColorStop(1, '#dedad2'); c.fillStyle = g; c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.fill();
  const r2 = R * .72; g = c.createLinearGradient(cx - r2, cy - r2, cx + r2, cy + r2); g.addColorStop(0, '#d9d5cc'); g.addColorStop(1, '#f7f5f1'); c.fillStyle = g; c.beginPath(); c.arc(cx, cy, r2, 0, TAU); c.fill();
  const r3 = r2 - 5; g = c.createLinearGradient(cx - r3, cy - r3, cx + r3, cy + r3); g.addColorStop(0, '#f3f1ec'); g.addColorStop(1, '#e7e3dc'); c.fillStyle = g; c.beginPath(); c.arc(cx, cy, r3, 0, TAU); c.fill();
  const rr = R * .86, v = s === 'hello' ? 0 : s === 'home' ? .58 : .72;
  c.lineCap = 'round'; c.lineWidth = R * .045; c.strokeStyle = 'rgba(27,34,54,.08)'; c.beginPath(); c.arc(cx, cy, rr, 0, TAU); c.stroke();
  if (v) { g = c.createLinearGradient(cx - rr, cy - rr, cx + rr, cy + rr); g.addColorStop(0, '#d9b263'); g.addColorStop(1, '#9a7430'); c.strokeStyle = g; c.beginPath(); c.arc(cx, cy, rr, -Math.PI / 2, -Math.PI / 2 + TAU * v); c.stroke(); }
  if (s === 'hello') { g = c.createRadialGradient(cx - 4, cy - 4, 1, cx, cy, 13); g.addColorStop(0, '#e7c98a'); g.addColorStop(1, '#a8833a'); c.fillStyle = g; c.beginPath(); c.arc(cx, cy, 12, 0, TAU); c.fill(); }
};
P[5] = (c, s) => {
  vgrad(c, [[0, '#120a1e'], [.55, '#241029'], [1, '#4a1d2e']]);
  const [cx, cy, N, sc, a] = pos(s, { hello: [262, 168, 520, 5.6, 1], connect: [180, 190, 900, 9, .16], live: [180, 286, 1200, 4.9, 1], home: [270, 176, 520, 5.4, 1] });
  glow(c, cx, cy, sc * 40, '#e8873a', .28 * a);
  const st = ['#fff0bf', '#f3c969', '#ec8f3e', '#d2516a', '#8b3a86', '#3c2260'];
  for (let n = N; n >= 1; n--) { const t = n / N, r = sc * Math.sqrt(n), th = n * 2.399963229728653, x = cx + r * Math.cos(th), y = cy + r * Math.sin(th), z = 1 + t * 4.4 * (sc / 5); const col = mix(st, Math.pow(t, .8)); c.fillStyle = rgba(col, a * (1 - Math.pow(t, 3) * .75)); c.beginPath(); c.arc(x, y, z, 0, TAU); c.fill(); }
  glow(c, cx, cy, sc * 9, '#fff0bf', .6 * a);
};
P[6] = (c, s) => {
  c.fillStyle = '#000'; c.fillRect(0, 0, 360, 780);
  if (s === 'hello') { c.strokeStyle = '#fff'; c.lineWidth = 30; c.beginPath(); c.arc(286, 150, 150, 0, TAU); c.stroke(); c.fillStyle = '#d9b263'; c.beginPath(); c.arc(286, 150, 37, 0, TAU); c.fill(); }
  if (s === 'home') { c.strokeStyle = '#fff'; c.lineWidth = 13; c.beginPath(); c.arc(276, 196, 60, 0, TAU); c.stroke(); c.fillStyle = '#d9b263'; c.beginPath(); c.arc(276, 196, 15, 0, TAU); c.fill(); }
  if (s === 'live') { c.fillStyle = '#1c1c1c'; c.fillRect(24, 120, 312, 10); c.fillStyle = '#d9b263'; c.fillRect(24, 120, 312 * .72, 10); c.fillStyle = '#fff'; c.fillRect(24 + 312 * .41 - 1, 112, 2, 26); c.fillStyle = '#6a6a6a'; c.fillRect(24 + 312 * .33 - 1, 112, 2, 26); }
};
P[7] = (c, s) => {
  c.fillStyle = '#e6e3dc'; c.fillRect(0, 0, 360, 780); grain(c, 5, .07, '60,55,40');
  const [top, n, gap, amp, sun] = pos(s, { hello: [476, 20, 9, 30, [276, 150, 40]], connect: [560, 0, 9, 10, null], live: [150, 40, 9.500, 52, [84, 118, 30]], home: [96, 13, 9, 30, [286, 130, 28]] });
  if (sun) { c.fillStyle = '#a8833a'; c.beginPath(); c.arc(sun[0], sun[1], sun[2], 0, TAU); c.fill(); }
  const r = rng(21);
  for (let i = 0; i < n; i++) { const y0 = top + i * gap, ph = r() * 9, c1 = 120 + r() * 120, w1 = 36 + r() * 46, a1 = amp * (.35 + r() * .9) * Math.sin((i + 1) / (n + 1) * Math.PI), c2 = c1 + (r() - .5) * 120, a2 = a1 * .5 * r();
    c.beginPath(); c.moveTo(-2, y0 + 400); c.lineTo(-2, y0);
    for (let x = 0; x <= 362; x += 2) { const e = Math.exp(-((x - c1) ** 2) / (2 * w1 * w1)) * a1 + Math.exp(-((x - c2) ** 2) / (2 * 22 * 22)) * a2; c.lineTo(x, y0 - e * (.82 + .18 * Math.sin(x / 7 + ph)) - Math.sin(x / 34 + ph) * 1.6); }
    c.lineTo(362, y0 + 400); c.closePath(); c.fillStyle = '#e6e3dc'; c.fill(); c.strokeStyle = 'rgba(28,37,80,.9)'; c.lineWidth = .9; c.stroke(); }
  if (s === 'live') { c.fillStyle = '#e6e3dc'; c.fillRect(292, 96, 70, 470); }
  if (s !== 'live') { const y = top + n * gap; c.fillStyle = '#e6e3dc'; c.fillRect(0, y, 360, 780 - y); }
};
P[8] = (c, s) => {
  const g0 = c.createRadialGradient(180, 300, 0, 180, 300, 520); g0.addColorStop(0, '#15151f'); g0.addColorStop(1, '#06060a'); c.fillStyle = g0; c.fillRect(0, 0, 360, 780);
  const m = pos(s, { hello: [180, 206, 92], connect: null, live: [180, 286, 132], home: [180, 190, 84] });
  if (!m) { c.filter = 'blur(60px)'; c.globalCompositeOperation = 'lighter'; c.fillStyle = 'rgba(125,249,255,.16)'; c.fillRect(40, 120, 120, 200); c.fillStyle = 'rgba(255,138,212,.16)'; c.fillRect(200, 140, 120, 200); c.filter = 'none'; c.globalCompositeOperation = 'source-over'; return; }
  const [cx, cy, R] = m, hues = [186, 212, 262, 300, 330, 28, 48, 160];
  c.globalCompositeOperation = 'lighter'; c.filter = 'blur(50px)';
  hues.forEach((h, i) => { const t = i / 8 * TAU; c.fillStyle = `hsla(${h},95%,60%,.3)`; c.beginPath(); c.arc(cx + Math.cos(t) * R * .7, cy + Math.sin(t) * R * .7, R * .55, 0, TAU); c.fill(); });
  c.filter = 'none';
  if (s === 'live') { c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 1; c.beginPath(); c.moveTo(0, cy + 34); c.lineTo(cx - R * .5, cy + 6); c.stroke(); for (let i = 0; i < 9; i++) { const g = c.createLinearGradient(cx, cy, 360, cy); g.addColorStop(0, `hsla(${180 + i * 24},95%,66%,.5)`); g.addColorStop(1, `hsla(${180 + i * 24},95%,66%,0)`); c.strokeStyle = g; c.lineWidth = 2.2; c.beginPath(); c.moveTo(cx + R * .4, cy); c.lineTo(362, cy - 46 + i * 14); c.stroke(); } }
  const out = [], inn = []; for (let i = 0; i < 8; i++) { const t = i / 8 * TAU - Math.PI / 2 + TAU / 16; out.push([cx + Math.cos(t) * R, cy + Math.sin(t) * R]); const u = t + TAU / 16; inn.push([cx + Math.cos(u) * R * .56, cy + Math.sin(u) * R * .56]); }
  const tri = (a, b, d, h, al) => { const g = c.createLinearGradient(a[0], a[1], d[0], d[1]); g.addColorStop(0, `hsla(${h},90%,72%,${al})`); g.addColorStop(1, `hsla(${h + 40},90%,50%,${al * .25})`); c.fillStyle = g; c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.lineTo(...d); c.closePath(); c.fill(); c.strokeStyle = 'rgba(255,255,255,.34)'; c.lineWidth = .8; c.stroke(); };
  for (let i = 0; i < 8; i++) { const j = (i + 1) % 8, al = [.62, .3, .5, .22, .58, .34, .46, .26][i]; tri(out[i], out[j], inn[i], hues[i], al); tri(inn[i], inn[(i + 7) % 8], out[i], hues[(i + 3) % 8], al * .7); tri(inn[i], inn[j], [cx, cy], hues[(i + 5) % 8], al * .85); }
  c.globalCompositeOperation = 'source-over'; glow(c, cx - R * .25, cy - R * .3, R * .5, '#ffffff', .35);
};
P[9] = (c, s) => {
  c.fillStyle = '#0f0908'; c.fillRect(0, 0, 360, 780);
  const [cx, cy, k, a] = pos(s, { hello: [180, 300, .8, 1], connect: [180, 620, 1.1, .0], live: [180, 372, 1.2, 1], home: [180, 236, .62, 1] });
  glow(c, cx, cy, 360 * k, '#7a2a12', .5 * (a || .5)); if (!a) return;
  const r = rng(4); c.globalCompositeOperation = 'lighter'; c.filter = `blur(${9 * k}px)`;
  const st = ['#b3261e', '#e8502a', '#ff9440', '#ffd27a', '#fff3d0'];
  for (let L = 0; L < 5; L++) { const w = (62 - L * 11) * k, h = (236 - L * 40) * k, by = cy + (4 - L * 5) * k; c.fillStyle = rgba(hex(st[L]), .5); c.beginPath(); c.moveTo(cx, by - h); c.bezierCurveTo(cx + w * .25, by - h * .62, cx + w * 1.15, by - h * .36, cx + w, by - h * .08); c.bezierCurveTo(cx + w * .9, by + w * .62, cx - w * .9, by + w * .62, cx - w, by - h * .08); c.bezierCurveTo(cx - w * 1.15, by - h * .4, cx - w * .1, by - h * .58, cx, by - h); c.fill(); }
  c.filter = 'blur(1px)'; for (let i = 0; i < 46; i++) { const x = cx + gauss(r) * 60 * k, y = cy - 60 * k - r() * 330 * k; c.fillStyle = `rgba(255,${150 + r() * 80 | 0},90,${.25 + r() * .6})`; c.beginPath(); c.arc(x, y, .6 + r() * 1.5, 0, TAU); c.fill(); }
  c.filter = 'none'; c.globalCompositeOperation = 'source-over';
  const g = c.createRadialGradient(cx, cy + 40 * k, 0, cx, cy + 40 * k, 150 * k); g.addColorStop(0, 'rgba(255,150,70,.22)'); g.addColorStop(1, 'rgba(255,150,70,0)'); c.fillStyle = g; c.beginPath(); c.ellipse(cx, cy + 44 * k, 150 * k, 22 * k, 0, 0, TAU); c.fill();
};
P[10] = (c, s) => {
  c.fillStyle = '#05060f'; c.fillRect(0, 0, 360, 780);
  const [cx, cy, k, a, N] = pos(s, { hello: [180, 200, .9, 1, 14000], connect: [180, 200, 1.2, .2, 5000], live: [180, 290, 1.3, 1, 26000], home: [180, 196, .74, 1, 11000] });
  glow(c, cx, cy, 300 * k, '#3a2a9a', .5 * a); glow(c, cx, cy, 150 * k, '#2a6cd6', .3 * a);
  const r = rng(13), b = Math.log(PHI) / (Math.PI / 2), st = ['#ffffff', '#bfe6ff', '#7aa2ff', '#8a5cf0', '#3a2a7a'];
  c.save(); c.translate(cx, cy); c.scale(1, .78); c.rotate(-.5);
  for (let i = 0; i < N; i++) { const arm = i % 4, u = Math.pow(r(), .7), rad = (15 + u * 185) * k, th = arm * TAU / 4 + Math.log(rad / (15 * k)) / b + gauss(r) * (.16 + u * .34), x = rad * Math.cos(th), y = rad * Math.sin(th), col = mix(st, u + gauss(r) * .08); c.fillStyle = rgba(col, a * (.3 + r() * .7) * (1 - u * .5)); const z = r() < .04 ? 2 : .6 + r() * .8; c.fillRect(x, y, z, z); }
  c.restore();
  if (s !== 'connect') { glow(c, cx, cy, 30 * k, '#05060f', 1); c.strokeStyle = 'rgba(217,178,99,.9)'; c.lineWidth = 1; c.beginPath(); c.ellipse(cx, cy, 13 * k, 10 * k, 0, 0, TAU); c.stroke(); glow(c, cx, cy, 12 * k, '#ffe3a6', .9); c.fillStyle = '#e9c47a'; c.beginPath(); c.arc(cx, cy, 2.6 * k, 0, TAU); c.fill(); }
};
P[11] = (c, s) => {
  vgrad(c, [[0, '#fde9d2'], [.42, '#fbc9b4'], [.8, '#e3bfe0'], [1, '#c9b4ea']]);
  const [cx, cy, R, hill] = pos(s, { hello: [180, 214, 96, 580], connect: [180, 1200, 10, 2000], live: [180, 300, 124, 2000], home: [286, 150, 74, 640] });
  glow(c, cx, cy, R * 2.6, '#fff3c4', .75);
  const g = c.createLinearGradient(0, cy - R, 0, cy + R); g.addColorStop(0, '#fff1b8'); g.addColorStop(1, '#ff9f7a'); c.fillStyle = g; c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.fill();
  if (s === 'live') { c.strokeStyle = 'rgba(255,255,255,.7)'; c.lineWidth = 1.5; [1.22, 1.22 * 1.272, 1.22 * 1.618].forEach((m, i) => { c.globalAlpha = .8 - i * .25; c.beginPath(); c.arc(cx, cy, R * m, 0, TAU); c.stroke(); }); c.globalAlpha = 1; }
  const hills = [['rgba(226,96,63,.28)', 0, 46, 150, 0], ['rgba(140,92,180,.42)', 34, 34, 110, 2], ['rgba(74,44,110,.6)', 76, 26, 190, 4]];
  if (s !== 'home') hills.forEach(([col, dy, am, wl, ph]) => { c.fillStyle = col; c.beginPath(); c.moveTo(0, 780); for (let x = 0; x <= 360; x += 4) c.lineTo(x, hill + dy - Math.sin(x / wl * 2 + ph) * am); c.lineTo(360, 780); c.fill(); });
  if (s === 'live' || s === 'hello') vgrad(c, [[0, 'rgba(42,27,61,0)'], [.62, 'rgba(42,27,61,0)'], [1, 'rgba(42,27,61,.0)']]);
};
P[12] = (c, s) => {
  c.fillStyle = '#021013'; c.fillRect(0, 0, 360, 780);
  for (let x = 20; x < 360; x += 20) for (let y = 20; y < 780; y += 20) { c.fillStyle = 'rgba(94,234,212,.13)'; c.fillRect(x, y, 1, 1); }
  const m = pos(s, { hello: [330, 150, .7], connect: null, live: [400, 200, 1], home: [200, 96, .55] }); if (!m) return;
  const [base, H, a] = m, r = rng(31), fx = (f) => 24 + (Math.log(f) / Math.log(40)) * 312;
  const sp = (f) => .9 / Math.pow(f, .9) + .78 * Math.exp(-((f - 10.2) ** 2) / .9) + .56 * Math.exp(-((f - 6.3) ** 2) / .5) + .16 * Math.exp(-((f - 20.4) ** 2) / 3);
  const pts = []; for (let f = 1; f <= 40; f *= 1.012) pts.push([fx(f), base - Math.min(1, sp(f) + (r() - .5) * .025) * H]);
  const g = c.createLinearGradient(0, base - H, 0, base); g.addColorStop(0, `rgba(94,234,212,${.3 * a})`); g.addColorStop(1, 'rgba(94,234,212,0)'); c.fillStyle = g; c.beginPath(); c.moveTo(24, base); pts.forEach(p => c.lineTo(...p)); c.lineTo(336, base); c.fill();
  c.shadowColor = '#5eead4'; c.shadowBlur = 12; c.strokeStyle = '#5eead4'; c.lineWidth = 1.6; c.lineJoin = 'round'; c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(...p) : c.moveTo(...p)); c.stroke(); c.shadowBlur = 0;
  c.strokeStyle = 'rgba(94,234,212,.35)'; c.lineWidth = 1; c.beginPath(); c.moveTo(24, base + .5); c.lineTo(336, base + .5); c.stroke();
  if (s === 'live') {
    c.font = '10px "JetBrains Mono"'; c.fillStyle = '#5b9c95'; c.textAlign = 'center'; [2, 4, 8, 16, 32].forEach(f => { c.fillText(f, fx(f), base + 18); c.fillRect(fx(f), base, 1, 4); });
    const mk = (f, top) => { c.strokeStyle = '#d9b263'; c.setLineDash([2, 3]); c.beginPath(); c.moveTo(fx(f) + .5, base); c.lineTo(fx(f) + .5, top); c.stroke(); c.setLineDash([]); c.fillStyle = '#d9b263'; c.fillText(f.toFixed(1), fx(f), top - 22); };
    const top = base - H - 14; mk(6.3, top); mk(10.2, top); c.strokeStyle = '#d9b263'; c.beginPath(); c.moveTo(fx(6.3), top); c.lineTo(fx(10.2), top); c.stroke(); c.font = '400 11px "JetBrains Mono"'; c.fillStyle = '#021013'; c.fillRect((fx(6.3) + fx(10.2)) / 2 - 32, top - 8, 64, 16); c.fillStyle = '#d9b263'; c.fillText('1 : 1.62', (fx(6.3) + fx(10.2)) / 2, top + 4);
  }
};

// ---------- directions ----------
const HS = {
  1: { b1: '#46547a', b2: '#1c2540', b3: '#121a30', hi: '#8b97b8', lit: '#e9c47a', dim: '#2a3450' },
  2: { line: 1, b1: '#ecebe6', bg: '#060606', lit: '#d9b263', dim: '#6a6a66', glow: false },
  3: { b1: '#ffffff', b2: '#c9d2ff', b3: '#8f9bea', hi: '#ffffff', lit: '#ffffff', dim: 'rgba(40,40,110,.35)', shadow: 'rgba(8,6,50,.5)' },
  4: { b1: '#fbfaf7', b2: '#d6d1c7', b3: '#bdb7ab', hi: '#ffffff', lit: '#b8923f', dim: '#c9c4b9', shadow: 'rgba(120,105,80,.5)', glow: false },
  5: { b1: '#5a3350', b2: '#2a1430', b3: '#170b1f', hi: '#c98fa0', lit: '#f3c969', dim: '#4a2a48' },
  6: { line: 1, b1: '#ffffff', bg: '#000', lit: '#d9b263', dim: '#555', glow: false },
  7: { line: 1, b1: '#1c2550', bg: '#e6e3dc', lit: '#a8833a', dim: '#9a9cae', glow: false },
  8: { b1: '#4a4a66', b2: '#16161f', b3: '#0a0a10', hi: '#b8f5ff', lit: '#b8f5ff', dim: '#2c2c3c' },
  9: { b1: '#4a332a', b2: '#1c110d', b3: '#0f0908', hi: '#c08a68', lit: '#ffb066', dim: '#3a2820' },
  10: { b1: '#3c4070', b2: '#14162e', b3: '#0a0b18', hi: '#9aa2e8', lit: '#e9c47a', dim: '#2a2d50' },
  11: { b1: '#4a3360', b2: '#2a1b3d', b3: '#1c1030', hi: '#b79ad0', lit: '#ff7a4f', dim: '#6d5878', shadow: 'rgba(60,30,80,.4)', glow: false },
  12: { line: 1, b1: '#5eead4', bg: '#021013', lit: '#d9b263', dim: '#2c6660' },
};
const NAMES = ['', 'Still Water', 'Observatory', 'Aurora', 'Porcelain', 'Bloom', 'Monolith', 'Tide', 'Prism', 'Ember', 'Hurricane', 'Daybreak', 'Signal'];
const TAG = { 6: 'Be here.', 2: 'The measure of a quiet mind.', 12: '> your mind, in tune_' };
const den = (k) => `<span class="den"><b class="${k ? '' : 'on'}">Calm</b><b class="${k ? 'on' : ''}">Data</b></span>`;
const RUNGS = '<span class="rungs"><i></i><i></i><i></i><i></i><i class="f"></i></span>';
const T = {
  hello: (d) => `<canvas></canvas><div class="info">${ic('info')}</div>
    <div class="h-mid">${wm()}<p class="tag">${TAG[d] || 'Your mind, in tune.'}</p></div>
    <div class="h-bot"><button class="cta">Begin</button></div>`,
  connect: (d) => `<canvas></canvas><div class="bar">${ic('back')}${ic('info')}</div>
    <div class="c-head">${headset(HS[d], d)}</div>
    <div class="c-msg"><h2>Almost there</h2><p>Settle the right ear</p></div>
    <div class="c-bot"><div class="fit"><i></i></div><button class="cta">Dive in</button></div>`,
  live: (d) => `<canvas></canvas><div class="bar"><span class="time">04:12<span class="sq"><i></i><i></i><i></i><i></i></span></span>${den(1)}${ic('info')}</div>
    <div class="l-state"><h1>Golden</h1><p>${RUNGS}4 peaks · 0:48</p></div>
    <div class="l-read"><div class="r main"><b>0.72</b><span>Golden ratio</span></div><div class="r"><b>0.41</b><span>Octave</span></div><div class="r"><b>0.33</b><span>Chance</span></div></div>
    <div class="l-bot"><span class="vit"><b>62</b> bpm<em></em>HRV <b>48</b> ms</span><button class="stop">${I.stop}</button>${ic('sound')}</div>`,
  calm: (d) => `<canvas></canvas><div class="bar"><span class="time">04:12</span>${den(0)}${ic('info')}</div>
    <div class="l-state"><h1>${d === 6 ? '.72' : 'Golden'}</h1><p>${RUNGS}${d === 6 ? 'Golden ratio · 4 peaks · 0:48' : '4 peaks · 0:48'}</p></div>
    <div class="l-read"><div class="r main"><b>0.72</b><span>Golden ratio</span></div><div class="r"><b>0.41</b><span>Octave</span></div><div class="r"><b>0.33</b><span>Chance</span></div></div>
    <div class="l-bot">${ic('sound')}<button class="stop">${I.stop}</button><span class="hz">3.8 – 16.2 Hz</span></div>`,
  home: (d) => `<canvas></canvas><div class="bar">${wm('sm')}${ic('info')}</div>
    <div class="hm-hero"><div><span class="lab">Today</span><h1>Alpha</h1><p>10 min</p></div><button class="cta">Start</button></div>
    <div class="hm-stats"><div><b>5<small>peaks</small></b><span class="lab">Best cascade</span></div><div><b>4:36</b><span class="lab">Longest golden</span></div><div><b>48<small>ms</small></b><span class="lab">HRV</span></div></div>
    <div class="hm-week">${[.4, .62, .3, .8, .55, .7, 1].map((h, i) => `<i class="${i === 6 ? 't' : ''}" style="height:${h * 100}%"></i>`).join('')}</div>
    <nav class="tabs">${ic('home', 'on')}${ic('wave')}${ic('chart')}${ic('me')}</nav>`,
};
async function build() {
  await document.fonts.ready;
  const fams = [...new Set(Object.values(S).map(x => x.font))]; await Promise.all(fams.flatMap(f => [400, 500, 600].map(w => document.fonts.load(`${w} 10px "${f}"`).catch(() => 0)))); await document.fonts.ready;
  const q = new URLSearchParams(location.search), only = q.get('d');
  for (let d = 1; d <= 12; d++) { if (only && +only !== d) continue; for (const s of ['hello', 'connect', 'live', 'calm', 'home']) {
    const el = document.createElement('div'); el.className = `s s-${s} d${d}`; el.id = `p-${d}-${s}`; el.innerHTML = T[s](d); document.body.appendChild(el);
    const cv = el.querySelector('canvas'); cv.width = 720; cv.height = 1560; const c = cv.getContext('2d'); c.scale(2, 2); paint(d, s, c);
  } }
  document.body.dataset.ready = '1';
}
build();
