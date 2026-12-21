// ============================================================
// 기사 정산 (기능 engineerSettle) — 아르떼(조명): 품목별 도급가 × 수량, 사진으로 완료 확인
//   1) 상품관리에서 상품마다 도급가(기사에게 주는 금액, product.contractPrice)
//   2) 기사가 계약의 품목 줄마다 [완료 사진]을 올리면 그 줄은 그 기사가 끝낸 것
//      사진은 시공 사진(stepPhoto)과 같은 표에 lineKey 를 붙여 저장 — 계약에는 줄마다 누가·언제·몇 장만 (c.lineDone)
//   3) 계약의 모든 품목 줄에 사진이 있으면 → 기사마다 '정산 대기' (그 기사 줄의 도급가 × 수량 합)
//   4) 사무실(권한 settle.manage)이 확인 → '정산 완료' (그때 금액을 고정해 c.settles 에 남김, 추가·차감 금액 가능)
//   기간: 보름 단위 (1~15일 / 16일~말일) — 시공 완료일(마지막 품목 사진 날, 한국 날짜) 기준
//   c.lineDone: { [lineKey]: { engineerId, engineerName, at, count, manual? } } — manual: 사무실이 계약 안에서 직접 완료 처리
//   c.settlePrices: { [lineKey]: 금액 } — 이 계약에서만 바꾼 도급가 (없으면 상품관리 도급가)
//   계약 안에서 정산 (기능 settleInContract): 계약 상세 › 시공관리 [기사 정산] 칸에서 품목마다 기사·도급가를 바로 고치고
//     사진이 없어도 사무실이 완료 처리 → 그 자리에서 [정산 완료]·[정산 취소] (settlements.ofContract·editLine)
//   c.settles:  { [engineerId]: { engineerName, base, adjust, memo, amount, lines: [{ name, qty, price }], doneAt, doneBy, invoice } }
//   기사 세금계산서 발행 알림 (기능 settleInvoice): 기사가 보름치 정산 완료 건에 [🧾 계산서 발행했어요]
//     → 그 건마다 invoice: { at, memo, checkedAt, checkedBy } → 사무실 기사정산 화면에 표시, 정산 담당이 [확인]
// ============================================================
import { ApiError, authorize, authorizeEngineer, nowIso, requireFeature } from './core.js';
import { saveDb } from './runtime.js';
import { numberOf } from './numbering.js';
import { addHistory } from './views.js';
import { formatAddress, won } from '../utils/format.js';
import { isDateKey } from '../utils/date.js';
import { addStepPhotos, lineKeysOf, listStepPhotos, removeStepPhoto } from './stepPhotos.js';

export { lineKeysOf };

export const SETTLE_STATE = ['진행 중', '정산 대기', '정산 완료'];
const FEATURE = 'engineerSettle';
const IN_CONTRACT = 'settleInContract'; // 계약 안에서 정산 (세부 기능)

// 한국 날짜 (서버는 UTC 로 돌 수 있어 9시간 더함)
export const kstDate = (iso) => (iso ? new Date(Date.parse(iso) + 9 * 3600000).toISOString().slice(0, 10) : '');

// 내 일정인지 (팀 배정이면 내 팀)
const isMine = (me, s) => (s.assignType === 'team' ? !!me.teamId && s.teamId === me.teamId : s.engineerId === me.engineerId);
// 상품관리 도급가 (contractPrice)
const productPriceOf = (db, c, l) => {
  const p = l.productId && db.products.find((x) => x.id === l.productId && x.companyId === c.companyId);
  return Math.max(0, Number(p?.contractPrice) || 0);
};
// 품목의 도급가: 이 계약에서 바꾼 값(c.settlePrices)이 있으면 그것, 없으면 상품관리 도급가
const priceOf = (db, c, l, key) => {
  const own = key && c.settlePrices?.[key];
  return own != null ? Math.max(0, Number(own) || 0) : productPriceOf(db, c, l);
};

// 계약 하나의 정산 모양 — 기사마다 한 줄 (사진 올린 기사만)
export function settleRowsOf(db, c) {
  const keys = lineKeysOf(c);
  const done = c.lineDone || {};
  const lines = (c.lineItems || []).map((l, i) => {
    const d = done[keys[i]];
    const price = priceOf(db, c, l, keys[i]);
    return { key: keys[i], name: l.name, qty: l.qty || 1, price, amount: price * (l.qty || 1), engineerId: d?.engineerId || null, engineerName: d?.engineerName || '', at: d?.at || '', count: d?.count || 0 };
  });
  const missing = lines.filter((l) => !l.engineerId).length;
  const finishedAt = missing || !lines.length ? '' : lines.reduce((m, l) => (l.at > m ? l.at : m), '');
  const settles = c.settles || {};
  const ids = new Set([...lines.filter((l) => l.engineerId).map((l) => l.engineerId), ...Object.keys(settles).map(Number)]);
  return [...ids].map((engineerId) => {
    const mine = lines.filter((l) => l.engineerId === engineerId);
    const s = settles[engineerId];
    const base = mine.reduce((sum, l) => sum + l.amount, 0);
    return {
      contractId: c.id,
      no: numberOf(db, c),
      customerName: c.customerName,
      category: c.category,
      address: formatAddress(c),
      status: c.status,
      engineerId,
      engineerName: s?.engineerName || mine[0]?.engineerName || db.engineers.find((e) => e.id === engineerId)?.name || '',
      lines: s ? s.lines : mine.map(({ name, qty, price, amount, count }) => ({ name, qty, price, amount, count })),
      totalLines: lines.length,
      missing,
      missingNames: lines.filter((l) => !l.engineerId).map((l) => l.name),
      noPrice: (s ? s.lines : mine).filter((l) => !l.price).length,
      base: s ? s.base : base,
      adjust: s?.adjust || 0,
      memo: s?.memo || '',
      amount: s ? s.amount : base,
      state: s ? '정산 완료' : missing ? '진행 중' : '정산 대기',
      finishedDate: kstDate(finishedAt) || (s ? kstDate(s.doneAt) : ''),
      doneAt: s?.doneAt || '',
      doneDate: kstDate(s?.doneAt), // 정산일 (한국 날짜)
      doneBy: s?.doneBy || '',
      invoiceAt: s?.invoice?.at || '', // 기사가 세금계산서 발행했다고 알린 때 (기능 settleInvoice)
      invoiceMemo: s?.invoice?.memo || '',
      invoiceCheckedAt: s?.invoice?.checkedAt || '',
      invoiceCheckedBy: s?.invoice?.checkedBy || '',
    };
  });
}

// 정산 줄이 기간 안인지 (완료일 기준, 기간이 없으면 진행 중도)
const inPeriod = (r, from, to) => {
  if (!from && !to) return true;
  if (!r.finishedDate) return false; // 진행 중은 기간 지정 없을 때만
  return (!from || r.finishedDate >= from) && (!to || r.finishedDate <= to);
};

// 업체 전체 정산 줄 (기간·상태·기사로 거르기)
function allRows(db, companyId, { from, to, state, engineerId } = {}) {
  const f = isDateKey(from) ? from : '';
  const t = isDateKey(to) ? to : '';
  const out = [];
  db.contracts
    .filter((c) => c.companyId === companyId && !c.deletedAt && (c.lineDone || c.settles))
    .forEach((c) =>
      settleRowsOf(db, c).forEach((r) => {
        if (c.status === '취소' && r.state !== '정산 완료') return; // 취소된 계약은 이미 정산한 것만
        if (engineerId && r.engineerId !== Number(engineerId)) return;
        if (state && r.state !== state) return;
        if (r.state !== '진행 중' && !inPeriod(r, f, t)) return;
        out.push(r);
      }),
    );
  return out.sort((a, b) => (b.finishedDate || '9').localeCompare(a.finishedDate || '9') || b.contractId - a.contractId);
}

// 정산할 계약 찾기 (없으면 오류)
const findSettleContract = (db, user, id) => {
  const c = db.contracts.find((x) => x.id === Number(id) && x.companyId === user.companyId && !x.deletedAt);
  if (!c) throw new ApiError('계약을 찾을 수 없습니다.', 'NOT_FOUND');
  return c;
};

// 사무실: 기사정산 화면 (통계정보 > 기사정산)
export const settlements = {
  // state: '진행 중' | '정산 대기' | '정산 완료' | '' / from·to: 보름 기간 (진행 중은 기간과 상관없이)
  async list(opts = {}) {
    const { db, user } = await authorize('settle.manage');
    requireFeature(db, user, FEATURE);
    return allRows(db, user.companyId, opts);
  },

  // 정산 완료: 지금 금액을 고정 (adjust: 추가 +, 차감 -)
  async confirm(contractId, engineerId, { adjust = 0, memo = '' } = {}) {
    const { db, user } = await authorize('settle.manage');
    requireFeature(db, user, FEATURE);
    const c = findSettleContract(db, user, contractId);
    const row = settleRowsOf(db, c).find((r) => r.engineerId === Number(engineerId));
    if (!row) throw new ApiError('이 계약에 그 기사가 완료한 품목이 없습니다.', 'NOT_FOUND');
    if (row.state === '정산 완료') throw new ApiError('이미 정산 완료된 건입니다.');
    if (row.state === '진행 중') throw new ApiError(`아직 사진이 없는 품목이 있습니다: ${row.missingNames.join(', ')}`);
    const adj = Math.round(Number(adjust) || 0);
    if (Math.abs(adj) > 100000000) throw new ApiError('추가·차감 금액을 확인해 주세요.');
    const amount = row.base + adj;
    if (amount < 0) throw new ApiError('차감 금액이 정산 금액보다 큽니다.');
    c.settles = { ...(c.settles || {}) };
    c.settles[row.engineerId] = {
      engineerName: row.engineerName,
      base: row.base,
      adjust: adj,
      memo: String(memo || '').trim().slice(0, 200),
      amount,
      lines: row.lines.map(({ name, qty, price }) => ({ name, qty, price, amount: price * qty })),
      doneAt: nowIso(),
      doneBy: user.name,
    };
    addHistory(c, user, '기사 정산', [{ label: `${row.engineerName} 기사`, from: '정산 대기', to: `정산 완료 ${won(amount)}${adj ? ` (추가·차감 ${won(adj)})` : ''}` }]);
    c.updatedAt = nowIso();
    saveDb(db);
    return settleRowsOf(db, c).find((r) => r.engineerId === row.engineerId);
  },

  // 그 기사가 올린 품목 완료 사진 (확인용)
  async photos(contractId, engineerId) {
    const { db, user } = await authorize('settle.manage');
    requireFeature(db, user, FEATURE);
    const c = findSettleContract(db, user, contractId);
    const keys = new Set(Object.entries(c.lineDone || {}).filter(([, d]) => d.engineerId === Number(engineerId)).map(([k]) => k));
    return listStepPhotos(db, c).filter((p) => keys.has(p.lineKey));
  },

  // 기사 세금계산서 발행 알림 [확인] / 확인 취소 (기능 settleInvoice)
  async checkInvoice(contractId, engineerId, checked = true) {
    const { db, user } = await authorize('settle.manage');
    requireFeature(db, user, FEATURE);
    requireFeature(db, user, 'settleInvoice');
    const c = findSettleContract(db, user, contractId);
    const s = c.settles?.[Number(engineerId)];
    if (!s?.invoice) throw new ApiError('기사가 세금계산서 발행을 알린 건이 아닙니다.', 'NOT_FOUND');
    c.settles = { ...c.settles, [Number(engineerId)]: { ...s, invoice: { ...s.invoice, checkedAt: checked ? nowIso() : '', checkedBy: checked ? user.name : '' } } };
    addHistory(c, user, '기사 세금계산서', [{ label: `${s.engineerName} 기사`, from: checked ? '발행 알림' : '확인', to: checked ? '확인' : '확인 취소' }]);
    c.updatedAt = nowIso();
    saveDb(db);
    return settleRowsOf(db, c).find((r) => r.engineerId === Number(engineerId));
  },

  // 정산 완료 되돌리기 (잘못 눌렀을 때)
  async cancel(contractId, engineerId) {
    const { db, user } = await authorize('settle.manage');
    requireFeature(db, user, FEATURE);
    const c = findSettleContract(db, user, contractId);
    const s = c.settles?.[Number(engineerId)];
    if (!s) throw new ApiError('정산 완료된 건이 아닙니다.', 'NOT_FOUND');
    c.settles = { ...c.settles };
    delete c.settles[Number(engineerId)];
    if (!Object.keys(c.settles).length) delete c.settles;
    addHistory(c, user, '기사 정산', [{ label: `${s.engineerName} 기사`, from: `정산 완료 ${won(s.amount)}`, to: '정산 취소' }]);
    c.updatedAt = nowIso();
    saveDb(db);
    return { ok: true };
  },

  // 계약 안에서 정산 (기능 settleInContract): 품목 줄마다 완료 기사·도급가 + 기사별 정산 줄 + 고를 기사 목록
  async ofContract(contractId) {
    const { db, user } = await authorize('settle.manage');
    requireFeature(db, user, FEATURE);
    requireFeature(db, user, IN_CONTRACT);
    const c = findSettleContract(db, user, contractId);
    return contractSettleView(db, c);
  },

  // 품목 줄 고치기: engineerId (숫자 = 그 기사가 끝낸 것으로, 0·null = 미완료로) / price (숫자 = 이 계약 도급가, null = 상품관리 값으로)
  //   정산 완료된 기사의 줄은 먼저 [정산 취소] 해야 고침
  async editLine(contractId, lineKey, patch = {}) {
    const { db, user } = await authorize('settle.manage');
    requireFeature(db, user, FEATURE);
    requireFeature(db, user, IN_CONTRACT);
    const c = findSettleContract(db, user, contractId);
    const keys = lineKeysOf(c);
    const i = keys.indexOf(String(lineKey));
    if (i < 0) throw new ApiError('품목 줄을 찾을 수 없습니다.', 'NOT_FOUND');
    const key = keys[i];
    const l = c.lineItems[i];
    const cur = c.lineDone?.[key];
    const locked = (id) => id && c.settles?.[id];
    if (locked(cur?.engineerId)) throw new ApiError(`${cur.engineerName} 기사는 이미 정산 완료되었습니다. 먼저 [정산 취소]를 눌러 주세요.`);
    const changed = [];
    if ('engineerId' in patch) {
      const id = Number(patch.engineerId) || 0;
      if (id) {
        const e = db.engineers.find((x) => x.id === id && x.companyId === user.companyId);
        if (!e) throw new ApiError('기사를 찾을 수 없습니다.', 'NOT_FOUND');
        if (locked(id)) throw new ApiError(`${e.name} 기사는 이미 정산 완료되었습니다. 먼저 [정산 취소]를 눌러 주세요.`);
        if (cur?.engineerId !== id) {
          c.lineDone = { ...(c.lineDone || {}), [key]: { ...(cur || {}), engineerId: id, engineerName: e.name, at: cur?.at || nowIso(), count: cur?.count || 0, manual: true, by: user.name } };
          changed.push({ label: `${l.name} 완료 기사`, from: cur?.engineerName || '미완료', to: e.name });
        }
      } else if (cur) {
        const done = { ...c.lineDone };
        delete done[key];
        if (Object.keys(done).length) c.lineDone = done;
        else delete c.lineDone;
        changed.push({ label: `${l.name} 완료 기사`, from: cur.engineerName, to: '미완료' });
      }
    }
    if ('price' in patch) {
      const before = priceOf(db, c, l, key);
      const prices = { ...(c.settlePrices || {}) };
      if (patch.price == null || patch.price === '') delete prices[key];
      else {
        const n = Math.round(Number(patch.price));
        if (!Number.isFinite(n) || n < 0 || n > 100000000) throw new ApiError('도급가를 확인해 주세요.');
        prices[key] = n;
      }
      if (Object.keys(prices).length) c.settlePrices = prices;
      else delete c.settlePrices;
      const after = priceOf(db, c, l, key);
      if (after !== before) changed.push({ label: `${l.name} 도급가`, from: won(before), to: won(after) });
    }
    if (changed.length) {
      addHistory(c, user, '기사 정산 (계약에서 고침)', changed);
      c.updatedAt = nowIso();
      saveDb(db);
    }
    return contractSettleView(db, c);
  },
};

// 계약 하나의 정산 화면 모양 (계약 상세 › 시공관리 [기사 정산] 칸)
function contractSettleView(db, c) {
  const keys = lineKeysOf(c);
  const done = c.lineDone || {};
  const lines = (c.lineItems || []).map((l, i) => {
    const d = done[keys[i]];
    const qty = l.qty || 1;
    const price = priceOf(db, c, l, keys[i]);
    return {
      key: keys[i],
      name: l.name,
      detail: l.detail || '',
      qty,
      price,
      productPrice: productPriceOf(db, c, l),
      custom: c.settlePrices?.[keys[i]] != null,
      amount: price * qty,
      engineerId: d?.engineerId || null,
      engineerName: d?.engineerName || '',
      count: d?.count || 0,
      install: !!d?.install,
      manual: !!d?.manual,
      settled: !!(d?.engineerId && c.settles?.[d.engineerId]),
    };
  });
  const engineers = db.engineers.filter((e) => e.companyId === c.companyId && e.active !== false).map((e) => ({ id: e.id, name: e.name }));
  return { lines, rows: settleRowsOf(db, c), engineers };
}

// 기사모바일: 품목별 완료 사진 + 내 정산 (engineerApp 에 합쳐짐)
// ============================================================
// 설치 체크 → 정산 (기능 installSettle) — 도면에서 그 품목 줄에 이어진 아이콘을 모두 '설치' 체크하면
//   사진이 없어도 그 줄은 체크한 기사가 끝낸 것 (c.lineDone[줄] = { ..., count: 0, install: true })
//   체크를 하나라도 풀면 설치 체크로만 완료된 줄(사진 0장)은 다시 미완료. 사진으로 완료된 줄·정산 끝난 기사 줄은 건드리지 않음
//   아이콘이 하나도 없는 품목 줄은 예전처럼 사진으로만 완료
// ============================================================
export function syncInstallDone(user, c) {
  const keys = lineKeysOf(c);
  const icons = (c.drawings || []).flatMap((d) => (d.icons || []).map((ic) => ({ line: ic.line, on: !!d.installed?.[ic.id] })));
  const done = { ...(c.lineDone || {}) };
  const changed = [];
  keys.forEach((key, i) => {
    const mine = icons.filter((ic) => ic.line === i);
    const all = mine.length > 0 && mine.every((ic) => ic.on);
    const d = done[key];
    if (all && !d) {
      if (c.settles?.[user.engineerId]) return;
      done[key] = { engineerId: user.engineerId, engineerName: user.name, at: nowIso(), count: 0, install: true };
      changed.push({ label: c.lineItems[i]?.name || key, from: '', to: '설치 체크로 완료' });
    } else if (!all && d?.install && !d.count && !c.settles?.[d.engineerId]) {
      delete done[key];
      changed.push({ label: c.lineItems[i]?.name || key, from: '설치 체크로 완료', to: '미완료' });
    }
  });
  if (!changed.length) return 0;
  if (Object.keys(done).length) c.lineDone = done;
  else delete c.lineDone;
  addHistory(c, user, '품목 완료 (설치 체크)', changed);
  return changed.length;
}

const assignedContract = (db, user, id) => {
  const c = db.contracts.find((x) => x.id === Number(id) && x.companyId === user.companyId && !x.deletedAt);
  if (!c || !c.schedules.some((s) => isMine(user, s))) throw new ApiError('본인에게 배정된 계약이 아닙니다.', 'FORBIDDEN');
  return c;
};

// 사진을 붙일 회차: 내 회차 중 오늘까지 가장 최근 것 (없으면 첫 내 회차)
function myStepIndex(user, c) {
  const today = kstDate(nowIso());
  const mine = c.schedules.map((s, i) => ({ s, i })).filter(({ s }) => isMine(user, s));
  const past = mine.filter(({ s }) => s.date && s.date <= today).sort((a, b) => b.s.date.localeCompare(a.s.date));
  return (past[0] || mine[0])?.i ?? -1;
}

export const engineerSettle = {
  // 계약의 품목 줄 + 누가 완료했는지 (내 줄만 도급가)
  async lineWork(contractId) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, FEATURE);
    const c = assignedContract(db, user, contractId);
    const keys = lineKeysOf(c);
    const settled = !!c.settles?.[user.engineerId];
    return {
      settled,
      lines: (c.lineItems || []).map((l, i) => {
        const d = c.lineDone?.[keys[i]];
        const mine = d?.engineerId === user.engineerId;
        const price = priceOf(db, c, l, keys[i]); // 계약에서 바꾼 도급가 우선 (기능 settleInContract)
        return { key: keys[i], name: l.name, qty: l.qty || 1, done: !!d, mine, by: d?.engineerName || '', count: d?.count || 0, at: d?.at || '', ...(d?.install ? { install: true } : {}), ...(d?.manual ? { manual: true } : {}), ...(mine || !d ? { price, amount: price * (l.qty || 1) } : {}) };
      }),
    };
  },

  // 품목 완료 사진 올리기 → 그 줄은 내가 끝낸 것
  async addLinePhotos(contractId, lineKey, photos = []) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, FEATURE);
    const c = assignedContract(db, user, contractId);
    const keys = lineKeysOf(c);
    const i = keys.indexOf(String(lineKey));
    if (i < 0) throw new ApiError('품목을 찾을 수 없습니다. 화면을 새로 열어 주세요.', 'NOT_FOUND');
    const d = c.lineDone?.[keys[i]];
    if (d && d.engineerId !== user.engineerId) throw new ApiError(`${d.engineerName} 기사님이 이미 완료한 품목입니다.`);
    if (c.settles?.[user.engineerId]) throw new ApiError('이 계약은 정산이 끝났습니다. 바꿀 것이 있으면 사무실에 알려 주세요.');
    const step = myStepIndex(user, c);
    if (step < 0) throw new ApiError('본인에게 배정된 일정이 아닙니다.', 'FORBIDDEN');
    const list = (Array.isArray(photos) ? photos : []).filter(Boolean).map((p) => ({ ...(typeof p === 'string' ? { image: p } : p), item: c.lineItems[i].name }));
    if (!list.length) throw new ApiError('사진을 골라 주세요.');
    addStepPhotos(db, user, c, step, list, { lineKey: keys[i] });
    const count = (db.paymentReceipts || []).filter((r) => r.contractId === c.id && r.lineKey === keys[i]).length;
    c.lineDone = { ...(c.lineDone || {}), [keys[i]]: { engineerId: user.engineerId, engineerName: user.name, at: nowIso(), count } };
    const missing = keys.filter((k) => !c.lineDone[k]).length;
    addHistory(c, user, '품목 완료 사진 (기사)', [{ label: c.lineItems[i].name, from: d ? `${d.count}장` : '', to: `${count}장${missing ? '' : ' — 모든 품목 완료, 정산 대기'}` }]);
    saveDb(db);
    return engineerSettle.lineWork(contractId);
  },

  // 품목 완료 사진 보기 (그 품목 것만)
  async linePhotos(contractId, lineKey) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, FEATURE);
    const c = assignedContract(db, user, contractId);
    return listStepPhotos(db, c).filter((p) => p.lineKey === String(lineKey));
  },

  // 내가 올린 품목 완료 사진 지우기 (0장이 되면 그 품목은 다시 '사진 없음')
  async removeLinePhoto(contractId, photoId) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, FEATURE);
    const c = assignedContract(db, user, contractId);
    const row = (db.paymentReceipts || []).find((r) => r.id === Number(photoId) && r.contractId === c.id && r.lineKey);
    if (!row) throw new ApiError('사진을 찾을 수 없습니다.', 'NOT_FOUND');
    removeStepPhoto(db, user, c, photoId, { onlyMine: true });
    saveDb(db);
    return engineerSettle.lineWork(contractId);
  },

  // 내 정산 (기간: 보름) — 진행 중 / 정산 대기 / 정산 완료
  async mySettlements({ from, to } = {}) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, FEATURE);
    return allRows(db, user.companyId, { from, to, engineerId: user.engineerId }).map(({ address, status, memo, doneBy, invoiceCheckedBy, ...r }) => ({ ...r, memo }));
  },

  // 세금계산서 발행했어요 (기능 settleInvoice): 이 기간 내 정산 완료 건 중 아직 알리지 않은 것 모두 → 사무실 기사정산 화면에 표시
  //   send=false 면 알림 취소 (사무실이 아직 [확인] 안 한 것만)
  async invoiceIssued({ from, to, memo = '', send = true } = {}) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, FEATURE);
    requireFeature(db, user, 'settleInvoice');
    if (!isDateKey(from) || !isDateKey(to)) throw new ApiError('정산 기간을 골라 주세요.');
    const rows = allRows(db, user.companyId, { from, to, state: '정산 완료', engineerId: user.engineerId }).filter((r) => (send ? !r.invoiceAt : r.invoiceAt && !r.invoiceCheckedAt));
    if (!rows.length) throw new ApiError(send ? '이 기간에 계산서를 알릴 정산 완료 건이 없습니다.' : '취소할 알림이 없습니다. (사무실이 이미 확인한 건은 취소할 수 없습니다)');
    const note = String(memo || '').trim().slice(0, 200);
    const at = nowIso();
    rows.forEach((r) => {
      const c = db.contracts.find((x) => x.id === r.contractId);
      const s = c.settles[user.engineerId];
      const { invoice, ...rest } = s; // eslint-disable-line no-unused-vars
      c.settles = { ...c.settles, [user.engineerId]: send ? { ...rest, invoice: { at, memo: note, checkedAt: '', checkedBy: '' } } : rest };
      addHistory(c, user, '기사 세금계산서', [{ label: `${s.engineerName} 기사`, from: send ? '-' : '발행 알림', to: send ? `발행 알림 (${won(s.amount)}원)` : '알림 취소' }]);
      c.updatedAt = at;
    });
    saveDb(db);
    return { count: rows.length, amount: rows.reduce((sum, r) => sum + r.amount, 0) };
  },
};
