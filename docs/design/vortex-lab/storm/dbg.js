const M = require('./storm.js');
function run(name, opts, hours = 3) {
  const S = M.create(opts); const steps = Math.round(hours * 3600 / S.P.dt); const out = [];
  for (let k = 0; k <= steps; k++) { if (k % Math.round(steps / 6) === 0) { let wm = 0, um = 0; for (let i = 0; i < S.P.n; i++) { wm = Math.max(wm, Math.abs(S.w[i])); um = Math.max(um, Math.abs(S.ub[i])); } out.push(`${(S.t / 3600).toFixed(1)}h w${wm.toFixed(3)} u${um.toFixed(2)}`); } M.step(S); }
  console.log(name.padEnd(14), out.join(' | '));
}
run('default', {});
run('noheat', { tauC: 1e12 });
run('dt2', { dt: 2 });
run('noseed', { vSeed: 0 });
run('nocd', { cd: 0, ce: 0 });
