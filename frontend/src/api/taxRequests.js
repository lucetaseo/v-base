// ============================================================
// 고객 현금영수증 · 세금계산서 요청 (기능 taxRequest)
//   고객 페이지에서 요청 → 계약의 현금영수증/세금계산서 칸이 '발행요청' → 사무실(회계)이 국세청에서 발급 후 [발급 완료]
//   계약의 taxRequest: { kind, number, name, email, memo, photoCount, requestedAt, doneAt, doneByName }
//     kind '현금영수증': number = 휴대폰번호 또는 사업자번호 / '세금계산서': number = 사업자번호, name = 상호, email = 계산서 받을 메일
//   상태는 계약의 기존 칸(cashReceipt / taxInvoice: 발행요청 · 발행완료)을 그대로 씀 — 계약 수정 화면에서 바꿔도 같이 바뀜
//   사업자등록증 사진: paymentReceipts 표에 kind 'bizCert' (계약 목록에는 싣지 않고 볼 때만 읽음)
// ============================================================
import { ApiError, nowIso } from './core.js';
import { digitsOnly } from '../utils/format.js';

export const TAX_KINDS = ['현금영수증', '세금계산서'];
export const BIZ_CERT_KIND = 'bizCert';
// 요청 종류 → 계약에 저장하는 칸 이름
export const taxField = (kind) => (kind === '세금계산서' ? 'taxInvoice' : 'cashReceipt');

// 요청 상태: '' (요청 없음) / '요청' / '완료'
export function taxStateOf(c) {
  const r = c.taxRequest;
  if (!r || !TAX_KINDS.includes(r.kind)) return '';
  return c[taxField(r.kind)] === '발행완료' ? '완료' : '요청';
}

// 고객 입력 → 깨끗한 값 (틀리면 안내 오류)
export function cleanTaxInput(input = {}) {
  const kind = String(input.kind || '');
  if (!TAX_KINDS.includes(kind)) throw new ApiError('현금영수증 또는 세금계산서를 골라 주세요.');
  const number = digitsOnly(input.number);
  const name = String(input.name || '').trim().slice(0, 60);
  const email = String(input.email || '').trim().slice(0, 100);
  const memo = String(input.memo || '').trim().slice(0, 300);
  if (kind === '현금영수증') {
    if (number.length < 10 || number.length > 11) throw new ApiError('현금영수증 받을 휴대폰번호 또는 사업자번호(10자리)를 입력해 주세요.');
  } else {
    if (number.length !== 10) throw new ApiError('사업자등록번호 10자리를 입력해 주세요.');
    if (!name) throw new ApiError('상호(회사 이름)를 입력해 주세요.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError('세금계산서를 받을 이메일 주소를 입력해 주세요.');
  }
  return { kind, number, name, email: kind === '세금계산서' ? email : '', memo };
}

// 고객 화면에 보낼 요청 내용 (기능이 꺼졌으면 null)
export function taxRequestView(c) {
  const r = c.taxRequest;
  if (!r) return null;
  return { kind: r.kind, number: r.number, name: r.name || '', email: r.email || '', memo: r.memo || '', photoCount: r.photoCount || 0, requestedAt: r.requestedAt, state: taxStateOf(c), doneAt: r.doneAt || '' };
}

// 사무실 목록 한 줄
export function taxRequestRow(c, extra = {}) {
  const r = c.taxRequest;
  return {
    contractId: c.id,
    customerName: c.customerName,
    customerPhone: c.customerPhone,
    category: c.category,
    kind: r.kind,
    number: r.number,
    name: r.name || '',
    email: r.email || '',
    memo: r.memo || '',
    photoCount: r.photoCount || 0,
    requestedAt: r.requestedAt,
    state: taxStateOf(c),
    doneAt: r.doneAt || '',
    doneByName: r.doneByName || '',
    ...extra,
  };
}

// 사무실 [발급 완료] / [완료 취소]
export function setTaxDone(c, user, done) {
  const r = c.taxRequest;
  if (!r) throw new ApiError('고객 요청이 없는 계약입니다.', 'NOT_FOUND');
  const field = taxField(r.kind);
  const before = c[field] || '';
  c[field] = done ? '발행완료' : '발행요청';
  c.taxRequest = { ...r, doneAt: done ? nowIso() : '', doneByName: done ? user.name : '' };
  return { field, before, after: c[field] };
}
