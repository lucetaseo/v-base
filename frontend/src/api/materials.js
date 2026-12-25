// ============================================================
// 자재 요청 (기능 materialRequest)
//   기사(기사모바일)나 사무실이 계약(현장)마다 "이 자재 필요해요"를 남김 → 자재 담당(권한 material.manage)이 처리
//   서로 답글을 주고받고 상태(요청 → 준비 중 → 발송 완료 / 불가)를 바꿈 — "됐냐 안 됐냐"를 기사가 바로 봄
//   계약의 materials: [{ id, stepIndex, items, needDate, note, status, byKind, byId, byName, at, updatedAt,
//                        replies: [{ at, byKind, byName, text }], engNew, officeNew }]
//     engNew: 사무실이 답하거나 상태를 바꿨는데 기사가 아직 안 봄 / officeNew: 기사가 새로 요청·답글
//   배송 상태 (기능 materialShipping): [→ 발송 완료] 때 택배사·송장번호·도착 예정일 → r.ship
//     r.ship: { carrier, trackingNo, eta, at, byName, arrivedAt, arrivedBy } — 기사(또는 사무실)가 [📦 도착 확인]
//     화면 표시: 발송 완료 + 도착 전 = '🚚 배송 중', 도착 후 = '✅ 도착' / 발송 완료에서 벗어나면 배송 정보도 지움
// ============================================================
import { ApiError, authorizeAny, authorizeEngineer, nowIso, requireFeature } from './core.js';
import { nextId, saveDb } from './runtime.js';
import { can, ROLES } from '../auth/permissions.js';
import { formatAddress } from '../utils/format.js';
import { isDateKey, today } from '../utils/date.js';
import { hasFeature } from '../constants.js';
import { drawingMaterialText } from './drawings.js';

export const MATERIAL_STATUS = ['요청', '준비 중', '발송 완료', '불가'];
const OPEN = new Set(['요청', '준비 중']);
const SHIP_FEATURE = 'materialShipping';
const md = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '');
// 배송 정보 입력 정리 (택배사·송장번호·도착 예정일)
function cleanShip(input = {}) {
  const carrier = String(input.carrier || '').trim().slice(0, 30);
  const trackingNo = String(input.trackingNo || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const eta = isDateKey(input.eta) ? input.eta : '';
  return { carrier, trackingNo, eta };
}
// 배송 정보 한 줄 글 (답글 기록용)
const shipText = (v) => [v.carrier, v.trackingNo && `송장 ${v.trackingNo}`, v.eta && `도착 예정 ${md(v.eta)}`].filter(Boolean).join(' · ');
// 도착 확인 (기사·사무실 공통): 발송 완료인 요청만
function markArrived(r, who, kind, arrived) {
  if (r.status !== '발송 완료') throw new ApiError('발송 완료된 요청만 도착 확인할 수 있습니다.');
  const on = arrived !== false;
  if (!!r.ship?.arrivedAt === on) return false;
  r.ship = { ...(r.ship || {}), arrivedAt: on ? nowIso() : '', arrivedBy: on ? who.name : '' };
  r.replies = r.replies || [];
  r.replies.push({ at: nowIso(), byKind: kind, byName: who.name, text: on ? '📦 도착 확인' : '도착 확인 취소', system: true });
  return true;
}
const MAX_PER_CONTRACT = 50;

// 내 일정인지 (팀 배정이면 내 팀)
const isMine = (me, s) => (s.assignType === 'team' ? !!me.teamId && s.teamId === me.teamId : s.engineerId === me.engineerId);
// 우리 업체의 살아 있는 계약 (휴지통 제외)
const live = (db, user) => db.contracts.filter((c) => c.companyId === user.companyId && !c.deletedAt);

// 입력 검사·정리 (자재 내용은 꼭)
function cleanInput(input = {}) {
  const items = String(input.items || '').trim().slice(0, 1000);
  if (!items) throw new ApiError('필요한 자재를 적어 주세요. (예: 실링팬 코타 1개, 식탁등 2개)');
  const needDate = isDateKey(input.needDate) ? input.needDate : '';
  return { items, needDate, note: String(input.note || '').trim().slice(0, 500) };
}

// 화면용 요청 한 줄 (계약·현장·회차 정보 포함)
function rowOf(c, r) {
  const s = c.schedules?.[r.stepIndex];
  return {
    contractId: c.id,
    customerName: c.customerName,
    category: c.category,
    address: formatAddress(c),
    workDate: s?.date || '',
    ...r,
    replies: r.replies || [],
  };
}

// 계약 안의 요청 찾기 (없으면 오류)
function findReq(c, reqId) {
  const r = (c.materials || []).find((x) => x.id === Number(reqId));
  if (!r) throw new ApiError('자재 요청을 찾을 수 없습니다.', 'NOT_FOUND');
  return r;
}

// 요청 추가 (계약마다 최대 개수)
function addRequest(c, who, kind, input) {
  const v = cleanInput(input);
  c.materials = c.materials || [];
  if (c.materials.length >= MAX_PER_CONTRACT) throw new ApiError(`자재 요청은 계약 1건당 ${MAX_PER_CONTRACT}개까지입니다.`);
  const stepIndex = Number.isInteger(Number(input.stepIndex)) && c.schedules?.[Number(input.stepIndex)] ? Number(input.stepIndex) : 0;
  const r = {
    id: Math.max(0, ...c.materials.map((x) => x.id)) + 1,
    stepIndex,
    ...v,
    status: '요청',
    byKind: kind,
    byId: who.id,
    byName: who.name,
    at: nowIso(),
    updatedAt: nowIso(),
    replies: [],
    engNew: kind === 'office',
    officeNew: kind === 'engineer',
  };
  c.materials.push(r);
  c.updatedAt = nowIso();
  return r;
}

// 답글 달기 (빈 글은 무시)
function addReply(r, who, kind, text) {
  const t = String(text || '').trim().slice(0, 500);
  if (!t) return false;
  r.replies = r.replies || [];
  if (r.replies.length >= 100) throw new ApiError('답글이 너무 많습니다. 새 요청으로 남겨 주세요.');
  r.replies.push({ at: nowIso(), byKind: kind, byName: who.name, text: t });
  return true;
}

// ---------------- 자재 발송 → 재고 빼기 (기능 materialStock, 재고 stocks 도 켜져 있어야) ----------------
//   자재 담당이 [→ 발송 완료] 때 재고 품목·수량을 고르면 재고에 '사용'으로 기록 (메모 '자재 발송: 고객')
//   요청에는 r.stockUsed: [{ stockId, name, qty, moveId }] — 상태를 발송 완료에서 다른 것으로 되돌리면 그 기록도 지움(재고 되돌림)
const stockOn = (db, user) => {
  const co = db.companies.find((x) => x.id === user.companyId);
  return hasFeature(co, 'stocks') && hasFeature(co, 'materialStock');
};
const stockLeft = (item) =>
  Math.round([...(item.moves || [])].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id).reduce((q, m) => (m.type === '실사' ? m.qty : m.type === '입고' ? q + m.qty : q - m.qty), 0) * 100) / 100;
// 계약 대비 재고 (기능 stockShortage): 상품을 연결한 재고 품목마다 앞으로 시공할 계약에 드는 수량
//   앞으로 시공할 계약 = 시공완료·취소 빼고, 오늘 이후 시공일이 잡힌 것 → [{ id, need, short, contracts: [{ id, customerName, date, qty }] }]
export function stockNeeds(db, user) {
  const t = today();
  const upcoming = live(db, user)
    .filter((c) => c.status !== '시공완료' && c.status !== '취소')
    .map((c) => ({ c, date: (c.schedules || []).map((s) => s.date).filter((d) => d && d >= t).sort()[0] || '' }))
    .filter((x) => x.date);
  return (db.stocks || [])
    .filter((r) => r.companyId === user.companyId && r.active !== false && (r.productIds || []).length)
    .map((r) => {
      const ids = new Set(r.productIds);
      const contracts = upcoming
        .map(({ c, date }) => ({ id: c.id, customerName: c.customerName, date, qty: (c.lineItems || []).filter((l) => ids.has(Number(l.productId))).reduce((n, l) => n + (Number(l.qty) || 0), 0) }))
        .filter((x) => x.qty > 0)
        .sort((a, b) => a.date.localeCompare(b.date));
      const need = contracts.reduce((n, x) => n + x.qty, 0);
      return { id: r.id, need, short: Math.max(0, Math.round((need - stockLeft(r)) * 100) / 100), contracts };
    });
}
// 남은 자재 창을 볼 수 있는지 (기능 materialStockView + 재고 stocks): 업체 관리자 · 자재 담당 주소로 들어온 운영자 · 재고 권한 직원
const canSeeStock = (db, user) => {
  const co = db.companies.find((x) => x.id === user.companyId);
  return hasFeature(co, 'stocks') && hasFeature(co, 'materialStockView') && (user.role === ROLES.ADMIN || !!user.superId || can(user, 'stock.manage'));
};
function takeStock(db, user, c, r, picks) {
  const list = (Array.isArray(picks) ? picks : []).slice(0, 20).map((p) => ({ id: Number(p?.stockId), qty: Math.round(Number(p?.qty) * 100) / 100 })).filter((p) => p.id && p.qty > 0);
  const used = [];
  list.forEach((p) => {
    const item = (db.stocks || []).find((x) => x.id === p.id && x.companyId === user.companyId && x.active !== false);
    if (!item) throw new ApiError('재고 품목을 찾을 수 없습니다. 화면을 새로 열어 주세요.', 'NOT_FOUND');
    item.moves = item.moves || [];
    const moveId = nextId(db, 'stockMoves');
    item.moves.push({ id: moveId, date: today(), type: '사용', qty: p.qty, memo: `자재 발송: ${c.customerName || ''}`.trim(), material: `${c.id}:${r.id}`, by: user.id, at: nowIso() });
    item.updatedAt = nowIso();
    used.push({ stockId: item.id, name: [item.name, item.spec].filter(Boolean).join(' '), unit: item.unit || '개', qty: p.qty, moveId });
  });
  if (!used.length) return '';
  r.stockUsed = used;
  return `재고에서 뺌: ${used.map((u) => `${u.name} ${u.qty}${u.unit}`).join(', ')}`;
}
function returnStock(db, user, r) {
  if (!r.stockUsed?.length) return '';
  r.stockUsed.forEach((u) => {
    const item = (db.stocks || []).find((x) => x.id === u.stockId && x.companyId === user.companyId);
    if (item) item.moves = (item.moves || []).filter((m) => m.id !== u.moveId);
  });
  const text = `재고 되돌림: ${r.stockUsed.map((u) => `${u.name} ${u.qty}${u.unit}`).join(', ')}`;
  delete r.stockUsed;
  return text;
}

// ---------------- 사무실 · 자재 담당 ----------------
// 자재 담당 화면 (상단 [자재요청]): 처리 권한(material.manage) 또는 계약 조회 권한
async function office() {
  const ctx = await authorizeAny(['material.manage', 'contract.view']);
  requireFeature(ctx.db, ctx.user, 'materialRequest');
  return ctx;
}
// 사무실이 볼 계약 찾기
const officeContract = (db, user, id) => {
  const c = live(db, user).find((x) => x.id === Number(id));
  if (!c) throw new ApiError('계약을 찾을 수 없습니다.', 'NOT_FOUND');
  return c;
};

export const materials = {
  // 발송 때 고를 재고 품목 (기능 materialStock) — [{ id, name, spec, unit, qty }], 꺼져 있으면 []
  async stockItems() {
    const { db, user } = await office();
    if (!stockOn(db, user) || !can(user, 'material.manage')) return [];
    return (db.stocks || [])
      .filter((x) => x.companyId === user.companyId && x.active !== false)
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
      .map((x) => ({ id: x.id, name: x.name, spec: x.spec || '', unit: x.unit || '개', qty: stockLeft(x) }));
  },
  // 남은 자재 창 (기능 materialStockView): 재고 품목마다 남은 수량 · 앞으로 시공에 드는 수량 · 부족 표시 (보기만)
  //   need: 연결 상품 기준 필요 수량 (기능 stockShortage 가 꺼졌거나 연결 상품이 없으면 null)
  async stockBoard() {
    const { db, user } = await office();
    if (!canSeeStock(db, user)) throw new ApiError('남은 자재를 볼 권한이 없습니다.', 'FORBIDDEN');
    const co = db.companies.find((x) => x.id === user.companyId);
    const needs = new Map(hasFeature(co, 'stockShortage') ? stockNeeds(db, user).map((n) => [n.id, n]) : []);
    return (db.stocks || [])
      .filter((x) => x.companyId === user.companyId && x.active !== false)
      .map((x) => {
        const qty = stockLeft(x);
        const n = needs.get(x.id);
        const minQty = Number(x.minQty) || 0;
        return { id: x.id, name: x.name, spec: x.spec || '', category: x.category || '', unit: x.unit || '개', qty, minQty, need: n ? n.need : null, short: n?.short || 0, low: qty <= 0 || (minQty > 0 && qty <= minQty) || !!n?.short };
      })
      .sort((a, b) => Number(b.low) - Number(a.low) || a.name.localeCompare(b.name, 'ko') || a.spec.localeCompare(b.spec, 'ko'));
  },
  // 도면 수량으로 자재 요청 채우기 (기능 drawingMaterial) → { text, count } — 화면이 요청 칸에 넣고 사람이 고쳐서 보냄
  async drawingItems(contractId) {
    const { db, user } = await office();
    requireFeature(db, user, 'drawings');
    requireFeature(db, user, 'drawingMaterial');
    return drawingMaterialText(officeContract(db, user, contractId));
  },
  // state: 'open'(요청·준비 중) | 'done'(발송 완료·불가) | '' 전체 / contractId: 한 계약만
  async list({ state = 'open', contractId } = {}) {
    const { db, user } = await office();
    const out = [];
    live(db, user)
      .filter((c) => !contractId || c.id === Number(contractId))
      .forEach((c) =>
        (c.materials || []).forEach((r) => {
          if (state === 'open' && !OPEN.has(r.status)) return;
          if (state === 'done' && OPEN.has(r.status)) return;
          out.push(rowOf(c, r));
        }),
      );
    return out.sort((a, b) => (a.needDate || a.workDate || '9999').localeCompare(b.needDate || b.workDate || '9999') || String(a.at).localeCompare(String(b.at)));
  },
  // 처리할 것 수 (메뉴 빨간 숫자): 요청 상태 + 기사가 새로 답글 단 것
  async count() {
    const { db, user } = await office();
    let n = 0;
    live(db, user).forEach((c) => (c.materials || []).forEach((r) => (r.status === '요청' || (r.officeNew && OPEN.has(r.status))) && (n += 1)));
    return { count: n, stock: canSeeStock(db, user) }; // stock: [📦 남은 자재] 단추를 보일지
  },
  // 사무실이 자재 요청 남기기
  async create(contractId, input = {}) {
    const { db, user } = await office();
    const c = officeContract(db, user, contractId);
    const r = addRequest(c, user, 'office', input);
    saveDb(db);
    return rowOf(c, r);
  },
  // 상태 바꾸기 + 답글 (둘 중 하나만도 됨) — 처리 권한(material.manage) 있는 사람만 상태를 바꿈
  //   stock: [{ stockId, qty }] — '발송 완료'로 바꿀 때 재고에서 뺄 품목 (기능 materialStock)
  //   ship: { carrier, trackingNo, eta } — 배송 정보 (발송 완료 때나 그 뒤 고칠 때, 기능 materialShipping) / arrived: true·false 도착 확인
  async update(contractId, reqId, { status, reply, stock, ship, arrived } = {}) {
    const { db, user } = await office();
    const c = officeContract(db, user, contractId);
    const r = findReq(c, reqId);
    if (ship || arrived != null) requireFeature(db, user, SHIP_FEATURE);
    let changed = addReply(r, user, 'office', reply);
    if (status && status !== r.status) {
      if (!MATERIAL_STATUS.includes(status)) throw new ApiError('상태가 올바르지 않습니다.');
      if (!can(user, 'material.manage')) throw new ApiError('자재 요청 처리 권한이 없습니다.', 'FORBIDDEN');
      r.replies = r.replies || [];
      r.replies.push({ at: nowIso(), byKind: 'office', byName: user.name, text: `상태: ${r.status} → ${status}`, system: true });
      // 재고 연결 (기능 materialStock): 발송 완료면 고른 품목을 빼고, 발송 완료에서 벗어나면 되돌림
      const note = status === '발송 완료' ? (stock?.length && stockOn(db, user) ? takeStock(db, user, c, r, stock) : '') : returnStock(db, user, r);
      if (note) r.replies.push({ at: nowIso(), byKind: 'office', byName: user.name, text: note, system: true });
      r.status = status;
      if (status !== '발송 완료') delete r.ship; // 발송 완료에서 벗어나면 배송 정보도 지움
      changed = true;
    }
    // 배송 정보 (기능 materialShipping): 발송 완료인 요청에만
    if (ship) {
      if (!can(user, 'material.manage')) throw new ApiError('자재 요청 처리 권한이 없습니다.', 'FORBIDDEN');
      if (r.status !== '발송 완료') throw new ApiError('발송 완료로 바꿀 때 배송 정보를 넣어 주세요.');
      const v = cleanShip(ship);
      const before = r.ship || {};
      if (v.carrier !== (before.carrier || '') || v.trackingNo !== (before.trackingNo || '') || v.eta !== (before.eta || '')) {
        r.ship = { ...before, ...v, at: nowIso(), byName: user.name };
        r.replies.push({ at: nowIso(), byKind: 'office', byName: user.name, text: `🚚 배송 정보: ${shipText(v) || '(지움)'}`, system: true });
        changed = true;
      }
    }
    if (arrived != null && markArrived(r, user, 'office', arrived)) changed = true;
    if (!changed) throw new ApiError('답글이나 바꿀 상태를 골라 주세요.');
    r.updatedAt = nowIso();
    r.officeNew = false;
    r.engNew = true;
    c.updatedAt = nowIso();
    saveDb(db);
    return rowOf(c, r);
  },
};

// ---------------- 특이 자재 달력 (기능 materialCalendar) ----------------
//   상품관리에서 '특이 자재'(실링팬·식탁등 등)로 표시한 상품이 든 계약만, 시공일(회차) 기준으로 달력에
//   자재 담당이 회차마다 [발송] 체크 → 계약의 specialShip: { [회차]: { at, byName } }
// 계약의 특이 자재 품목들 (이름 ×수량)
function specialLines(db, c) {
  const special = new Set(db.products.filter((p) => p.companyId === c.companyId && p.special).map((p) => p.id));
  return (c.lineItems || []).filter((l) => l.productId && special.has(Number(l.productId))).map((l) => ({ name: l.name, qty: Number(l.qty) || 1 }));
}
export const specialMaterials = {
  // from~to 시공일의 특이 자재 일정 [{ contractId, stepIndex, date, time, customerName, address, items, shipped }]
  async calendar({ from = '', to = '' } = {}) {
    const { db, user } = await office();
    requireFeature(db, user, 'materialCalendar');
    const out = [];
    live(db, user)
      .filter((c) => c.status !== '취소')
      .forEach((c) => {
        const items = specialLines(db, c);
        if (!items.length) return;
        (c.schedules || []).forEach((s, stepIndex) => {
          if (!s.date || (from && s.date < from) || (to && s.date > to)) return;
          const ship = c.specialShip?.[stepIndex] || null;
          out.push({ contractId: c.id, stepIndex, date: s.date, time: s.time || s.ampm || '', customerName: c.customerName, address: formatAddress(c), category: c.category, items, shipped: !!ship, shippedAt: ship?.at || '', shippedBy: ship?.byName || '' });
        });
      });
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.customerName.localeCompare(b.customerName, 'ko'));
  },
  // 발송 체크 / 풀기 (자재 요청 처리 권한)
  async setShipped(contractId, stepIndex, shipped = true) {
    const { db, user } = await office();
    requireFeature(db, user, 'materialCalendar');
    if (!can(user, 'material.manage')) throw new ApiError('자재 요청 처리 권한이 없습니다.', 'FORBIDDEN');
    const c = officeContract(db, user, contractId);
    const i = Number(stepIndex);
    if (!Number.isInteger(i) || !c.schedules?.[i]) throw new ApiError('시공 회차를 찾을 수 없습니다.', 'NOT_FOUND');
    const next = { ...(c.specialShip || {}) };
    if (shipped) next[i] = { at: nowIso(), byName: user.name };
    else delete next[i];
    c.specialShip = next;
    c.updatedAt = nowIso();
    saveDb(db);
    return { shipped: !!shipped };
  },
};

// ---------------- 기사모바일 ----------------
async function engineer() {
  const ctx = await authorizeEngineer();
  requireFeature(ctx.db, ctx.user, 'materialRequest');
  return ctx;
}
// 기사에게 배정된 계약만
const assignedContract = (db, me, id) => {
  const c = live(db, me).find((x) => x.id === Number(id));
  if (!c || !c.schedules.some((s) => isMine(me, s))) throw new ApiError('본인에게 배정된 계약이 아닙니다.', 'FORBIDDEN');
  return c;
};

export const engineerMaterials = {
  // 도면 수량으로 자재 요청 채우기 (기능 drawingMaterial) — 내게 배정된 계약만
  async drawingMaterialItems(contractId) {
    const { db, user } = await engineer();
    requireFeature(db, user, 'drawings');
    requireFeature(db, user, 'drawingMaterial');
    return drawingMaterialText(assignedContract(db, user, contractId));
  },
  // 내 자재 요청: 내가 남긴 것 + 내게 배정된 계약에 사무실이 남긴 것 (contractId 주면 그 계약만)
  async materialRequests({ contractId } = {}) {
    const { db, user } = await engineer();
    const out = [];
    live(db, user)
      .filter((c) => (!contractId || c.id === Number(contractId)) && c.schedules.some((s) => isMine(user, s)))
      .forEach((c) => (c.materials || []).forEach((r) => out.push(rowOf(c, r))));
    return out.sort((a, b) => String(b.updatedAt || b.at).localeCompare(String(a.updatedAt || a.at)));
  },
  // 기사가 자재 요청 남기기
  async requestMaterial(contractId, input = {}) {
    const { db, user } = await engineer();
    const c = assignedContract(db, user, contractId);
    const r = addRequest(c, user, 'engineer', input);
    saveDb(db);
    return rowOf(c, r);
  },
  // [📦 도착 확인] (기능 materialShipping) — 발송 완료된 요청, 내게 배정된 계약만
  async materialArrived(contractId, reqId, arrived = true) {
    const { db, user } = await engineer();
    requireFeature(db, user, SHIP_FEATURE);
    const c = assignedContract(db, user, contractId);
    const r = findReq(c, reqId);
    if (markArrived(r, user, 'engineer', arrived)) {
      r.officeNew = true;
      r.updatedAt = nowIso();
      c.updatedAt = nowIso();
    }
    r.engNew = false;
    saveDb(db);
    return rowOf(c, r);
  },
  // 답글 (reply 비우면 '봤음'만 표시)
  async replyMaterial(contractId, reqId, reply) {
    const { db, user } = await engineer();
    const c = assignedContract(db, user, contractId);
    const r = findReq(c, reqId);
    const added = addReply(r, user, 'engineer', reply);
    if (added) {
      r.officeNew = true;
      r.updatedAt = nowIso();
    }
    r.engNew = false;
    saveDb(db);
    return rowOf(c, r);
  },
};

