import { pathToFileURL } from 'node:url';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  import('./cli.mjs').then(({ main }) => main(['render-card', ...process.argv.slice(2)]));
}

const style = '.jjp{background:#FAF7F2;color:#2A2927;border-radius:14px;padding:14px;font:14px/1.6 system-ui;overflow-wrap:anywhere}.jjp strong{background:#F5C96B;padding:2px 7px;border-radius:5px}.jjp section{border-top:1px solid #2A292722;margin-top:9px;padding-top:7px}.jjp small{display:block;font-size:12px}.jjp footer{margin-top:10px;font-size:12px;color:#665F55}';

function menu(day) {
  const names = [...day.items].sort((a, b) => b.protein - a.protein).slice(0, 4)
    .map(item => item.name.replace(/[（(][^）)]*[）)]/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return names.join(' · ') || (day.items.length ? '自选食物' : '仅底盘');
}

function escapeText(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function renderPlateCardHtml({ evalRes: { days, summary: s } }) {
  const money = value => value == null ? '未计价' : `¥${value.toFixed(2)}`;
  const header = `<article class="jjp"><style>${style}</style><header><strong>${days.length} 日膳食方案</strong><br>日均蛋白 ${s.avgProtein}g · ${s.avgKcal} 大卡<small>食用折算 ${money(s.totalEatCost)} · 预计结账 ${money(s.totalCheckoutCost)}${s.hasUnpricedItems ? '（部分未计价）' : ''}</small></header>`;
  const footer = '<footer>打开附件网页，调整份量、查看完整拼盘与采购清单。</footer></article>';
  const row = (d, name) => {
    const ok = d.passed && d.kcalStatus === 'ok' && !d.sodiumMaybeHigh && !d.missing.kcal;
    return `<section><b style="color:${ok ? '#28754B' : '#C55A10'}" title="${ok ? '达标' : '预警'}">●</b> Day ${d.day}　${name}<small>${d.protein}g · ${d.kcal} 大卡 · ${money(d.selCost)}${d.sodiumMaybeHigh ? ' · 钠可能偏高' : ''}</small></section>`;
  };
  // Keep the byte budget after escaping, including the CLI's trailing newline.
  const limit = days.length <= 3 ? 2500 : 4000;
  const fixed = header + days.map(d => row(d, '')).join('') + footer;
  const budget = Math.min(120, Math.floor((limit - Buffer.byteLength(fixed) - 1) / days.length));
  return header + days.map(d => {
    let name = '';
    for (const char of menu(d)) {
      const next = name + escapeText(char);
      if (Buffer.byteLength(next) > budget - 3) return row(d, name + '…');
      name = next;
    }
    return row(d, name);
  }).join('') + footer;
}
