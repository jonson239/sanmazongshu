#!/usr/bin/env node
// bet_verify.js — 独立复算校验：按图取对应开奖数据，逐组比对
// 窗口长度一律从 pack.rows 读取，不写死；开奖数据不足则跳过该图
// 用法: node bet_verify.js <out-dir>
const fs = require('fs');
const path = require('path');
const OUT = process.argv[2] || '.';
const charts = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'data', 'charts.json'), 'utf8'));

function left3(draw) {
  return String(draw.opennumber).split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3).join('');
}
function streaks(flags) {
  const segs = []; let s = null;
  for (let i = 0; i < flags.length; i++) {
    if (!flags[i] && s === null) s = i;
    else if (flags[i] && s !== null) { segs.push([s, i - 1, i - s]); s = null; }
  }
  if (s !== null) segs.push([s, flags.length - 1, flags.length - s]);
  return segs;
}

let checked = 0, comboTotal = 0, devCount = 0, maxDev = 0;
const report = [];
for (let cn = 1; cn <= 9; cn++) {
  const packPath = path.join(OUT, 'bet_pack_' + cn + '.json');
  if (!fs.existsSync(packPath)) continue;
  const pack = JSON.parse(fs.readFileSync(packPath, 'utf8'));
  const rows = Number(pack.rows);
  if (!rows || rows <= 0) { console.log('跳过图表 ' + cn + '：pack.rows 缺失或非法'); continue; }
  // 每张图优先用自己的开奖文件；没有则退回公共文件，但必须与 pack 窗口一致
  const perChart = path.join(OUT, 'bet_draws_' + cn + '.json');
  const common = path.join(OUT, 'bet_draws.json');
  const drawsPath = fs.existsSync(perChart) ? perChart : common;
  if (!fs.existsSync(drawsPath)) { console.log('跳过图表 ' + cn + '：缺开奖文件'); continue; }
  const draws = JSON.parse(fs.readFileSync(drawsPath, 'utf8')).sort((a, b) => (a.expect < b.expect ? -1 : a.expect > b.expect ? 1 : 0));
  if (draws.length < rows) {
    console.log('跳过图表 ' + cn + '：开奖数据不足（' + draws.length + ' 期 < 需要 ' + rows + ' 期）');
    continue;
  }
  const W0 = Math.max(0, draws.length - rows);
  const firstExpect = draws[W0].expect, lastExpect = draws[draws.length - 1].expect;
  if (pack.window.first !== firstExpect || pack.window.last !== lastExpect) {
    console.log('跳过图表 ' + cn + '：pack 窗口(' + pack.window.first5 + '-' + pack.window.last5 + ') 与开奖文件('
      + String(firstExpect).slice(-5) + '-' + String(lastExpect).slice(-5) + ') 不一致');
    continue;
  }
  // pack 必须带齐可复算的数值字段，缺一个就停下报错，不能靠 NaN 比较静默通过
  const REQUIRED = ['success_all', 'success_tail100', 'success_tail50', 'longest', 'ge5_count', 'fail_all_open', 'fail_all_closed'];
  for (const p of pack.combos) {
    for (const f of REQUIRED) {
      if (typeof p[f] !== 'number' || !isFinite(p[f])) {
        console.error('ERROR: 图表 ' + cn + ' 的 pack 缺少或损坏数值字段 ' + f + '，无法复算');
        process.exit(1);
      }
    }
  }
  checked++;
  comboTotal += pack.combos.length;
  const chart = charts.charts[String(cn)];
  if (!chart) { console.log('跳过图表 ' + cn + '：charts.json 中无此图'); checked--; continue; }
  const sets = {};
  for (const c of Object.keys(chart)) sets[c] = new Set(chart[c]);
  const perPeriod = draws.map((d) => {
    const combo = left3(d);
    const open = {};
    for (const c of Object.keys(chart)) open[c] = !sets[c].has(combo);
    return open;
  });
  for (const p of pack.combos) {
    const flags = perPeriod.slice(W0).map((m) => { const h = p.combo.filter((x) => m[x]).length; return h === 1 || h === 2; });
    const succ = flags.filter(Boolean).length;
    const segs = streaks(flags);
    const longest = segs.length ? Math.max.apply(null, segs.map((s) => s[2])) : 0;
    const ge5 = segs.filter((s) => s[2] >= 5).length;
    // 尾窗成功次数与失败结构也复算，防止标题/分母与实际窗口脱节
    const winN = flags.length;
    const tailSucc = (w) => { const ww = Math.min(w, winN); return flags.slice(winN - ww).filter(Boolean).length; };
    let fo = 0, fc = 0;
    for (let i = W0; i < draws.length; i++) {
      const h = p.combo.filter((x) => perPeriod[i][x]).length;
      if (h === 0) fc++; else if (h === 3) fo++;
    }
    const d1 = Math.abs(p.success_all - succ), d2 = Math.abs(p.longest - longest), d3 = Math.abs(p.ge5_count - ge5);
    const d4 = Math.abs(p.success_tail100 - tailSucc(100)), d5 = Math.abs(p.success_tail50 - tailSucc(50));
    const d6 = Math.abs(p.fail_all_open - fo), d7 = Math.abs(p.fail_all_closed - fc);
    const devs = [d1, d2, d3, d4, d5, d6, d7];
    if (devs.some((d) => d)) { devCount++; maxDev = Math.max(maxDev, ...devs); }
  }
  report.push('chart ' + cn + ' 窗口 ' + pack.window.first5 + '-' + pack.window.last5 + '（' + rows + ' 期）');
}
console.log('校验：' + checked + ' 图 × ' + comboTotal + ' 组，比对成功次数/尾窗成功次数/最长连败/≥5次数/失败结构五项，不一致 ' + devCount + ' 组，最大偏差 ' + maxDev);
for (const r of report) console.log('  ' + r);
if (checked === 0) { console.error('ERROR: 没有可校验的图（缺 pack 或开奖数据不匹配）'); process.exit(1); }
if (devCount > 0) { console.error('ERROR: 存在偏差，先修再交付'); process.exit(1); }
