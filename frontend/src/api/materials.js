// ============================================================
// 자재 요청 (기능 materialRequest)
//   기사(기사모바일)나 사무실이 계약(현장)마다 "이 자재 필요해요"를 남김 → 자재 담당(권한 material.manage)이 처리
//   서로 답글을 주고받고 상태(요청 → 준비 중 → 발송 완료 / 불가)를 바꿈 — "됐냐 안 됐냐"를 기사가 바로 봄
//   계약의 materials: [{ id, stepIndex, items, needDate, note, status, byKind, byId, byName, at, updatedAt,
//                        replies: [{ at, byKind, byName, text }], engNew, officeNew }]
//     engNew: 사무실이 답하거나 상태를 바꿨는데 기사가 아직 안 봄 / officeNew: 기사가 새로 요청·답글
// ============================================================
import { ApiError, authorizeAny, authorizeEngineer, nowIso, requireFeature } from './core.js';
import { saveDb } from './runtime.js';
import { can } from '../auth/permissions.js';
import { formatAddress } from '../utils/format.js';
import { isDateKey } from '../utils/date.js';
import { drawingMaterialText } from './drawings.js';

export const MATERIAL_STATUS = ['요청', '준비 중', '발송 완료', '불가'];
const OPEN = new Set(['요청', '준비 중']);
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
    return { count: n };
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
  async update(contractId, reqId, { status, reply } = {}) {
    const { db, user } = await office();
    const c = officeContract(db, user, contractId);
    const r = findReq(c, reqId);
    let changed = addReply(r, user, 'office', reply);
    if (status && status !== r.status) {
      if (!MATERIAL_STATUS.includes(status)) throw new ApiError('상태가 올바르지 않습니다.');
      if (!can(user, 'material.manage')) throw new ApiError('자재 요청 처리 권한이 없습니다.', 'FORBIDDEN');
      r.replies = r.replies || [];
      r.replies.push({ at: nowIso(), byKind: 'office', byName: user.name, text: `상태: ${r.status} → ${status}`, system: true });
      r.status = status;
      changed = true;
    }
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

