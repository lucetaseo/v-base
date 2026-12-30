// AS 보증기간 계산 (기능 asWarranty) — 화면과 서버(기사모바일)가 같이 씀
//   업체 warranty: { categories: { 조명: 24 }, products: { [상품번호]: 36 } } — 개월, 상품에 정한 기간이 먼저, 0·없음은 '안 정함'
//   보증 시작 = 시공이 모두 끝난 계약의 마지막 시공일(없으면 시공완료 처리한 날), 끝나는 날 당일까지 무상
export const WARRANTY_MAX = 240; // 최대 20년

// 날짜 + n개월 (없는 날은 그 달 마지막 날: 8/31 + 6개월 → 2/28)
export function addMonths(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0));
  return `${last.getUTCFullYear()}-${String(last.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last.getUTCDate())).padStart(2, '0')}`;
}

// 보증 시작일 → { start } 또는 { reason: 'working' 시공 전·중 | 'noDate' 시공일 없음 }
function startOf(c) {
  const steps = (c.schedules || []).filter((s) => s?.date);
  const done = c.status === '시공완료' || (steps.length > 0 && steps.every((s) => s.mobileStatus === '시공완료'));
  if (!done) return { reason: 'working' };
  const start = steps.map((s) => s.date).sort().at(-1) || String(c.completedDate || '').slice(0, 10);
  return start ? { start } : { reason: 'noDate' };
}

// 계약 한 건의 보증 → { reason } 또는 { start, items: [{ name, months, end }] } (취소한 계약은 null)
export function warrantyOf(c, settings) {
  if (!c || c.status === '취소' || !settings) return null; // 보증기간을 한 번도 안 정한 업체는 표시 안 함
  const byCategory = Number(settings?.categories?.[c.category]) || 0;
  const lines = (c.lineItems || []).filter((l) => l.name);
  const items = (lines.length ? lines : [{ name: c.category || '시공' }]).map((l) => ({ name: l.name, months: Number(settings?.products?.[l.productId]) || byCategory }));
  if (!items.some((x) => x.months)) return { reason: 'unset' };
  const { start, reason } = startOf(c);
  if (!start) return { reason };
  return { start, items: items.map((x) => ({ ...x, end: x.months ? addMonths(start, x.months) : '' })) };
}

// 그날(AS 접수일) 기준 판단 → { kind: 'free' 무상 | 'paid' 유상 | 'mixed' 품목마다 다름 | 'none' 알 수 없음, label, detail: [품목별 한 줄] }
export function judgeWarranty(w, date) {
  if (!w) return null;
  if (w.reason) return { kind: 'none', label: { working: '시공 완료 전', noDate: '시공일 없음', unset: '보증기간 안 정함' }[w.reason], detail: [] };
  const groups = new Map(); // 끝나는 날이 같은 품목끼리
  w.items.forEach((x) => groups.set(x.end, [...new Set([...(groups.get(x.end) || []), x.name])]));
  const rows = [...groups].sort((a, b) => b[0].localeCompare(a[0]));
  const free = rows.filter(([end]) => end && date <= end);
  const kind = free.length === rows.length ? 'free' : free.length || rows.some(([end]) => !end) ? 'mixed' : 'paid';
  const one = rows.length === 1;
  const text = ([end, names]) => `${names.join('·')} ${!end ? '기간 안 정함' : date <= end ? `무상 (${end}까지)` : `유상 (${end} 끝남)`}`;
  const label = kind === 'free' ? `무상 · ${rows.at(-1)[0]}까지` : kind === 'paid' ? `유상 · ${rows[0][0]} 보증 끝남` : '품목마다 다름';
  return { kind, label, detail: one ? [] : rows.map(text) };
}
