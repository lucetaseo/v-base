// ============================================================
// 시공 확인 서명 (기능 workConfirm)
//   시공이 모두 끝나면 고객이 '시공을 확인했습니다'에 서명 — 기사님 휴대폰(engineerApp.confirmWork) 또는 고객 페이지(customerApp.confirmWork)
//   계약의 workConfirm: { at, name, note, via: 'engineer'|'customer', by }
//   서명 그림은 사진 표(paymentReceipts) kind 'workConfirm' 한 줄 — 계약 목록이 무거워지지 않게 따로
//   사무실: 계약 상세 > 시공관리에서 보기(contracts.workConfirmSign)·지우기(contracts.clearWorkConfirm)
// ============================================================
import { ApiError, nowIso, requireFeature } from './core.js';
import { nextId } from './runtime.js';
import { addHistory } from './views.js';
import { hasFeature } from '../constants.js';

export const WORK_CONFIRM_KIND = 'workConfirm';
const SIGN_MAX = 500000; // 서명 그림 글자 수 (약 370KB)

// 서명받을 수 있는 때: 시공완료 계약, 또는 날짜 잡힌 회차가 모두 끝남
export function workConfirmReady(c) {
  if (c.deletedAt || c.status === '취소') return false;
  if (c.status === '시공완료') return true;
  const steps = (c.schedules || []).filter((s) => s.date);
  return steps.length > 0 && steps.every((s) => s.mobileStatus === '시공완료');
}

// 고객·기사 화면에 보낼 모양 — 기능이 꺼져 있으면 null
export const workConfirmView = (company, c) =>
  hasFeature(company, 'workConfirm') ? { ready: workConfirmReady(c), at: c.workConfirm?.at || '', name: c.workConfirm?.name || '' } : null;

// 서명 저장 (saveDb 는 부른 쪽에서)
export function saveWorkConfirm(db, c, { name, signature, note } = {}, { via, by }) {
  requireFeature(db, c.companyId, 'workConfirm');
  if (c.workConfirm) throw new ApiError('이미 시공 확인 서명을 받았습니다.');
  if (!workConfirmReady(c)) throw new ApiError('시공이 모두 끝난 뒤에 서명할 수 있습니다.');
  const who = String(name || '').trim().slice(0, 30);
  if (!who) throw new ApiError('서명하시는 분의 성함을 입력해 주세요.');
  const image = String(signature || '');
  if (!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(image) || image.length > SIGN_MAX) throw new ApiError('서명을 다시 해 주세요.');
  const at = nowIso();
  const memo = String(note || '').trim().slice(0, 300);
  c.workConfirm = { at, name: who, note: memo, via, by };
  c.updatedAt = at;
  db.paymentReceipts = (db.paymentReceipts || []).filter((r) => !(r.contractId === c.id && r.kind === WORK_CONFIRM_KIND));
  db.paymentReceipts.push({ id: nextId(db, 'paymentReceipts'), companyId: c.companyId, contractId: c.id, paymentId: null, kind: WORK_CONFIRM_KIND, image, createdAt: at });
  addHistory(c, { id: null, name: `고객(${who})`, role: 'CUSTOMER' }, '시공 확인 서명', [
    { label: '서명한 곳', from: '', to: via === 'engineer' ? `기사 휴대폰 (${by})` : '고객 페이지' },
    ...(memo ? [{ label: '남긴 말', from: '', to: memo }] : []),
  ]);
}
