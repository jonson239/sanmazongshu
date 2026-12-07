#!/usr/bin/env node
// bet_index.js — 生成 9 图总览（窗口、期数、结论数字全部来自本次 pack，不写死期号/日期）
const fs = require('fs');
const path = require('path');
const OUT = process.argv[2] || '.';
const p7 = (q, N) => (1 - Math.pow(1 - Math.pow(q, 7), N - 6));
const pct = (x) => (x * 100).toFixed(1) + '%';

let chartsMeta = null;
try { chartsMeta = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'data', 'charts.json'), 'utf8')).meta; } catch (e) { chartsMeta = null; }
const groupCount = chartsMeta ? Object.keys(chartsMeta.groups).length : 0;
const groupSizes = chartsMeta ? Object.keys(chartsMeta.groups).map((g) => chartsMeta.groups[g].length) : [];
const totalCodes = groupSizes.reduce((a, b) => a + b, 0);

const packs = [];
for (let cn = 1; cn <= 9; cn++) {
  const p = path.join(OUT, 'bet_pack_' + cn + '.json');
  if (fs.existsSync(p)) packs.push(JSON.parse(fs.readFileSync(p, 'utf8')));
}
if (!packs.length) { console.error('ERROR: ' + OUT + ' 内没有 bet_pack_*.json'); process.exit(1); }

const rows = packs[0].rows;
const winKey = (p) => p.window.first + '-' + p.window.last;
const winSet = {};
for (const p of packs) winSet[winKey(p)] = (winSet[winKey(p)] || 0) + 1;
const winKeys = Object.keys(winSet);
const sameWindow = winKeys.length === 1 && packs.every((p) => Number(p.rows) === Number(rows));

const L = [];
const A = (s) => L.push(s);
A('# 代码图表 1–' + packs.length + ' · 下注成功 / 连续下注失败 总览（' + (sameWindow ? '最近 ' + rows + ' 期' : '各图窗口不一致') + '）');
A('');
if (sameWindow) {
  const w = packs[0].window;
  A('- 窗口：' + w.first5 + ' – ' + w.last5 + '（' + rows + ' 期，' + (w.first_time || '-') + ' – ' + (w.last_time || '-') + '，一分钟一期）');
  A('- 本次 ' + packs.length + ' 张图均属同一窗口，窗口长度即实际开奖期数。');
} else {
  A('- 窗口：**各图窗口不一致**，下表按各图自身窗口统计，跨图汇总仅供参考：');
  for (const p of packs) A('  - 图' + p.chart + '：' + p.window.first5 + ' – ' + p.window.last5 + '（' + p.rows + ' 期）');
}
A('- 组合空间：每图 A×B×C = ' + packs[0].combos.length + ' 组；判定：3 码中开出 1~2 个 = 成功；全开或全不开 = 失败');
A('- 「理论成功率」由图表「不含集合」结构直接算出，与历史开奖无关');
A('');
A('| 图 | ' + (sameWindow ? rows + ' 期' : '本窗口') + '成功 TOP3 | 理论最佳组合（理论成功率） | 理论成功率区间 | 全图最长连败 | ≥5 期连败总次数 | 理论最佳组合未来 50 期 ≥7 连败概率 |');
A('| :---: | :--- | :--- | :---: | :--- | :---: | :---: |');
for (const pack of packs) {
  const byS = pack.combos.slice().sort((a, b) => b.success_all - a.success_all || a.combo.join(',').localeCompare(b.combo.join(',')));
  const byT = pack.combos.slice().sort((a, b) => b.theory_success - a.theory_success || a.combo.join(',').localeCompare(b.combo.join(',')));
  const streaks = [];
  for (const c of pack.combos) for (const s of c.all_streaks) streaks.push({ c: c.combo.join(','), len: s.len, start: String(s.start).slice(-5), end: String(s.end).slice(-5) });
  streaks.sort((a, b) => b.len - a.len);
  const ge5 = pack.combos.reduce((s, c) => s + c.ge5_count, 0);
  const ts = pack.combos.map((c) => c.theory_success);
  A('| ' + pack.chart + ' | ' + byS.slice(0, 3).map((c) => c.combo.join(',') + '(' + c.success_all + ')').join(' / ') + ' | ' + byT[0].combo.join(',') + '（' + pct(byT[0].theory_success) + '） | ' + pct(Math.min.apply(null, ts)) + '–' + pct(Math.max.apply(null, ts)) + ' | ' + (streaks[0] ? streaks[0].len + ' 期（' + streaks[0].c + ' ' + streaks[0].start + '–' + streaks[0].end + '）' : '-') + ' | ' + ge5 + ' | ' + pct(p7(byT[0].theory_fail, 50)) + ' |');
}
A('');

// ---- 跨图结论：全部由本次 pack 计算 ----
let totalBets = 0, failOpen = 0, failClosed = 0, ge5Total = 0;
let baseT = 0, baseS = 0;
const lagT = [0, 0, 0], lagS = [0, 0, 0];
const thAll = [];
let overlapSum = 0, overlapCnt = 0;
for (const pack of packs) {
  const n = pack.rows;
  for (const c of pack.combos) {
    totalBets += n;
    failOpen += c.fail_all_open || 0;
    failClosed += c.fail_all_closed || 0;
    ge5Total += c.ge5_count || 0;
    thAll.push(c.theory_success);
    const f = c.flags || '';
    for (let i = 0; i < f.length; i++) { baseT++; if (f[i] === '0') baseS++; }
    for (let lag = 1; lag <= 3; lag++) for (let i = lag; i < f.length; i++) { if (f[i - lag] === '0') { lagT[lag - 1]++; if (f[i] === '0') lagS[lag - 1]++; } }
  }
  const thRank = pack.combos.slice().sort((a, b) => b.theory_success - a.theory_success || a.combo.join(',').localeCompare(b.combo.join(','))).map((c) => c.combo.join(','));
  const emRank = pack.combos.slice().sort((a, b) => b.success_all - a.success_all || a.combo.join(',').localeCompare(b.combo.join(','))).map((c) => c.combo.join(','));
  let same = 0;
  for (const k of thRank.slice(0, 10)) if (emRank.slice(0, 10).indexOf(k) >= 0) same++;
  overlapSum += same; overlapCnt++;
}
const failRate = (failOpen + failClosed) / totalBets;
const pbar = 1 - failRate;
const sigma = Math.sqrt(pbar * (1 - pbar) / rows);
const thMin = Math.min.apply(null, thAll), thMax = Math.max.apply(null, thAll);
let spanSum = 0, spanCnt = 0;
for (const pack of packs) {
  const t = pack.combos.map((c) => c.theory_success);
  spanSum += Math.max.apply(null, t) - Math.min.apply(null, t); spanCnt++;
}
const spanPP = (spanSum / Math.max(1, spanCnt)) * 100;   // 各图内部理论成功率跨度（平均）
const needN = Math.ceil(4 * pbar * (1 - pbar) / Math.pow(Math.max(0.1, spanPP) / 100, 2));
const overlapAvg = overlapCnt ? overlapSum / overlapCnt : 0;

A('## 跨图表一致结论' + (sameWindow ? '' : '（各图窗口不同，下列数字为跨窗口汇总，仅供参考）'));
A('');
A('1. **各图结构相同**：' + totalCodes + ' 个代码分 ' + groupCount + ' 组各 ' + (groupSizes[0] || 0) + ' 个（各图共用同一套代码与分组，差别只在不含集合映射），每期每组恰好 1 个代码不开出。跨 3 组取 3 码（A×B×C，共 ' + packs[0].combos.length + ' 组）的理论成功率只有 ' + pct(thMin) + '–' + pct(thMax) + '，各图差异极小。');
A('2. **失败几乎全是「3 码全开」**：窗口内总下注 ' + totalBets + ' 次，失败 ' + (failOpen + failClosed) + ' 次（' + pct(failRate) + '），其中「3 码全开」' + failOpen + ' 次（' + pct(failOpen / totalBets) + '），「3 码全不开」' + failClosed + ' 次（' + pct(failClosed / totalBets) + '）——按你的口径，输的时候往往是三个码都中了。');
A('3. **连败没有惯性**：lag1–3 条件失败率分别为 ' + [0, 1, 2].map((i) => pct(lagS[i] / Math.max(1, lagT[i]))).join(' / ') + '，基准 P(失败) = ' + pct(baseS / Math.max(1, baseT)) + '，差异都在噪声范围内 → 「正在连败」不能用来预测下一期，也不必因此回避。');
A('4. **' + rows + ' 期实测排名主要是噪声**：实测抽样 σ ≈ ' + (sigma * 100).toFixed(1) + 'pp，与各图内部理论成功率的结构差异（平均 ±' + (spanPP / 2).toFixed(1) + 'pp）同量级，理论 TOP10 与实测 TOP10 平均只重合 ' + overlapAvg.toFixed(1) + ' 组。要分辨结构差约需 ' + needN + ' 期样本。');
A('5. **真正能改善的是组合结构**（下表为本次窗口实测 + 理论）：');
A('');
A('| 结构 | 组数 | 理论成功率 | 理论失败率 | 实测平均成功率 | 平均 ≥5 期连败次数 | 未来 50 期 ≥7 连败概率 |');
A('| :--- | :---: | :---: | :---: | :---: | :---: | :---: |');
const structAll = {};
for (const pack of packs) for (const k of Object.keys(pack.structures || {})) {
  const s = pack.structures[k];
  if (!structAll[k]) structAll[k] = { n: 0, th: 0, fail: 0, meas: 0, ge5: 0, charts: 0 };
  const t = structAll[k];
  t.n += s.count; t.th += s.theory_success * s.count; t.fail += s.theory_fail * s.count;
  t.meas += s.measured_success * s.count; t.ge5 += s.avg_ge5 * s.count; t.charts++;
}
const structKeys = Object.keys(structAll).sort((a, b) => structAll[b].th / structAll[b].n - structAll[a].th / structAll[a].n);
for (const k of structKeys) {
  const s = structAll[k];
  const avgTh = s.th / s.n, avgFail = s.fail / s.n;
  A('| ' + k + ' | ' + s.n + ' | ' + pct(avgTh) + ' | ' + pct(avgFail) + ' | ' + pct(s.meas / s.n) + ' | ' + (s.ge5 / s.n).toFixed(1) + ' 次 | ' + pct(p7(avgFail, 50)) + ' |');
}
A('');
A('## 选号规则（每期滚动）');
A('');
A('1. 决定组合结构（最重要的杠杆）：按上表理论成功率排序选结构，不要用历史排名当依据。');
A('2. 同一结构内按「理论成功率」排序（由图表不含集合算出），不要用 ' + rows + ' 期历史排名当依据。');
A('3. 多注时挑互不共享代码的组合；同组多个互补子集可同时押，篮子失败率不叠加。');
A('4. 记录每期下注组合与期号，后续新数据用配套 pack 的 flags 逐期回放验证。');
A('');
fs.writeFileSync(path.join(OUT, '下注成功与连败分析-总览.md'), L.join('\n'), 'utf8');
console.log('index -> ' + path.join(OUT, '下注成功与连败分析-总览.md') + '（窗口 ' + winKeys.join(' / ') + '，' + rows + ' 期' + (sameWindow ? '，各图同窗' : '，各图窗口不一致') + '）');
