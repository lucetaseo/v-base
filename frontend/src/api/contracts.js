// ============================================================
// 계약 / 전자서명 / 알림톡 / 통계
//   GET/POST/PATCH/DELETE /api/contracts ...
// ============================================================

import { WORK_CONFIRM_KIND, saveWorkConfirm, workConfirmView } from './workConfirm.js';
import { loadDb, saveDb, nextId, publicBaseUrl, clientInfo, getSession, setSession, alimtalkGateway, hashPassword, ocrGateway } from './runtime.js';
import { ApiError, authorize, authorizeAny, clone, companyOf, findContract, findReadableContract, ownsContract, readableContracts, requireFeature, isLoginIdTaken, nowIso, validatePassword, visibleContracts } from './core.js';
import { addHistory, assigneeOf, contractListView, contractView, hideAmounts } from './views.js';
import { addStepPhotos, listStepPhotos, removeStepPhoto, updateStepPhoto } from './stepPhotos.js';
import { confirmDrawing, contractInstallCount, copyDrawings, copyTypePlans, customerDrawingList, drawingSources, lineLooks, listDrawings, productLines, removeDrawing, saveAsTypePlan, saveDrawing, typePlansFor } from './drawings.js';
import { addContractFile, contractFileList, customerDocsOf, removeContractFile, setCustomerDocs, confirmContractFile } from './customerDocs.js';
import { assertAssignable } from './schedule.js';
import { BIZ_CERT_KIND, TAX_KINDS, cleanTaxInput, setTaxDone, taxField, taxRequestRow, taxRequestView, taxStateOf } from './taxRequests.js';
import { invalidateNumbers, numberOf } from './numbering.js';
import { drawingInfoOf, iconImagesOf, infoPhotoOf } from './drawingInfo.js';
import { can, ROLES, DATA_SCOPES, DEFAULT_MANAGER_PERMISSIONS, isOwnScopeOnly } from '../auth/permissions.js';
import {
  ASSIGN_TYPES,
  companyCategories,
  hasFeature,
  bankText,
  COMPANY_DOC_FIELDS,
  PAINT_PLACES,
  ESIGN_STATUS,
  MAX_SCHEDULE_STEPS,
  ISSUE_STATUS,
  PAYMENT_KINDS,
  PAYMENT_METHODS,
  RECEIPT_TYPES,
  RECEPTION_TYPES,
  WORK_STATUS,
  WORK_TYPES,
  contractTermsFor,
  signTogetherOf,
  DEPARTMENTS,
  POSITIONS,
  PRODUCT_KINDS,
} from '../constants.js';
import { inRange, isDateKey, isoToDateKey, today } from '../utils/date.js';
import { digitsOnly, formatAddress, formatPhone, won } from '../utils/format.js';
import { calcAmounts, firstScheduleDate, timeLabel } from '../utils/contract.js';
import { ALIMTALK_TEMPLATES } from '../utils/alimtalk.js';
import { categoriesFromName, legacyKeys } from '../utils/legacyImport.js';
import { OWNER_FIX, ownerFixKey } from './ownerFixData.js';

// ------------------------------------------------------------
// 검색
// ------------------------------------------------------------

// 검색 기준 날짜 (계약일 / 시공일들 / 등록일 등) — 여러 개면 목록으로
const contractDateOf = (c, dateType) => {
  switch (dateType) {
    case 'contractDate':
      return [c.contractDate];
    case 'scheduleDate':
      return (c.schedules || []).map((s) => s.date);
    case 'completedDate':
      return [c.completedDate];
    case 'canceledDate':
      return [c.canceledDate];
    case 'moveInDate':
      return [c.moveInDate];
    case 'createdAt':
      return [isoToDateKey(c.createdAt)];
    default:
      return [];
  }
};

// 계약 하나가 검색 조건(기간·구분·상태·이름 등)에 맞는지
export function matchesFilter(c, f) {
  if (f.startDate || f.endDate) {
    const dates = contractDateOf(c, f.dateType || 'contractDate');
    if (!dates.some((d) => inRange(d, f.startDate, f.endDate))) return false;
  }
  if (f.aptName && !c.aptName.includes(f.aptName.trim())) return false;
  if (f.dong && c.dong !== f.dong.trim()) return false;
  if (f.ho && c.ho !== f.ho.trim()) return false;
  if (f.customerName && !c.customerName.includes(f.customerName.trim())) return false;
  if (f.phone) {
    const d = digitsOnly(f.phone);
    if (!digitsOnly(c.customerPhone).includes(d) && !digitsOnly(c.customerPhone2).includes(d)) return false;
  }
  if (f.brand && c.brand !== f.brand) return false;
  if (f.category && c.category !== f.category) return false;
  if (f.workType && c.workType !== f.workType) return false;
  if (f.receptionType && c.receptionType !== f.receptionType) return false;
  if (f.status && c.status !== f.status) return false;
  if (f.esignStatus && c.esign?.status !== f.esignStatus) return false;
  if (f.ownerId && c.ownerId !== Number(f.ownerId)) return false;
  if (f.engineerId && !(c.schedules || []).some((s) => s.engineerId === Number(f.engineerId))) return false;
  return true;
}

// 최근 1년만 받기 (기능 recentList): 계약 목록은 기본으로 최근 1년 — 계약이 쌓여도 목록 받는 양이 늘지 않게
//   1년 지난 계약도 끝나지 않은 것(시공완료·취소가 아님)·최근에 고친 것·시공일이 1년 안인 것은 보임
//   이름·연락처·현장 검색이나 기간을 넣으면 전체에서 찾음 / allYears: 화면의 [전체 보기]
//   계약 번호는 그대로 (번호는 전체 계약의 계약일 순서로 계산)
export const RECENT_DAYS = 365;
const SEARCH_KEYS = ['startDate', 'endDate', 'aptName', 'dong', 'ho', 'customerName', 'phone'];
// '최근 목록' 기준 날짜 (오늘 − RECENT_DAYS)
function recentCutoff() {
  const d = new Date(Date.now() - RECENT_DAYS * 86400000);
  return d.toISOString().slice(0, 10);
}
// 최근 목록만 보여 줄지 (기능 recentList, 검색어·휴지통·AS·전체 연도면 아님)
export function usesRecentOnly(company, f = {}) {
  return hasFeature(company, 'recentList') && !f.allYears && !f.trash && !f.as && !SEARCH_KEYS.some((k) => String(f[k] || '').trim());
}
// 최근 목록에 넣을 계약인지 (진행 중이거나 최근에 계약·수정)
export function isRecentContract(c, cutoff = recentCutoff()) {
  if (c.status !== '시공완료' && c.status !== '취소') return true; // 진행 중인 계약은 오래돼도 보임
  if ((c.contractDate || '') >= cutoff) return true;
  if ((c.updatedAt || c.createdAt || '').slice(0, 10) >= cutoff) return true;
  return (c.schedules || []).some((s) => (s.date || '') >= cutoff);
}

// 정렬 (번호가 붙은 화면용 데이터 기준). 번호 = 계약일 순서
const byNo = (a, b) => (a.no ?? 0) - (b.no ?? 0) || a.id - b.id;
const SORTERS = {
  no_desc: (a, b) => byNo(b, a),
  no_asc: byNo,
  contractDate_desc: (a, b) => byNo(b, a), // 이전 버전 저장값 호환
  contractDate_asc: byNo,
  scheduleDate_asc: (a, b) =>
    (firstScheduleDate(a) || '9999').localeCompare(firstScheduleDate(b) || '9999') || byNo(b, a),
};

// 짧은 문자열 지문 (변경 확인용, 보안용 아님)
function shortHash(text) {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// ------------------------------------------------------------
// 입력 정규화 + 검증 (서버 검증에 해당)
// ------------------------------------------------------------

// 목록에 있는 값만 받고 아니면 기본값
const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);

// 입력받은 시공 회차들을 정리 (우리 업체 기사·팀만, 기사 보고 내용은 이전 값 유지)
function normalizeSchedules(db, user, input = [], prev = []) {
  const companyId = user.companyId;
  const engineerIds = new Set(db.engineers.filter((e) => e.companyId === companyId).map((e) => e.id));
  const teamIds = new Set(db.teams.filter((t) => t.companyId === companyId && t.kind === '시공팀').map((t) => t.id));
  const out = input.slice(0, MAX_SCHEDULE_STEPS).map((s, i) => {
    const assignType = s.assignType === ASSIGN_TYPES.TEAM ? ASSIGN_TYPES.TEAM : ASSIGN_TYPES.ENGINEER;
    const old = prev[i] || {};
    return {
      date: isDateKey(s.date) ? s.date : '',
      time: /^\d{2}:\d{2}$/.test(s.time || '') ? s.time : '',
      ampm: s.time ? '' : oneOf(s.ampm, ['AM', 'PM', 'ANY'], ''), // ANY = 시간 무관
      assignType,
      engineerId: assignType === ASSIGN_TYPES.ENGINEER && engineerIds.has(Number(s.engineerId)) ? Number(s.engineerId) : null,
      teamId: assignType === ASSIGN_TYPES.TEAM && teamIds.has(Number(s.teamId)) ? Number(s.teamId) : null,
      memo: s.memo || '',
      // 모바일웹 보고값은 기사만 변경 (화면 입력값 무시)
      mobileStatus: old.mobileStatus || '',
      mobileMemo: old.mobileMemo || '',
      reportedAt: old.reportedAt || null,
      reportedBy: old.reportedBy || '',
      ...(old.workRecord ? { workRecord: old.workRecord } : {}), // 기사 시공 기록도 기사만 변경
      ...(old.photoCount ? { photoCount: old.photoCount } : {}), // 시공 사진 장수 (사진은 따로 저장 — stepPhotos.js)
      ...(old.photosArchived ? { photosArchived: old.photosArchived } : {}), // 시공 사진 정리(내려받아 지움) 기록
    };
  });
  if (!out.length) out.push(normalizeSchedules(db, user, [{}])[0]);
  return out;
}

// 회차의 날짜·시간·배정을 한 줄 글자로 (바뀌었는지 비교용)
const scheduleKey = (s) => [s?.date, s?.time, s?.ampm, s?.assignType, s?.engineerId, s?.teamId].join('|');

// 바뀐 회차만 배정 가능한지 검사 (휴무·겹침 등)
function assertSchedulesAssignable(db, user, schedules, prev = [], contractId) {
  schedules.forEach((s, i) => {
    if (scheduleKey(s) === scheduleKey(prev[i])) return; // 바뀐 회차만 검사
    assertAssignable(db, user.companyId, s, { contractId, stepIndex: i });
  });
}

// 화면에서 받은 계약 내용을 검사·정리해 저장할 모양으로 (권한 없는 칸은 기존 값 유지)
function normalizeContractInput(db, user, data, existing) {
  const company = db.companies.find((c) => c.id === user.companyId);
  const brands = company.brands?.length ? company.brands : [company.name];
  const paint = hasFeature(company, 'paintContract'); // 신화탄성 탄성·페인트 계약서 칸 (시공장소·품질보증·구역, AS 보장, 후기 페이백)

  // 계약자명은 등록 후 수정 불가
  const customerName = existing ? existing.customerName : String(data.customerName || '').trim();
  if (!customerName) throw new ApiError('고객명을 입력해 주세요.');
  if (digitsOnly(data.customerPhone).length < 10) throw new ApiError('고객 연락처①을 올바르게 입력해 주세요.');
  if (data.customerPhone2 && digitsOnly(data.customerPhone2).length < 10) throw new ApiError('고객 연락처②를 올바르게 입력해 주세요.');
  if (!String(data.aptName || '').trim()) throw new ApiError('현장(아파트명)을 입력해 주세요.');
  if (!isDateKey(data.contractDate)) throw new ApiError('계약일을 선택해 주세요.');
  if (!brands.includes(data.brand)) throw new ApiError('브랜드를 선택해 주세요.');

  // 계약담당: 관리자는 직원 중 선택, 실장은 본인(수정 시 기존 담당 유지)
  let ownerId = existing ? existing.ownerId : user.id;
  if (user.role === 'ADMIN' && data.ownerId) {
    const staff = db.users.find((u) => u.id === Number(data.ownerId) && u.companyId === user.companyId);
    if (!staff) throw new ApiError('계약담당자를 선택해 주세요.');
    ownerId = staff.id;
  }

  // 계약승인: 쓰지 않음 (승인 기능 삭제) — 새 계약은 '승인', 예전 계약은 저장된 값 그대로 둠 (화면에 안 나옴)
  const approval = existing?.approval || '승인';

  const status = oneOf(data.status, WORK_STATUS, '미정');
  // 시공 구분: 업체에 정한 목록 (운영자가 정함) + 고치는 계약의 원래 구분은 목록에서 빠졌어도 그대로 허용
  const coCats = companyCategories(db.companies.find((c) => c.id === user.companyId));
  const okCats = existing?.category && !coCats.includes(existing.category) ? [...coCats, existing.category] : coCats;
  const out = {
    brand: data.brand,
    category: oneOf(data.category, okCats, okCats[0]),
    workType: oneOf(data.workType, WORK_TYPES, WORK_TYPES[0]),
    receptionType: oneOf(data.receptionType, RECEPTION_TYPES, RECEPTION_TYPES[0]),
    customerName,
    customerPhone: formatPhone(data.customerPhone),
    customerPhone2: data.customerPhone2 ? formatPhone(data.customerPhone2) : '',
    // 주 연락처: 2 면 연락처②가 주 연락처 (없으면 ①)
    primaryPhone: Number(data.primaryPhone) === 2 && data.customerPhone2 ? 2 : 1,
    ownerId,
    aptName: data.aptName.trim(),
    dong: String(data.dong || '').trim(),
    ho: String(data.ho || '').trim(),
    aptType: String(data.aptType || '').trim(),
    area: String(data.area || '').trim(),
    contractDate: data.contractDate,
    moveInDate: isDateKey(data.moveInDate) ? data.moveInDate : '',
    approval,
    // 시공일자·기사배정은 schedule.edit 권한(관리자는 항상)이 있을 때만 — 없으면 원래 일정 그대로 (새 계약은 빈 일정)
    //   업체 기능 스위치 scheduleLock 을 끄면 예전처럼 계약 수정 권한으로 일정도 입력
    schedules: can(user, 'schedule.edit') || !hasFeature(companyOf(db, user), 'scheduleLock')
      ? normalizeSchedules(db, user, data.schedules, existing?.schedules)
      : existing
        ? clone(existing.schedules || [])
        : normalizeSchedules(db, user, [{}]),
    status,
    completedDate: status === '시공완료' ? (isDateKey(data.completedDate) ? data.completedDate : today()) : '',
    canceledDate: status === '취소' ? (isDateKey(data.canceledDate) ? data.canceledDate : today()) : '',
    cancelReason: status === '취소' ? String(data.cancelReason || '').trim() : '',
    items: data.items || '',
    engineerNote: data.engineerNote || '', // 기사전달사항 (기사모바일에 표시)
    taxInvoice: oneOf(data.taxInvoice, ISSUE_STATUS, ''),
    cashReceipt: oneOf(data.cashReceipt, ISSUE_STATUS, ''),
    happyCallMemo: data.happyCallMemo || '',
    memo: data.memo || '',
    customerNote: String(data.customerNote || '').slice(0, 1000), // 고객 참고사항 (계약서·서명 화면에 고객에게 표시)
    // 세대 참고 링크 (기능 householdLinks): [{ title, url }] 최대 10개, http(s) 주소만 — 기능 꺼진 업체는 예전 값 그대로
    ...(hasFeature(companyOf(db, user), 'householdLinks') ? { links: cleanLinks(data.links) } : {}),
    // 신화탄성 양식: AS 보장범위(곰팡이·들뜸) / 시공후기 페이백 — 기능 꺼진 업체는 넣지 않음 (수정 때는 예전 값 그대로)
    ...(paint ? { asCoverage: !!data.asCoverage, reviewPayback: !!data.reviewPayback } : {}),
  };
  if (status === '취소' && !out.cancelReason) throw new ApiError('취소 사유를 입력해 주세요.');

  if (can(user, 'contract.amount')) {
    const blank = (l) => !String(l.name || '').trim();
    // 완전히 빈 줄은 무시, 금액·내용이 있는데 상품명이 없으면 막음 (조용히 버리면 금액이 사라짐)
    if ((data.lineItems || []).some((l) => blank(l) && (Number(l.unitPrice) || String(l.detail || '').trim()))) throw new ApiError('상품명이 비어 있는 줄이 있습니다. 상품명을 입력하거나 그 줄을 삭제해 주세요.');
    out.lineItems = (data.lineItems || [])
      .filter((l) => !blank(l))
      .map((l) => ({
        productId: l.productId ? Number(l.productId) : null,
        // 계약 등록 화면에서 [패키지] / [추가시공품목] 칸 구분 — 화면이 보낸 경우만 (예전 줄은 화면이 상품 구분으로 판단)
        ...(l.kind === '추가시공품목' || l.kind === '패키지' ? { kind: l.kind } : {}),
        name: String(l.name).trim(),
        detail: l.detail || '',
        qty: Math.max(1, Math.floor(Number(l.qty) || 1)),
        unitPrice: Math.max(0, Number(l.unitPrice) || 0),
        // 신화탄성 양식: 시공장소 체크 / 품질보증(A/S 기간) / 비고(구역)
        ...(paint && Array.isArray(l.places) && l.places.length ? { places: PAINT_PLACES.filter((p) => l.places.includes(p)) } : {}),
        ...(paint && String(l.warranty || '').trim() ? { warranty: String(l.warranty).trim().slice(0, 30) } : {}),
        ...(paint && String(l.zone || '').trim() ? { zone: String(l.zone).trim().slice(0, 100) } : {}),
      }));
    // 상품내역이 있으면 시공총액은 상품 합계로 자동 계산
    out.totalAmount = out.lineItems.length
      ? out.lineItems.reduce((s, l) => s + l.qty * l.unitPrice, 0)
      : Math.max(0, Number(data.totalAmount) || 0);
    out.discount = Math.max(0, Number(data.discount) || 0);
    out.voucher = Math.max(0, Number(data.voucher) || 0);
    out.discountReason = String(data.discountReason || '').trim().slice(0, 100);
    if (out.discount + out.voucher > out.totalAmount) throw new ApiError('할인/상품권 금액이 시공총액보다 큽니다.');
    const input = (data.payments || []).filter((p) => Number(p.amount));
    // 입금 번호: 원래 있던 입금만 번호 유지, 새 줄은 예전에 쓴 적 없는 번호
    //   (지운 입금의 번호를 다시 쓰면 그 입금의 영수증 사진이 새 입금에 붙어 보이던 문제 방지)
    const known = new Set((existing?.payments || []).map((p) => p.id));
    let nextPid = existing ? usedPaymentId(db, existing) : 0;
    const seen = new Set();
    out.payments = input.map((p) => {
      let id = Number(p.id) || 0;
      if (!known.has(id) || seen.has(id)) id = ++nextPid;
      seen.add(id);
      const was = (existing?.payments || []).find((x) => x.id === id);
      return normalizePayment({ ...p, byName: was ? was.byName || '' : user.name }, id); // 확인자: 처음 등록한 사람 그대로
    });
  } else if (Array.isArray(data.lineItems)) {
    // 금액 권한이 없어도 시공선택(패키지·추가시공품목)은 가능 — 가격은 화면에서 안 보이므로 서버가 정함
    //   이미 있던 줄(같은 상품·이름)은 원래 가격·수량 그대로, 새로 고른 상품은 상품관리 가격, 직접입력은 0원
    //   할인·상품권·입금은 바꾸지 않음
    const blank = (l) => !String(l.name || '').trim();
    if (data.lineItems.some((l) => blank(l) && String(l.detail || '').trim())) throw new ApiError('상품명이 비어 있는 줄이 있습니다. 상품명을 입력하거나 그 줄을 삭제해 주세요.');
    const prev = existing?.lineItems || [];
    const used = new Set();
    out.lineItems = data.lineItems
      .filter((l) => !blank(l))
      .map((l) => {
        const name = String(l.name).trim();
        const productId = l.productId ? Number(l.productId) : null;
        const k = prev.findIndex((x, j) => !used.has(j) && x.name === name && (x.productId || null) === productId);
        if (k >= 0) used.add(k);
        const product = productId && db.products.find((x) => x.id === productId && x.companyId === user.companyId);
        return {
          productId,
          ...(l.kind === '추가시공품목' || l.kind === '패키지' ? { kind: l.kind } : {}),
          name,
          detail: l.detail || '',
          qty: k >= 0 ? prev[k].qty || 1 : 1,
          unitPrice: k >= 0 ? prev[k].unitPrice || 0 : Math.max(0, Number(product?.price) || 0),
        };
      });
    out.totalAmount = out.lineItems.length ? out.lineItems.reduce((sum, l) => sum + l.qty * l.unitPrice, 0) : existing ? existing.totalAmount || 0 : 0;
    const off = (Number(existing?.discount) || 0) + (Number(existing?.voucher) || 0);
    if (off > out.totalAmount) throw new ApiError('할인/상품권 금액이 시공총액보다 커집니다. 관리자에게 금액 조정을 요청해 주세요.');
  }
  return out;
}

// 입금 1건 정규화. 카드번호는 뒤 4자리만 저장 (전체 카드번호 저장 금지)
// 세대 참고 링크: 제목 + http(s) 주소, 최대 10개 (빈 줄·잘못된 주소는 버림)
export const LINKS_MAX = 30; // 세대 참고 링크 최대 (아르떼 요청으로 10 → 30)
// 세대 참고 링크 정리 (제목 50자·주소 500자, http(s) 주소만)
function cleanLinks(list) {
  return (Array.isArray(list) ? list : [])
    .map((l) => ({ title: String(l?.title || '').trim().slice(0, 50), url: String(l?.url || '').trim().slice(0, 500) }))
    .filter((l) => /^https?:\/\/\S+$/i.test(l.url))
    .slice(0, LINKS_MAX)
    .map((l) => ({ title: l.title || l.url.replace(/^https?:\/\//i, '').slice(0, 50), url: l.url }));
}

// 입금 한 건 검사·정리 (금액은 0보다 커야 함)
function normalizePayment(p, id) {
  const amount = Math.round(Number(p.amount) || 0);
  if (amount <= 0) throw new ApiError('입금액을 입력해 주세요.');
  return {
    id,
    date: isDateKey(p.date) ? p.date : today(),
    kind: oneOf(p.kind, PAYMENT_KINDS, PAYMENT_KINDS[0]),
    method: oneOf(p.method, PAYMENT_METHODS, PAYMENT_METHODS[0]),
    amount,
    payerName: String(p.payerName || '').trim().slice(0, 30),
    approvalNo: String(p.approvalNo || '').trim().slice(0, 30),
    bankOrCard: String(p.bankOrCard || '').trim().slice(0, 30),
    cardLast4: String(p.cardLast4 || '').replace(/\D/g, '').slice(-4),
    receipt: oneOf(p.receipt, RECEIPT_TYPES, RECEIPT_TYPES[0]),
    memo: String(p.memo || '').slice(0, 200),
    byName: String(p.byName || '').slice(0, 30), // 입금을 확인(등록)한 사람
    hasReceipt: !!p.hasReceipt, // 영수증 사진 첨부 여부 (사진은 paymentReceipts 에 따로 저장)
    receiptCount: Math.max(0, Math.floor(Number(p.receiptCount) || 0)) || (p.hasReceipt ? 1 : 0), // 첨부 사진 수
    createdAt: p.createdAt || nowIso(),
  };
}


// ------------------------------------------------------------
// 입금 영수증 사진 (카드 영수증 등) — 계약 데이터와 따로 저장
// ------------------------------------------------------------
const RECEIPT_MAX = 3 * 1024 * 1024; // 사진 1장 최대 약 3MB (화면에서 줄여서 올림)

// 영수증 사진 형식·크기 검사
function checkReceiptImage(img) {
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(img))) throw new ApiError('사진 파일(jpg, png)만 첨부할 수 있습니다.');
  if (img.length > RECEIPT_MAX) throw new ApiError('사진이 너무 큽니다. 다시 찍거나 작은 사진으로 올려 주세요.');
}

const RECEIPTS_PER_PAYMENT = 5; // 입금 1건당 사진 최대 장수

// 입금 한 건의 영수증 사진들
const receiptsOf = (db, c, payment) => (db.paymentReceipts || []).filter((r) => r.contractId === c.id && r.paymentId === payment.id);

// 입금의 사진 바꾸기
//   add: 새로 붙일 사진들(data URL), remove: 지울 사진 번호들
//   image(예전 방식): 문자열이면 전부 이 사진 1장으로 교체, null 이면 전부 삭제
function changeReceipts(db, user, c, payment, { add = [], remove = [], image } = {}) {
  db.paymentReceipts = db.paymentReceipts || [];
  const mine = (r) => r.contractId === c.id && r.paymentId === payment.id;
  if (image !== undefined) {
    db.paymentReceipts = db.paymentReceipts.filter((r) => !mine(r));
    if (image) add = [image, ...add];
  }
  const removeIds = new Set((remove || []).map(Number));
  if (removeIds.size) db.paymentReceipts = db.paymentReceipts.filter((r) => !(mine(r) && removeIds.has(r.id)));
  const list = (add || []).filter(Boolean);
  if (receiptsOf(db, c, payment).length + list.length > RECEIPTS_PER_PAYMENT) {
    throw new ApiError(`영수증 사진은 입금 1건당 ${RECEIPTS_PER_PAYMENT}장까지 첨부할 수 있습니다.`);
  }
  list.forEach((img) => {
    checkReceiptImage(img);
    db.paymentReceipts.push({ id: nextId(db, 'paymentReceipts'), companyId: user.companyId, contractId: c.id, paymentId: payment.id, image: img, createdAt: nowIso() });
  });
  payment.receiptCount = receiptsOf(db, c, payment).length;
  payment.hasReceipt = payment.receiptCount > 0;
}

// 화면에서 보낸 입금 정보 → 사진 변경 내용
const receiptChangesOf = (payment) => ({
  add: Array.isArray(payment.receiptImages) ? payment.receiptImages : [],
  remove: Array.isArray(payment.removeReceiptIds) ? payment.removeReceiptIds : [],
  image: payment.receiptImage,
});

// 저장된 사진 수로 입금의 사진 표시를 맞춤 (계약 수정 시 화면 값 대신 실제 값 사용)
function syncReceiptCounts(db, c) {
  (c.payments || []).forEach((p) => {
    p.receiptCount = receiptsOf(db, c, p).length;
    p.hasReceipt = p.receiptCount > 0;
  });
}

// 이 계약에서 지금까지 쓴 가장 큰 입금 번호 (지금 입금 + 남아 있는 영수증 사진)
function usedPaymentId(db, c) {
  const photoIds = (db.paymentReceipts || []).filter((r) => r.contractId === c.id && r.paymentId).map((r) => Number(r.paymentId) || 0);
  return Math.max(0, ...(c.payments || []).map((p) => Number(p.id) || 0), ...photoIds);
}

// 계약의 입금 내역에서 사라진 입금의 사진 정리
function cleanReceipts(db, c) {
  if (!db.paymentReceipts) return;
  const ids = new Set((c.payments || []).map((p) => p.id));
  db.paymentReceipts = db.paymentReceipts.filter((r) => r.contractId !== c.id || r.kind || ids.has(r.paymentId)); // kind 있는 사진(실물 계약서·AS)은 입금과 무관
}

const CUSTOMER_LINKS_VERSION = 1;

// ---------------- 실물(종이) 계약서 사진 ----------------
//   영수증 사진과 같은 표(paymentReceipts)에 kind 'contractPaper' 로 저장 — 계약 목록에는 싣지 않고 열 때만 읽음
//   사무실(계약 보기 권한)과 배정된 기사(기사모바일, 보기만)가 봄 — 고객 화면에는 나오지 않음
//   나중에 사진에서 고객명·연락처를 읽어 채우는 기능(글자 인식)도 이 사진을 씀
const PAPER_KIND = 'contractPaper';
export const PAPER_PHOTOS_MAX = 10;
// 계약의 실물 계약서 사진들
const paperPhotosOf = (db, c) => (db.paymentReceipts || []).filter((r) => r.contractId === c.id && r.kind === PAPER_KIND);

// ---------------- AS 사진 ----------------
//   AS 접수 때 함께 올린 사진 (하자 부위 등). 같은 표(paymentReceipts)에 kind 'asPhoto', asIndex(몇 번째 AS 회차, 0부터)로 저장
//   회차에는 사진 장수만(photoCount) 남기고, 사진은 볼 때만 읽음
const AS_KIND = 'asPhoto';
export const AS_PHOTOS_MAX = 10; // AS 한 회차 사진 최대 (한 번에 보내는 건 AS_PHOTOS_PER_SEND 장씩 — 요청 용량 한도)
export const AS_PHOTOS_PER_SEND = 5;
// 계약의 AS 사진들
const asPhotosOf = (db, c) => (db.paymentReceipts || []).filter((r) => r.contractId === c.id && r.kind === AS_KIND);

// 같은 계약 묶음: 같은 계약자 + 같은 현장(아파트/동/호)의 시공들
const groupKey = (c) => [c.customerId, c.aptName, c.dong, c.ho].join('|');

// 고객에게 한 장으로 보내는 계약서 묶음
//   - 같은 고객(이름+전화번호) · 같은 회사(브랜드) · 같은 현장 · 같은 계약일의 줄눈·청소 계약끼리, 조명·목공·전선 계약끼리 (constants 의 signTogetherOf)
//   - 나노코팅 등 다른 구분, 다른 브랜드는 따로 한 장
//   - 서명 전: 그중 아직 서명 안 된 계약 전부 / 서명 후: 그때 함께 서명한 계약들 (같은 서명 링크)
//   현장(아파트·동·호)이 다르면 같은 날 계약이라도 따로 한 장 (현장마다 계약서를 따로 받음)
//   같은 사람이 여러 번 계약하는 경우: 계약일이 같은 것끼리만 한 장 (예전 계약·다른 날 재계약은 따로 서명)
const signKey = (c) =>
  [String(c.customerName || '').replace(/\s+/g, ''), digitsOnly(c.customerPhone), c.brand, formatAddress(c), c.contractDate || ''].join('|');

// 함께 서명받을 계약 묶음 (같은 계약자·현장, 함께 서명하는 구분들)
function signBundle(db, user, base, pool = visibleContracts(db, user)) {
  if (base.deletedAt) return [base];
  const signed = base.esign?.status === ESIGN_STATUS.SIGNED;
  const together = signTogetherOf(companyOf(db, user), base.category);
  if (!signed && !together.length) return [base];
  const key = signKey(base);
  // 서명 후: 그때 함께 서명한 계약들 그대로 (예전 규칙으로 여러 현장을 한 장에 서명한 것도 그대로 보이게 — 링크로 찾음)
  const list = signed
    ? pool.filter((c) => !c.deletedAt && (c === base || (base.esign.token && c.esign?.token === base.esign.token)))
    : pool.filter((c) => !c.deletedAt && together.includes(c.category) && signKey(c) === key && c.esign?.status !== ESIGN_STATUS.SIGNED);
  if (!list.includes(base)) list.push(base);
  return list.sort((a, b) => a.id - b.id);
}

// 변경이력용 비교
function diffContract(db, before, after) {
  const changes = [];
  const push = (label, from, to) => {
    const f = String(from ?? '');
    const t = String(to ?? '');
    if (f !== t) changes.push({ label, from: f.slice(0, 80) || '-', to: t.slice(0, 80) || '-' });
  };
  const staffName = (id) => db.users.find((u) => u.id === id)?.name || '';
  push('브랜드', before.brand, after.brand);
  push('구분', before.category, after.category);
  push('시공종류', before.workType, after.workType);
  push('접수형태', before.receptionType, after.receptionType);
  push('시공상태', before.status, after.status);
  push('취소사유', before.cancelReason, after.cancelReason);
  push('연락처①', before.customerPhone, after.customerPhone);
  push('연락처②', before.customerPhone2, after.customerPhone2);
  push('계약담당', staffName(before.ownerId), staffName(after.ownerId));
  push('현장', formatAddress(before), formatAddress(after));
  push('평수', before.area, after.area);
  push('계약일', before.contractDate, after.contractDate);
  push('입주예정일', before.moveInDate, after.moveInDate);
  const sched = (s) => {
    if (!s || (!s.date && !s.engineerId && !s.teamId)) return '';
    const when = timeLabel(s);
    return `${s.date || '날짜미정'} ${when} ${assigneeOf(db, s).assigneeName || '미배정'}`.replace(/\s+/g, ' ').trim();
  };
  for (let i = 0; i < MAX_SCHEDULE_STEPS; i++) push(`시공일정${i + 1}`, sched(before.schedules?.[i]), sched(after.schedules?.[i]));
  if ('totalAmount' in after) {
    const a = calcAmounts(before);
    const b = calcAmounts(after);
    push('시공총액', won(a.total), won(b.total));
    push('할인', won(a.discount), won(b.discount));
    push('상품권', won(a.voucher), won(b.voucher));
    push('할인사유', before.discountReason, after.discountReason);
    push('입금합계', won(a.paid), won(b.paid));
    push('환불합계', won(a.refund), won(b.refund));
  }
  if ((before.items || '') !== (after.items || '')) changes.push({ label: '시공내용', from: '(변경)', to: '(변경)' });
  // 신화탄성 양식: AS 보장범위 · 시공후기 페이백 체크
  if (!!before.asCoverage !== !!after.asCoverage) changes.push({ label: 'AS 보장범위', from: before.asCoverage ? '보장' : '-', to: after.asCoverage ? '보장' : '-' });
  if (!!before.reviewPayback !== !!after.reviewPayback) changes.push({ label: '시공후기 페이백', from: before.reviewPayback ? '참여' : '-', to: after.reviewPayback ? '참여' : '-' });
  if ((before.happyCallMemo || '') !== (after.happyCallMemo || '')) changes.push({ label: '해피콜 메모', from: '(변경)', to: '(변경)' });
  if ((before.memo || '') !== (after.memo || '')) changes.push({ label: '기타사항', from: '(변경)', to: '(변경)' });
  if ((before.customerNote || '') !== (after.customerNote || '')) changes.push({ label: '고객 참고사항', from: before.customerNote || '-', to: after.customerNote || '-' });
  return changes;
}

// 전화번호로 계약자를 찾고 없으면 자동 등록 (계약자관리에 자동으로 생김)
//   site: 계약의 현장(아파트·동·호) → 계약자 주소로. 이미 있는 계약자는 비어 있는 칸(연락처②·주소)만 채움
const siteAddress = (site) => {
  const apt = String(site?.aptName || '').trim();
  if (!apt) return '';
  return [apt, site.dong && `${site.dong}동`, site.ho && `${site.ho}호`].filter(Boolean).join(' ');
};
// 계약 ↔ 계약자 연결: 이름 + 전화번호가 모두 같아야 같은 계약자 (동명이인·가족이 같은 번호를 써도 섞이지 않게)
//   전화번호가 없으면(예전 자료 가져오기 등) 이름 + 현장까지 같아야 같은 계약자
const sameCustomer = (cust, name, phone, site) => {
  const d = digitsOnly(phone);
  return String(cust.name || '').replace(/\s+/g, '') === String(name || '').replace(/\s+/g, '') && digitsOnly(cust.phone1) === d && (d !== '' || (cust.address1 || '') === siteAddress(site));
};

// 계약자 찾기 — 없으면 새로 만들고, 있으면 연락처 갱신
function upsertCustomerForContract(db, user, name, phone, phone2, site) {
  const d = digitsOnly(phone);
  let cust = db.customers.find((c) => c.companyId === user.companyId && sameCustomer(c, name, phone, site));
  if (cust) {
    if (!cust.phone2 && phone2 && digitsOnly(phone2) !== d) cust.phone2 = phone2;
    if (!cust.address1 && siteAddress(site)) cust.address1 = siteAddress(site);
  } else {
    cust = {
      id: nextId(db, 'customers'),
      companyId: user.companyId,
      userType: '개인',
      name,
      phone1: phone,
      phone2: phone2 || '',
      email: '',
      zipcode: '',
      address1: siteAddress(site),
      address2: '',
      createdBy: user.id,
      createdAt: nowIso(),
    };
    db.customers.push(cust);
  }
  return cust;
}

// 시연용 샘플 계약 (contracts.sampleAdd / sampleClear)
const SAMPLE_MAX = 200;
const SAMPLE_LAST = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신', '권', '황', '안', '송', '류', '홍'];
const SAMPLE_FIRST = ['민준', '서연', '도윤', '지우', '하준', '서윤', '시우', '하은', '주원', '지유', '지호', '수아', '예준', '지민', '건우', '채원', '현우', '다은', '준서', '예린'];
const SAMPLE_APTS = ['샘플힐스테이트', '시연자이', '데모푸르지오', '예시래미안', '가상아이파크', '테스트e편한세상'];

// 샘플 계약을 넣을 업체 찾기 (운영자만)
async function sampleTarget(companyId) {
  const { db, user } = await authorize();
  if (user.role !== ROLES.SUPER) throw new ApiError('운영자만 사용할 수 있습니다.', 'FORBIDDEN');
  const company = db.companies.find((c) => c.id === Number(companyId));
  if (!company) throw new ApiError('업체를 찾을 수 없습니다.', 'NOT_FOUND');
  const owner =
    db.users.find((u) => u.companyId === company.id && u.role === ROLES.ADMIN && u.active !== false) || db.users.find((u) => u.companyId === company.id);
  if (!owner) throw new ApiError('이 업체에 계정이 없습니다. 먼저 업체 관리자 계정을 만들어 주세요.');
  return { db, owner, company };
}

// ============================================================
// 계약
// ============================================================

// 계약서 스캔 한 번에 읽는 최대 쪽 수 (기능 contractScanPages)
export const SCAN_PAGES_MAX = 3;

export const contracts = {
  // filters: { trash, as(AS관리 목록), dateType, startDate, endDate, aptName, dong, ho, customerName, phone, brand, category,
  //            workType, receptionType, status, esignStatus, ownerId, engineerId, sort }
  async list(filters = {}) {
    return (await contracts.listWithHidden(filters)).rows;
  },

  // 목록 + 최근 1년만 받기로 숨긴 수 (hiddenOld)
  async listWithHidden(filters = {}) {
    const { db, user } = await authorize('contract.view');
    const all = readableContracts(db, user)
      .filter((c) => (filters.trash ? !!c.deletedAt : !c.deletedAt))
      .filter((c) => filters.trash || (filters.as ? !!c.asAt : !c.asAt)) // AS관리로 넘긴 계약은 AS관리 목록에만
      .filter((c) => matchesFilter(c, filters));
    const recentOnly = usesRecentOnly(companyOf(db, user), filters);
    const cutoff = recentCutoff();
    const kept = recentOnly ? all.filter((c) => isRecentContract(c, cutoff)) : all;
    return {
      rows: kept.map((c) => contractListView(c, user, db)).sort(SORTERS[filters.sort] || SORTERS.no_desc),
      hiddenOld: all.length - kept.length,
      recentOnly,
    };
  },

  // 목록 + 변경 확인표(version). 화면이 가진 목록과 같으면 목록 없이 "그대로"만 보냄 → 다시 받는 수 MB 절약
  //   version: 볼 수 있는 계약 수·최근 수정시각·번호합 + 기사/직원 이름 + 내 권한 — 하나라도 바뀌면 달라짐
  async listCached(filters = {}, knownVersion = '') {
    const { db, user } = await authorize('contract.view');
    // 서버는 처음에 계약 요약(db.contractSummary)만 읽음 — 그대로면 계약 전체를 읽지 않고 끝냄
    let count = 0;
    let maxUpd = '';
    let idSum = 0;
    if (db.contractSummary) {
      db.contractSummary.forEach((s) => {
        count += s.count;
        if (s.maxUpd > maxUpd) maxUpd = s.maxUpd;
        idSum += s.idSum;
      });
    } else {
      readableContracts(db, user).forEach((c) => {
        count += 1;
        if ((c.updatedAt || '') > maxUpd) maxUpd = c.updatedAt || '';
        idSum += c.id;
      });
    }
    const names = (list) => list.map((x) => `${x.id}:${x.name}`).join(',');
    const version = [
      count,
      maxUpd,
      idSum,
      shortHash(names(db.engineers) + '|' + names(db.teams || []) + '|' + names(db.users)),
      user.id,
      shortHash(JSON.stringify(user.permissions || []) + user.dataScope),
      shortHash(JSON.stringify(filters)),
      shortHash(Object.keys(companyOf(db, user)?.warranty?.products || {}).join(',')), // 보증기간을 따로 정한 상품이 바뀌면 다시 받음 (기능 asWarranty)
      today(), // 최근 1년 기준일이 바뀌면 다시 받음
    ].join('/');
    if (knownVersion && knownVersion === version) return { version, unchanged: true };
    if (db.contractSummary) throw new ApiError('계약 전체를 다시 읽어야 합니다.', 'NEED_FULL_LOAD'); // 서버가 전체를 읽고 다시 실행
    const r = await contracts.listWithHidden(filters);
    return { version, rows: r.rows, hiddenOld: r.hiddenOld, recentOnly: r.recentOnly };
  },


  // 계약 하나 보기 (화면용 모양, 서명 그림 포함)
  async get(id) {
    const { db, user } = await authorize('contract.view');
    const c = findReadableContract(db, user, id);
    const view = contractView(c, user, db);
    if (c.esign?.signature) view.esign.signature = c.esign.signature;
    return view;
  },

  // 계약 등록
  async create(data) {
    const { db, user } = await authorize('contract.create');
    const fields = normalizeContractInput(db, user, data, null);
    assertSchedulesAssignable(db, user, fields.schedules, [], null);
    const cust = upsertCustomerForContract(db, user, fields.customerName, fields.customerPhone, fields.customerPhone2, fields);
    const contract = {
      totalAmount: 0,
      discount: 0,
      voucher: 0,
      payments: [],
      lineItems: [],
      ...fields,
      id: nextId(db, 'contracts'),
      companyId: user.companyId,
      customerId: cust.id,
      esign: { status: ESIGN_STATUS.NONE, token: null },
      history: [],
      createdAt: nowIso(),
      updatedAt: nowIso(),
      deletedAt: null,
    };
    addHistory(contract, user, '계약 등록');
    db.contracts.push(contract);
    invalidateNumbers(db);
    saveDb(db);
    return contractView(contract, user, db);
  },

  // 시연용 샘플 계약 (운영자 전용) — 시연 업체에 가짜 계약을 넣고 지움. 변경이력·수정로그는 남기지 않음
  //   이름·아파트는 가짜, 전화번호는 010-0000-xxxx (실제 사람에게 연락이 가지 않게), 표시 sample: true
  async sampleAdd(companyId, count = 100) {
    const { db, owner, company } = await sampleTarget(companyId);
    const n = Math.min(SAMPLE_MAX, Math.max(1, Math.floor(Number(count) || 0)));
    const staff = db.users.filter((u) => u.companyId === company.id && u.active !== false);
    const engineers = db.engineers.filter((e) => e.companyId === company.id && e.active !== false);
    const products = db.products.filter((p) => p.companyId === company.id && p.visible !== false);
    const brands = company.brands?.length ? company.brands : [company.name];
    const cats = companyCategories(company).filter((c) => c !== '기타');
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    const between = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
    const addDays = (key, d) => new Date(Date.parse(`${key}T00:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
    const now = today();
    for (let i = 0; i < n; i++) {
      const contractDate = addDays(now, -between(0, 90));
      const workDate = addDays(contractDate, between(5, 40));
      const category = pick(cats);
      const product = pick(products.filter((p) => p.category === category).concat([null]));
      const price = product?.price || pick([250000, 350000, 450000, 600000, 800000, 1200000]);
      const done = workDate < now;
      const status = done ? (Math.random() < 0.1 ? '취소' : '시공완료') : pick(['미정', '해피콜완료', '배정']);
      const data = {
        brand: pick(brands),
        category,
        customerName: pick(SAMPLE_LAST) + pick(SAMPLE_FIRST),
        customerPhone: `010-0000-${String(between(0, 9999)).padStart(4, '0')}`,
        aptName: pick(SAMPLE_APTS),
        dong: String(between(101, 112)),
        ho: String(between(1, 25) * 100 + between(1, 4)),
        contractDate,
        ownerId: staff.length ? pick(staff).id : owner.id,
        approval: '승인',
        status,
        cancelReason: status === '취소' ? '고객 사정' : '',
        canceledDate: status === '취소' ? workDate : '',
        completedDate: status === '시공완료' ? workDate : '',
        schedules: [{ date: workDate, ampm: pick(['AM', 'PM']), engineerId: status !== '미정' && engineers.length ? pick(engineers).id : null }],
        lineItems: [{ productId: product?.id || null, name: product?.name || `${category} 시공`, detail: product?.detail || '', qty: 1, unitPrice: price }],
        payments: Math.random() < 0.7 ? [{ date: contractDate, kind: '계약금', method: pick(['계좌이체', '카드', '현금']), amount: Math.round(price * 0.1 / 10000) * 10000 || 10000 }] : [],
        memo: '시연용 샘플 데이터',
      };
      const fields = normalizeContractInput(db, owner, data, null);
      const cust = upsertCustomerForContract(db, owner, fields.customerName, fields.customerPhone, '');
      cust.sample = true;
      db.contracts.push({
        totalAmount: 0,
        discount: 0,
        voucher: 0,
        ...fields,
        id: nextId(db, 'contracts'),
        companyId: company.id,
        customerId: cust.id,
        esign: { status: done ? ESIGN_STATUS.SIGNED : pick([ESIGN_STATUS.NONE, ESIGN_STATUS.WAITING]), token: null },
        history: [], // 변경이력 남기지 않음
        sample: true,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        deletedAt: null,
      });
    }
    invalidateNumbers(db);
    saveDb(db);
    return { created: n, total: db.contracts.filter((c) => c.companyId === company.id && c.sample).length };
  },

  // 샘플 계약만 모두 지움 (직접 등록한 계약은 그대로)
  async sampleClear(companyId) {
    const { db, company } = await sampleTarget(companyId);
    const before = db.contracts.length;
    db.contracts = db.contracts.filter((c) => !(c.companyId === company.id && c.sample));
    const used = new Set(db.contracts.filter((c) => c.companyId === company.id).map((c) => c.customerId));
    db.customers = db.customers.filter((c) => !(c.companyId === company.id && c.sample && !used.has(c.id)));
    invalidateNumbers(db);
    saveDb(db);
    return { removed: before - db.contracts.length };
  },

  // 계약 수정 (바뀐 칸은 수정로그에 남김)
  async update(id, data) {
    const { db, user } = await authorize('contract.edit');
    const c = findContract(db, user, id);
    if (c.deletedAt) throw new ApiError('휴지통에 있는 계약은 수정할 수 없습니다.');
    const fields = normalizeContractInput(db, user, data, c);
    assertSchedulesAssignable(db, user, fields.schedules, c.schedules, c.id);
    const before = clone(c);

    // 서명한 뒤 수정해도 다시 서명받지 않음 (서명은 한 번이면 됨 — 서명 링크도 그대로 살아 있음)
    const linked = db.customers.find((x) => x.id === c.customerId);
    if (fields.customerPhone !== c.customerPhone || !linked || !sameCustomer(linked, c.customerName, fields.customerPhone, { ...c, ...fields })) {
      c.customerId = upsertCustomerForContract(db, user, c.customerName, fields.customerPhone, fields.customerPhone2, { ...c, ...fields }).id;
    }
    Object.assign(c, fields, { updatedAt: nowIso() });
    if ('payments' in fields) {
      cleanReceipts(db, c);
      syncReceiptCounts(db, c);
    }
    const changes = diffContract(db, before, c);
    if (changes.length) addHistory(c, user, '계약 수정', changes);
    invalidateNumbers(db);
    saveDb(db);
    return contractView(c, user, db);
  },

  // 일정관리 화면에서 특정 회차의 날짜/시간/담당만 수정
  async updateSchedule(id, stepIndex, patch) {
    const { db, user } = await authorize('schedule.edit');
    const c = findContract(db, user, id);
    if (!c.schedules[stepIndex]) throw new ApiError('일정을 찾을 수 없습니다.', 'NOT_FOUND');
    const before = clone(c);
    const input = c.schedules.map((s, i) => (i === stepIndex ? { ...s, ...patch } : s));
    const next = normalizeSchedules(db, user, input, c.schedules);
    assertSchedulesAssignable(db, user, next, c.schedules, c.id);
    c.schedules = next;
    c.updatedAt = nowIso();
    const changes = diffContract(db, before, c);
    if (changes.length) addHistory(c, user, '일정 변경', changes);
    saveDb(db);
    return contractView(c, user, db);
  },

  // 일정 메모 (기능 scheduleBoard): 그 집 특이사항 — 미시공·자재·출입 등, 일정 달력에서 한눈에 보고 바로 고침
  async setScheduleMemo(id, memo) {
    const { db, user } = await authorize('schedule.edit');
    requireFeature(db, user, 'scheduleBoard');
    requireFeature(db, user, 'scheduleMemo');
    const c = findContract(db, user, id);
    const next = String(memo || '').trim().slice(0, 500);
    // 일정 메모 = 기사전달사항 (기능 scheduleMemoNote): 한 칸 — 달력에서 고치면 기사모바일·계약서에도 그대로
    if (hasFeature(companyOf(db, user), 'scheduleMemoNote')) {
      const was = c.engineerNote || '';
      if (next === was) return { scheduleMemo: was };
      c.engineerNote = next;
      c.scheduleMemo = next;
      c.updatedAt = nowIso();
      addHistory(c, user, '기사전달사항 (일정 메모)', [{ label: '기사전달사항', from: was, to: next }]);
      saveDb(db);
      return { scheduleMemo: next };
    }
    const before = c.scheduleMemo || '';
    if (next === before) return { scheduleMemo: before };
    c.scheduleMemo = next;
    addHistory(c, user, '일정 메모', [{ label: '일정 메모', from: before, to: next }]);
    saveDb(db);
    return { scheduleMemo: next };
  },

  // AS 접수(on=true) / AS 완료(on=false) — 계약 목록에서 여러 건, 계약 상세에서 한 건
  //   info: AS 접수 { date(접수일), request(요청 내용) }
  //   AS관리로 옮긴 계약은 계속 AS관리에 둠 (AS는 AS대로 관리). 재발할 수 있어 회차별로 쌓음:
  //     asLogs [{ date, request, byName, doneAt, doneBy }] — 완료해도 지우지 않음
  //     - 계약관리에 있는 계약 → AS관리로 옮기며 1회 / AS관리에 있으면 다음 회차 추가
  //     - AS 완료 → 처리 중인 회차에 완료일만 찍음 (AS관리에 그대로)
  //   asInfo = 지금 처리 중인 회차 (없으면 null = 완료)
  async setAs(ids, on = true, info = {}) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'as');
    const request = String(info.request || '').trim().slice(0, 500);
    if (on && !request) throw new ApiError('AS 요청 내용을 적어 주세요.');
    const photos = on && Array.isArray(info.photos) ? info.photos.filter(Boolean) : [];
    if (photos.length > AS_PHOTOS_PER_SEND) throw new ApiError(`AS 사진은 한 번에 ${AS_PHOTOS_PER_SEND}장씩 보내 주세요. (나머지는 이어서 올라갑니다)`);
    photos.forEach(checkReceiptImage);
    // AS 담당 기사 (기능 켜진 업체): 고르지 않았으면 그 계약 시공등록①의 기사, '' 이면 담당 없음
    const pickEngineer = hasFeature(companyOf(db, user), 'asEngineer');
    const chosen = info.engineerId === undefined ? undefined : info.engineerId ? Number(info.engineerId) : null;
    if (pickEngineer && chosen && !db.engineers.some((e) => e.id === chosen && e.companyId === user.companyId)) throw new ApiError('AS 담당 기사를 다시 골라 주세요.');
    if (photos.length) db.paymentReceipts = db.paymentReceipts || [];
    ids.forEach((id) => {
      const c = findContract(db, user, id);
      if (c.deletedAt) throw new ApiError('휴지통에 있는 계약입니다.');
      const logs = c.asLogs || (c.asInfo ? [{ ...c.asInfo, doneAt: null }] : []);
      if (on) {
        const entry = { date: isDateKey(info.date) ? info.date : today(), request, byName: user.name, doneAt: null, ...(photos.length ? { photoCount: photos.length } : {}) };
        if (pickEngineer) {
          const first = (c.schedules || [])[0];
          const engId = chosen === undefined ? (first && first.assignType !== 'team' ? first.engineerId || null : null) : chosen;
          const eng = engId ? db.engineers.find((e) => e.id === engId && e.companyId === user.companyId) : null;
          if (eng) Object.assign(entry, { engineerId: eng.id, engineerName: eng.name });
        }
        photos.forEach((img) => {
          db.paymentReceipts.push({ id: nextId(db, 'paymentReceipts'), companyId: user.companyId, contractId: c.id, paymentId: null, kind: AS_KIND, asIndex: logs.length, image: img, createdAt: nowIso() });
        });
        const again = !!c.asAt; // 이미 AS관리에 있음 → 재발·추가 접수
        c.asLogs = [...logs, entry];
        c.asInfo = entry;
        c.asAt = c.asAt || nowIso();
        addHistory(c, user, again ? 'AS 추가 접수' : 'AS관리로 이동', [{ label: `AS ${c.asLogs.length}회 접수`, from: '', to: `${entry.date} ${request}${photos.length ? ` (사진 ${photos.length}장)` : ''}` }]);
      } else {
        if (!c.asAt || !logs.some((l) => !l.doneAt)) return;
        c.asLogs = logs.map((l) => (l.doneAt ? l : { ...l, doneAt: today(), doneBy: user.name }));
        c.asInfo = null;
        addHistory(c, user, 'AS 완료');
      }
    });
    saveDb(db);
  },

  // AS 사진 이어서 올리기 (한 회차 최대 AS_PHOTOS_MAX 장 — 접수 때 5장 넘는 사진은 이걸로 나눠 보냄)
  async addAsPhotos(id, asIndex, photos = []) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'as');
    const c = findContract(db, user, id);
    const logs = c.asLogs || [];
    const idx = asIndex === undefined || asIndex === null ? logs.length - 1 : Number(asIndex);
    const entry = logs[idx];
    if (!entry) throw new ApiError('AS 접수 내역을 찾을 수 없습니다.', 'NOT_FOUND');
    const list = (Array.isArray(photos) ? photos : []).filter(Boolean);
    if (!list.length) return { photoCount: entry.photoCount || 0 };
    if (list.length > AS_PHOTOS_PER_SEND) throw new ApiError(`AS 사진은 한 번에 ${AS_PHOTOS_PER_SEND}장씩 보내 주세요.`);
    list.forEach(checkReceiptImage);
    db.paymentReceipts = db.paymentReceipts || [];
    const now = db.paymentReceipts.filter((r) => r.contractId === c.id && r.kind === AS_KIND && r.asIndex === idx).length;
    if (now + list.length > AS_PHOTOS_MAX) throw new ApiError(`AS 사진은 한 회차에 ${AS_PHOTOS_MAX}장까지 올릴 수 있습니다.`);
    list.forEach((img) => db.paymentReceipts.push({ id: nextId(db, 'paymentReceipts'), companyId: user.companyId, contractId: c.id, paymentId: null, kind: AS_KIND, asIndex: idx, image: img, createdAt: nowIso() }));
    entry.photoCount = now + list.length;
    if (c.asInfo && idx === logs.length - 1) c.asInfo = { ...entry };
    c.updatedAt = nowIso();
    saveDb(db);
    return { photoCount: entry.photoCount };
  },

  // 휴지통으로 보내기
  async moveToTrash(ids) {
    const { db, user } = await authorize('contract.delete');
    ids.forEach((id) => {
      const c = findContract(db, user, id);
      c.deletedAt = nowIso();
      addHistory(c, user, '휴지통으로 이동');
    });
    invalidateNumbers(db);
    saveDb(db);
  },

  // 휴지통에서 되살리기
  async restore(ids) {
    const { db, user } = await authorize('contract.delete');
    ids.forEach((id) => {
      const c = findContract(db, user, id);
      c.deletedAt = null;
      addHistory(c, user, '휴지통에서 복구');
    });
    invalidateNumbers(db);
    saveDb(db);
  },

  // 휴지통에서 완전히 지우기 (계약번호 다시 매김)
  async purge(ids) {
    const { db, user } = await authorize('contract.delete');
    const set = new Set(ids.map(Number));
    const purgeIds = new Set(visibleContracts(db, user).filter((c) => set.has(c.id) && c.deletedAt).map((c) => c.id));
    db.contracts = db.contracts.filter((c) => !purgeIds.has(c.id));
    invalidateNumbers(db);
    saveDb(db);
  },

  // ---------------- 계약 상세 (같은 계약자·현장 묶음) ----------------
  // GET /api/contracts/:id/group
  async group(id) {
    const { db, user } = await authorize('contract.view');
    const base = findReadableContract(db, user, id);
    const key = groupKey(base);
    const items = readableContracts(db, user)
      .filter((c) => !c.deletedAt && groupKey(c) === key)
      .map((c) => contractView(c, user, db))
      .sort(SORTERS.no_desc);
    if (base.deletedAt) items.unshift(contractView(base, user, db));
    const customer = db.customers.find((c) => c.id === base.customerId);
    // 같은 계약자의 다른 현장 계약 (계약자 탭)
    const others = readableContracts(db, user)
      .filter((c) => !c.deletedAt && c.customerId === base.customerId && groupKey(c) !== key)
      .map((c) => contractView(c, user, db))
      .sort(SORTERS.no_desc);
    const notes = items
      .flatMap((c) => (c.notes || []).map((n) => ({ ...n, contractId: c.id, category: c.category })))
      .sort((a, b) => b.at.localeCompare(a.at));
    return { selectedId: base.id, contracts: items, customer: customer ? clone(customer) : null, otherContracts: others, notes };
  },

  // ---------------- 입금 (계약 상세의 입금등록) ----------------
  // 계약 상세에서 할인·상품권만 바로 적용 (예: 잔금 받을 때 할인) — 변경이력 기록
  async setDiscount(id, { discount, voucher, discountReason } = {}) {
    const { db, user } = await authorize('contract.edit');
    if (!can(user, 'contract.amount')) throw new ApiError('금액·입금 정보 권한이 없습니다.', 'FORBIDDEN');
    const c = findContract(db, user, id);
    if (c.deletedAt) throw new ApiError('휴지통에 있는 계약입니다.');
    const d = Math.round(Number(discount) || 0);
    const v = Math.round(Number(voucher) || 0);
    if (d < 0 || v < 0) throw new ApiError('할인 금액을 올바르게 입력해 주세요.');
    if (d + v > (Number(c.totalAmount) || 0)) throw new ApiError('할인/상품권 금액이 시공총액보다 큽니다.');
    const before = clone(c);
    c.discount = d;
    c.voucher = v;
    c.discountReason = String(discountReason || '').trim().slice(0, 100);
    const changes = diffContract(db, before, c);
    if (changes.length) addHistory(c, user, '할인 적용', changes);
    c.updatedAt = nowIso();
    saveDb(db);
    return contractView(c, user, db);
  },

  // AS 사진 보기 (asIndex: 몇 번째 AS 회차 — 없으면 전부)
  async asPhotos(id, asIndex) {
    const { db, user } = await authorize('contract.view');
    const c = findReadableContract(db, user, id);
    const want = asIndex === undefined || asIndex === null ? null : Number(asIndex);
    return asPhotosOf(db, c)
      .filter((r) => want === null || r.asIndex === want)
      .sort((a, b) => a.id - b.id)
      .map((r) => ({ id: r.id, image: r.image, asIndex: r.asIndex, createdAt: r.createdAt }));
  },

  // 시공 사진 (회차별, 기능 stepPhotos) — stepIndex 가 없으면 모든 회차
  async stepPhotos(id, stepIndex) {
    const { db, user } = await authorize('contract.view');
    requireFeature(db, user, 'stepPhotos');
    const c = findReadableContract(db, user, id);
    return listStepPhotos(db, c, stepIndex);
  },

  // 시공 사진 올리기 (한 번에 STEP_PHOTOS_PER_SEND 장씩, 회차마다 STEP_PHOTOS_MAX 장까지)
  async addStepPhotos(id, stepIndex, photos = []) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'stepPhotos');
    const c = findContract(db, user, id);
    const before = c.schedules?.[Number(stepIndex)]?.photoCount || 0;
    const count = addStepPhotos(db, user, c, stepIndex, photos);
    if (count !== before) addHistory(c, user, '시공 사진', [{ label: `${Number(stepIndex) + 1}차 사진`, from: `${before}장`, to: `${count}장` }]);
    saveDb(db);
    return { photoCount: count };
  },

  // 시공 도면 (기능 drawings): 층별 도면 그림 + 조명 아이콘
  async drawings(id) {
    const { db, user } = await authorize('contract.view');
    requireFeature(db, user, 'drawings');
    const c = findReadableContract(db, user, id);
    return listDrawings(db, c);
  },

  // 시공 도면 저장 (새 도면 또는 고친 도면)
  async saveDrawing(id, data = {}) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'drawings');
    const c = findContract(db, user, id);
    if (data.spec !== undefined) requireFeature(db, user, 'drawingSpec'); // ★ 스펙 도면 (도면 도우미 세부 기능)
    const isNew = !data.drawingId;
    const d = saveDrawing(db, user, c, data);
    if (isNew || data.image) addHistory(c, user, isNew ? '도면 추가' : '도면 그림 바꿈', [{ label: '도면', from: '', to: d.name }]);
    saveDb(db);
    return { drawing: { ...d } };
  },

  // 도면 확정 / 확정 취소 (기능 drawingConfirm) — 확정된 도면만 고객 화면·계약서에 보임
  // 도면 도우미 (기능 drawingTools): 같은 아파트(·타입) 다른 계약 도면 목록 → 불러오기(복사)
  async drawingSources(id, opts = {}) {
    const { db, user } = await authorize('contract.view');
    requireFeature(db, user, 'drawings');
    requireFeature(db, user, 'drawingTools');
    requireFeature(db, user, 'drawingCopy');
    return drawingSources(db, findReadableContract(db, user, id), opts);
  },

  // 다른 계약의 도면을 이 계약으로 복사 (도면 도우미)
  async copyDrawings(id, fromId, opts = {}) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'drawings');
    requireFeature(db, user, 'drawingTools');
    requireFeature(db, user, 'drawingCopy');
    const c = findContract(db, user, id);
    const from = findReadableContract(db, user, fromId);
    if (from.id === c.id || from.deletedAt) throw new ApiError('불러올 계약을 다시 골라 주세요.');
    const added = copyDrawings(db, user, c, from, opts);
    addHistory(c, user, '도면 불러오기', [{ label: '도면', from: '', to: `${added.map((d) => d.name).join(', ')} (${from.customerName} 계약에서)` }]);
    saveDb(db);
    return listDrawings(db, c);
  },

  // 아파트 타입 기본 도면 (기능 aptTypePlans): 이 계약 아파트의 타입별 기본 도면 목록 → 불러오기 / 이 도면을 기본 도면으로 저장
  async typePlans(id) {
    const { db, user } = await authorize('contract.view');
    requireFeature(db, user, 'drawings');
    requireFeature(db, user, 'aptTypePlans');
    return typePlansFor(db, findReadableContract(db, user, id));
  },

  // 아파트 타입 기본 도면을 이 계약으로 복사
  async copyTypePlans(id, apartmentId, typeId, opts = {}) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'drawings');
    requireFeature(db, user, 'aptTypePlans');
    const c = findContract(db, user, id);
    const apt = db.apartments.find((a) => a.id === Number(apartmentId) && a.companyId === user.companyId);
    if (!apt) throw new ApiError('아파트를 찾을 수 없습니다.', 'NOT_FOUND');
    const added = copyTypePlans(db, user, c, apt, typeId, opts);
    const t = (apt.types || []).find((x) => x.id === Number(typeId));
    addHistory(c, user, '도면 불러오기', [{ label: '도면', from: '', to: `${added.map((d) => d.name).join(', ')} (${apt.name} ${t?.name || ''}타입 기본 도면에서)` }]);
    saveDb(db);
    return listDrawings(db, c);
  },

  // 이 계약 도면을 아파트 타입 기본 도면으로 저장
  async saveAsTypePlan(id, drawingId, opts = {}) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'drawings');
    requireFeature(db, user, 'aptTypePlans');
    const c = findContract(db, user, id);
    const r = saveAsTypePlan(db, user, c, drawingId, opts);
    saveDb(db);
    return r;
  },

  // 도면 확정 / 확정 취소 (확정한 도면만 고객에게 보임)
  async confirmDrawing(id, drawingId, on = true) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'drawings');
    requireFeature(db, user, 'drawingConfirm');
    const c = findContract(db, user, id);
    const d = confirmDrawing(user, c, drawingId, on);
    addHistory(c, user, on ? '도면 확정 (고객 공개)' : '도면 확정 취소', [{ label: '도면', from: '', to: d.name }]);
    saveDb(db);
    return { drawing: { ...d } };
  },

  // ---- 고객 공개 문서 (기능 customerDocs): 계약마다 고객이 내려받을 수 있는 문서 고르기 + 파일 올리기
  async customerDocs(id) {
    const { db, user } = await authorize('contract.view');
    requireFeature(db, user, 'customerDocs');
    const c = findReadableContract(db, user, id);
    return { docs: customerDocsOf(c), files: await contractFileList(c) };
  },
  // 고객에게 보여 줄 문서 고르기
  async setCustomerDocs(id, docs) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'customerDocs');
    const c = findContract(db, user, id);
    setCustomerDocs(c, docs);
    addHistory(c, user, '고객 공개 문서 변경');
    saveDb(db);
    return { docs: customerDocsOf(c) };
  },
  // 고객 공개 파일 올리기 시작 (올릴 주소 받기)
  async addFile(id, file) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'customerDocs');
    const c = findContract(db, user, id);
    const r = await addContractFile(user, c, file);
    saveDb(db);
    return r;
  },
  // 파일 올리기 끝났음을 확인
  async confirmFile(id, fileId) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'customerDocs');
    const c = findContract(db, user, id);
    const f = confirmContractFile(c, fileId);
    addHistory(c, user, '문서 파일 추가', [{ label: '파일', from: '', to: f.name }]);
    saveDb(db);
    return { ok: true };
  },
  // 고객 공개 파일 지우기
  async removeFile(id, fileId) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'customerDocs');
    const c = findContract(db, user, id);
    const f = await removeContractFile(c, fileId);
    addHistory(c, user, '문서 파일 삭제', [{ label: '파일', from: f.name, to: '' }]);
    saveDb(db);
    return { ok: true };
  },

  // ---------------- 고객 현금영수증 · 세금계산서 요청 (기능 taxRequest) ----------------
  // 요청 목록 (계약 목록 위 [🧾 영수증·계산서 요청] · 엑셀): state '요청' | '완료' | '' (전체)
  async taxRequests({ state = '' } = {}) {
    const { db, user } = await authorize('contract.view');
    requireFeature(db, user, 'taxRequest');
    const money = can(user, 'contract.amount');
    return readableContracts(db, user)
      .filter((c) => !c.deletedAt && c.taxRequest && taxStateOf(c) && (!state || taxStateOf(c) === state))
      .map((c) => {
        const a = calcAmounts(c);
        return taxRequestRow(c, { no: numberOf(db, c), address: formatAddress(c), amount: money && ownsContract(user, c) ? a.actual - a.canceled : null });
      })
      .sort((x, y) => (x.state === y.state ? String(y.requestedAt).localeCompare(String(x.requestedAt)) : x.state === '요청' ? -1 : 1));
  },
  // 발급 완료 / 완료 취소 — info: { issueNo 승인번호, issueAmount 발급 금액, issueDate 발급일 } (기능 taxIssueInfo 가 꺼져 있으면 무시)
  async setTaxDone(id, done = true, info = null) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'taxRequest');
    const c = findContract(db, user, id);
    const withInfo = !!done && !!info && hasFeature(companyOf(db, user), 'taxIssueInfo');
    const r = setTaxDone(c, user, !!done, withInfo ? info : null);
    const t = c.taxRequest;
    const detail = [t.issueNo && `승인번호 ${t.issueNo}`, t.issueAmount != null && `${won(t.issueAmount)}원`, t.issueDate].filter(Boolean).join(' · ');
    addHistory(c, user, done ? `${t.kind} 발급 완료` : `${t.kind} 발급 완료 취소`, [{ label: t.kind, from: r.before, to: detail ? `${r.after} (${detail})` : r.after }]);
    saveDb(db);
    return taxRequestRow(c);
  },
  // 고객이 올린 사업자등록증 사진
  async taxPhoto(id) {
    const { db, user } = await authorize('contract.view');
    requireFeature(db, user, 'taxRequest');
    const c = findReadableContract(db, user, id);
    return (db.paymentReceipts || [])
      .filter((r) => r.contractId === c.id && r.kind === BIZ_CERT_KIND)
      .map((r) => ({ id: r.id, image: r.image, createdAt: r.createdAt }));
  },

  // 도면 지우기
  async removeDrawing(id, drawingId) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'drawings');
    const c = findContract(db, user, id);
    const d = removeDrawing(db, c, drawingId);
    addHistory(c, user, '도면 삭제', [{ label: '도면', from: d.name, to: '' }]);
    saveDb(db);
    return { ok: true };
  },

  // 사진의 품목·공간·특이사항
  async updateStepPhoto(id, photoId, note = {}) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'stepPhotos');
    const c = findContract(db, user, id);
    updateStepPhoto(db, user, c, photoId, note);
    saveDb(db);
    return { ok: true };
  },

  // 검수 (기능 contractReview): 담당자가 원본(실물 계약서)과 입력값을 대조한 뒤 [점검 완료] — 필수 항목이 비면 막음
  async setReview(id, done = true) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'contractReview');
    const c = findContract(db, user, id);
    if (done) {
      const missing = [
        !String(c.customerName || '').trim() && '고객명',
        !String(c.customerPhone || '').trim() && '연락처',
        !String(c.aptName || '').trim() && '현장',
        !c.contractDate && '계약일',
        !(c.lineItems || []).length && !Number(c.totalAmount) && '시공내역·금액',
      ].filter(Boolean);
      if (missing.length) throw new ApiError(`비어 있는 필수 항목이 있어 점검 완료할 수 없습니다: ${missing.join(', ')}`);
      c.review = { at: nowIso(), byName: user.name };
      addHistory(c, user, '점검 완료');
    } else {
      c.review = null;
      addHistory(c, user, '점검 완료 취소');
    }
    c.updatedAt = nowIso();
    saveDb(db);
    return contractView(c, user, db);
  },

  // 시공 사진 한 장 지우기
  async removeStepPhoto(id, photoId) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'stepPhotos');
    const c = findContract(db, user, id);
    const i = removeStepPhoto(db, user, c, photoId);
    addHistory(c, user, '시공 사진', [{ label: `${i + 1}차 사진`, from: '', to: `1장 삭제 (남은 ${c.schedules[i]?.photoCount || 0}장)` }]);
    saveDb(db);
    return { photoCount: c.schedules[i]?.photoCount || 0 };
  },

  // 실물 계약서 사진 보기
  // 계약서 스캔(OCR, 기능 contractScan): 연결 여부 — 서버에 ANTHROPIC_API_KEY 가 있어야 함 (브라우저 데모는 안 됨)
  async scanStatus() {
    const { db, user } = await authorize('contract.create');
    requireFeature(db, user, 'contractScan');
    return { configured: !!ocrGateway()?.configured() };
  },

  // 종이 계약서 사진 → 계약 등록 칸에 넣을 값 (저장하지 않음 — 화면에서 확인·고친 뒤 넣고 평소처럼 저장)
  //   image: 사진 하나, 또는 여러 쪽 사진 목록 (기능 contractScanPages — 최대 3장, 한 번에 읽어 합침)
  async scanPaper(image) {
    const { db, user } = await authorize('contract.create');
    requireFeature(db, user, 'contractScan');
    const gw = ocrGateway();
    if (!gw?.configured()) throw new ApiError('계약서 스캔이 아직 연결되지 않았습니다. 운영자에게 문의해 주세요.');
    const pages = Array.isArray(image) ? image : [image];
    if (pages.length > 1) requireFeature(db, user, 'contractScanPages');
    if (!pages.length || pages.length > SCAN_PAGES_MAX) throw new ApiError(`계약서 사진은 ${SCAN_PAGES_MAX}장까지 한 번에 읽을 수 있습니다.`);
    if (pages.some((x) => !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(x || '')))) throw new ApiError('계약서 사진(jpg, png)을 올려 주세요.');
    if (pages.reduce((n, x) => n + x.length, 0) > 5 * 1024 * 1024) throw new ApiError('사진이 너무 큽니다.');
    let r;
    try {
      r = await gw.readContract(pages.length > 1 ? pages : pages[0]);
    } catch (e) {
      // AI 쪽 오류(키·한도·시간 초과 등)는 숫자 상태값이 있음 → 쉬운 말로
      throw new ApiError(e?.status || e?.name === 'APIConnectionTimeoutError' ? '계약서를 읽는 중 AI 연결에 문제가 생겼습니다. 잠시 후 다시 시도해 주세요.' : e.message);
    }
    const str = (v, n) => String(v ?? '').trim().slice(0, n);
    const amt = (v) => Math.max(0, Math.round(Number(v) || 0));
    const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : '');
    return {
      customerName: str(r.customerName, 30),
      customerPhone: formatPhone(str(r.customerPhone, 20)),
      customerPhone2: formatPhone(str(r.customerPhone2, 20)),
      aptName: str(r.address, 100),
      dong: str(r.dong, 10),
      ho: str(r.ho, 10),
      contractDate: date(r.contractDate),
      moveInDate: date(r.moveInDate),
      lineItems: (Array.isArray(r.lineItems) ? r.lineItems : []).slice(0, 50).map((l) => ({ name: str(l.name, 100), qty: Math.max(1, Math.round(Number(l.qty) || 1)), unitPrice: amt(l.unitPrice) })).filter((l) => l.name),
      totalAmount: amt(r.totalAmount),
      discount: amt(r.discount),
      memo: str(r.memo, 500),
      uncertain: (Array.isArray(r.uncertain) ? r.uncertain : []).map((k) => (k === 'address' ? 'aptName' : String(k))).slice(0, 20),
    };
  },

  // 실물 계약서 사진 목록
  async paperPhotos(id) {
    const { db, user } = await authorize('contract.view');
    const c = findReadableContract(db, user, id);
    return paperPhotosOf(db, c)
      .sort((a, b) => a.id - b.id)
      .map((r) => ({ id: r.id, image: r.image, createdAt: r.createdAt }));
  },

  // 실물 계약서 사진 추가/삭제 (add: 새 사진 data URL 들, remove: 지울 사진 번호)
  async setPaperPhotos(id, { add = [], remove = [] } = {}) {
    const { db, user } = await authorize('contract.edit');
    const c = findContract(db, user, id);
    db.paymentReceipts = db.paymentReceipts || [];
    const before = paperPhotosOf(db, c).length;
    const removeIds = new Set((Array.isArray(remove) ? remove : []).map(Number));
    if (removeIds.size) db.paymentReceipts = db.paymentReceipts.filter((r) => !(r.contractId === c.id && r.kind === PAPER_KIND && removeIds.has(r.id)));
    const list = (Array.isArray(add) ? add : []).filter(Boolean);
    if (paperPhotosOf(db, c).length + list.length > PAPER_PHOTOS_MAX) throw new ApiError(`실물 계약서 사진은 계약 1건당 ${PAPER_PHOTOS_MAX}장까지 올릴 수 있습니다.`);
    list.forEach((img) => {
      checkReceiptImage(img);
      db.paymentReceipts.push({ id: nextId(db, 'paymentReceipts'), companyId: user.companyId, contractId: c.id, paymentId: null, kind: PAPER_KIND, image: img, createdAt: nowIso() });
    });
    c.paperPhotoCount = paperPhotosOf(db, c).length;
    if (c.paperPhotoCount !== before) addHistory(c, user, '실물 계약서 사진', [{ label: '사진', from: `${before}장`, to: `${c.paperPhotoCount}장` }]);
    c.updatedAt = nowIso();
    saveDb(db);
    return contractView(c, user, db);
  },

  // 영수증 사진 보기
  async receipt(id, paymentId) {
    const { db, user } = await authorize('contract.view');
    if (!can(user, 'contract.amount')) throw new ApiError('금액·입금 정보 권한이 없습니다.', 'FORBIDDEN');
    const c = findReadableContract(db, user, id);
    if (!ownsContract(user, c)) throw new ApiError('금액·입금 정보 권한이 없습니다.', 'FORBIDDEN');
    const list = (db.paymentReceipts || []).filter((x) => x.contractId === c.id && x.paymentId === Number(paymentId)).sort((a, b) => a.id - b.id);
    if (!list.length) throw new ApiError('첨부된 영수증 사진이 없습니다.', 'NOT_FOUND');
    const images = list.map((r) => ({ id: r.id, image: r.image, createdAt: r.createdAt }));
    return { images, image: images[0].image, createdAt: images[0].createdAt }; // image: 예전 화면 호환
  },

  // 입금 등록 (금액 권한 필요)
  async addPayment(id, payment) {
    const { db, user } = await authorize('contract.edit');
    if (!can(user, 'contract.amount')) throw new ApiError('금액·입금 정보 권한이 없습니다.', 'FORBIDDEN');
    const c = findContract(db, user, id);
    if (c.deletedAt) throw new ApiError('휴지통에 있는 계약입니다.');
    c.payments = c.payments || [];
    const p = normalizePayment({ ...payment, byName: user.name, hasReceipt: false, receiptCount: 0 }, usedPaymentId(db, c) + 1);
    c.payments.push(p);
    changeReceipts(db, user, c, p, { ...receiptChangesOf(payment), image: payment.receiptImage || undefined });
    addHistory(c, user, `${p.kind === '환불' ? '환불' : '입금'} 등록`, [{ label: p.kind, from: '-', to: `${won(p.amount)}원 (${p.method})` }]);
    c.updatedAt = nowIso();
    saveDb(db);
    return contractView(c, user, db);
  },

  // 입금 수정
  async updatePayment(id, paymentId, payment) {
    const { db, user } = await authorize('contract.edit');
    if (!can(user, 'contract.amount')) throw new ApiError('금액·입금 정보 권한이 없습니다.', 'FORBIDDEN');
    const c = findContract(db, user, id);
    const idx = (c.payments || []).findIndex((x) => x.id === Number(paymentId));
    if (idx < 0) throw new ApiError('입금 내역을 찾을 수 없습니다.', 'NOT_FOUND');
    const before = c.payments[idx];
    const p = normalizePayment({ ...payment, byName: before.byName || '', createdAt: before.createdAt, hasReceipt: before.hasReceipt, receiptCount: before.receiptCount }, before.id);
    c.payments[idx] = p;
    changeReceipts(db, user, c, p, receiptChangesOf(payment));
    addHistory(c, user, '입금 수정', [{ label: `${before.kind} ${before.date}`, from: `${won(before.amount)}원`, to: `${won(p.amount)}원` }]);
    c.updatedAt = nowIso();
    saveDb(db);
    return contractView(c, user, db);
  },

  // 입금의 영수증 사진만 추가/삭제 (계약 수정 화면의 입금 줄 [+ 사진])
  async paymentPhotos(id, paymentId, { add = [], remove = [] } = {}) {
    const { db, user } = await authorize('contract.edit');
    if (!can(user, 'contract.amount')) throw new ApiError('금액·입금 정보 권한이 없습니다.', 'FORBIDDEN');
    const c = findContract(db, user, id);
    const p = (c.payments || []).find((x) => x.id === Number(paymentId));
    if (!p) throw new ApiError('입금 내역을 찾을 수 없습니다.', 'NOT_FOUND');
    const before = p.receiptCount || 0;
    changeReceipts(db, user, c, p, { add: Array.isArray(add) ? add : [], remove: Array.isArray(remove) ? remove : [] });
    if (p.receiptCount !== before) addHistory(c, user, '영수증 사진 변경', [{ label: `${p.kind} ${p.date}`, from: `${before}장`, to: `${p.receiptCount}장` }]);
    c.updatedAt = nowIso();
    saveDb(db);
    return contractView(c, user, db);
  },

  // 입금 삭제 (영수증 사진도 함께)
  async removePayment(id, paymentId) {
    const { db, user } = await authorize('contract.edit');
    if (!can(user, 'contract.amount')) throw new ApiError('금액·입금 정보 권한이 없습니다.', 'FORBIDDEN');
    const c = findContract(db, user, id);
    const p = (c.payments || []).find((x) => x.id === Number(paymentId));
    if (!p) throw new ApiError('입금 내역을 찾을 수 없습니다.', 'NOT_FOUND');
    c.payments = c.payments.filter((x) => x !== p);
    cleanReceipts(db, c);
    addHistory(c, user, '입금 삭제', [{ label: `${p.kind} ${p.date}`, from: `${won(p.amount)}원`, to: '삭제' }]);
    c.updatedAt = nowIso();
    saveDb(db);
    return contractView(c, user, db);
  },

  // ---------------- 상담내역 ----------------
  async addNote(id, text) {
    const { db, user } = await authorize('contract.view');
    const body = String(text || '').trim();
    if (!body) throw new ApiError('상담 내용을 입력해 주세요.');
    const c = findReadableContract(db, user, id);
    c.notes = c.notes || [];
    c.notes.push({ id: Math.max(0, ...c.notes.map((n) => n.id)) + 1, at: nowIso(), byId: user.id, byName: user.name, text: body.slice(0, 2000) });
    c.updatedAt = nowIso();
    saveDb(db);
  },

  // 고객모바일 바로가기 링크 (알림톡 버튼·문자용) — 누르면 이 고객으로 바로 로그인
  //   계약마다 추측할 수 없는 고유 값(난수) 하나 (처음 요청할 때 만들어 저장)
  //   기능 customerLinkExpiry: 만든 지 30일 지나면 열리지 않음 → 다시 보낼 때(이 호출) 새 값으로 바뀜
  //   renew: 사무실 [새 링크 만들기] — 지금 링크를 끊고 새 값 (계약 수정 권한)
  async customerLink(id, { renew = false } = {}) {
    const { db, user } = await authorize('contract.view');
    const c = findReadableContract(db, user, id);
    if (renew && !can(user, 'contract.edit')) throw new ApiError('계약 수정 권한이 있어야 새 링크를 만들 수 있습니다.', 'FORBIDDEN');
    if (renew) issueCustomerToken(c);
    if (renew || ensureCustomerToken(db, c)) saveDb(db);
    const company = db.companies.find((x) => x.id === c.companyId);
    const expiry = hasFeature(company, 'customerLinkExpiry');
    const issuedAt = customerTokenIssuedAt(c);
    return {
      token: c.customerToken,
      url: `${publicBaseUrl().replace(/\/+$/, '')}/${company?.code || ''}/c/${c.customerToken}`,
      issuedAt,
      expiresAt: expiry && issuedAt ? new Date(Date.parse(issuedAt) + CUSTOMER_LINK_DAYS * DAY_MS).toISOString() : '',
      days: expiry ? CUSTOMER_LINK_DAYS : 0,
    };
  },

  // 계약자 연결 바로잡기 (한 번만): 예전에는 전화번호만으로 계약자를 찾아서
  //   동명이인·전화번호 없는 계약(예전 자료)·가족이 같은 번호를 쓴 계약이 엉뚱한 계약자에 묶였음
  //   → 이름 + 전화번호(없으면 현장)로 다시 연결. 화면이 로그인 뒤 자동으로 부름 (이미 했으면 바로 끝)
  async repairCustomerLinks() {
    const { db, user } = await authorize('contract.edit');
    const company = companyOf(db, user);
    if (!company) return { fixed: 0, restored: 0 };
    const mine = db.contracts.filter((x) => x.companyId === user.companyId);
    let fixed = 0;
    let restored = 0;
    if (!(company.customerLinksFixed >= CUSTOMER_LINKS_VERSION)) {
      for (const c of mine) {
        const linked = db.customers.find((x) => x.id === c.customerId);
        if (linked && sameCustomer(linked, c.customerName, c.customerPhone, c)) continue;
        const cust = upsertCustomerForContract(db, user, c.customerName, c.customerPhone, c.customerPhone2, c);
        if (cust.id !== c.customerId) {
          c.customerId = cust.id;
          fixed++;
        }
      }
      company.customerLinksFixed = CUSTOMER_LINKS_VERSION;
    }
    // 서명 되돌리기 (한 번만): 예전에는 서명 뒤 금액·시공내용을 고치면 서명이 풀리고 서명 링크 값도 지워졌음
    //   → 이제는 다시 서명받지 않으므로, 그렇게 풀린 계약을 서명완료로 되돌림 (서명 이미지는 그대로 남아 있음)
    //   링크 값: 같이 서명한 계약에 남은 값 → 다시 요청해서 생긴 지금 값 → 없으면 새로 만듦 (고객확인페이지 링크로도 열림)
    if (!company.signRestored) {
      for (const c of mine) {
        const e = c.esign || {};
        if (e.status === ESIGN_STATUS.SIGNED || !e.previousSignedAt || !e.signedAt) continue;
        const peer = mine.find((x) => x !== c && x.esign?.status === ESIGN_STATUS.SIGNED && x.esign.token && x.esign.signedAt === e.signedAt && x.esign.signerName === e.signerName);
        const token = peer?.esign.token || e.token || newToken();
        const pastTokens = [...new Set([...(e.pastTokens || []), e.token].filter((v) => v && v !== token))].slice(-10);
        const { previousSignedAt, ...rest } = e; // eslint-disable-line no-unused-vars
        c.esign = { ...rest, status: ESIGN_STATUS.SIGNED, token, ...(pastTokens.length ? { pastTokens } : {}) };
        addHistory(c, user, '서명완료로 되돌림 (수정해도 다시 서명받지 않도록 바뀜)');
        restored++;
      }
      company.signRestored = true;
    }
    saveDb(db);
    return { fixed, restored };
  },

  // 계약서 보기: 고객에게 한 장으로 가는 계약 묶음 (첫 번째 = 요청한 계약 기준 서명 이미지 포함)
  async signBundle(id) {
    const { db, user } = await authorize('contract.view');
    const base = findReadableContract(db, user, id);
    const list = signBundle(db, user, base, readableContracts(db, user));
    const signature = base.esign?.signature;
    const views = list.map((c) => {
      const v = contractView(c, user, db);
      if (signature && c.esign?.status === ESIGN_STATUS.SIGNED && (c === base || c.esign.token === base.esign.token)) v.esign.signature = signature;
      return v;
    });
    // 묶음 전체가 같은 링크일 때만 기존 링크 사용 (따로 보낸 예전 링크가 섞여 있으면 다시 요청 → 한 장으로 합침)
    const t = base.esign?.token;
    const token = t && base.esign.status !== ESIGN_STATUS.NONE && list.every((c) => c.esign?.token === t) ? t : null;
    return { contracts: views, token, url: token ? signUrlOf(token) : '' };
  },

  // 시공 확인 서명 그림 (기능 workConfirm) → { image } — 누가·언제는 계약의 workConfirm 에
  async workConfirmSign(id) {
    const { db, user } = await authorize('contract.view');
    requireFeature(db, user, 'workConfirm');
    const c = findReadableContract(db, user, id);
    const r = (db.paymentReceipts || []).find((x) => x.contractId === c.id && x.kind === WORK_CONFIRM_KIND);
    if (!r) throw new ApiError('시공 확인 서명이 없습니다.', 'NOT_FOUND');
    return { image: r.image };
  },

  // 시공 확인 서명 지우기 (잘못 받았을 때) — 지우면 다시 받을 수 있음
  async clearWorkConfirm(id) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'workConfirm');
    const c = findContract(db, user, id);
    if (!c.workConfirm) throw new ApiError('시공 확인 서명이 없습니다.', 'NOT_FOUND');
    addHistory(c, user, '시공 확인 서명 지움', [{ label: '서명자', from: c.workConfirm.name, to: '' }]);
    delete c.workConfirm;
    db.paymentReceipts = (db.paymentReceipts || []).filter((x) => !(x.contractId === c.id && x.kind === WORK_CONFIRM_KIND));
    saveDb(db);
    return contractView(c, user, db);
  },

  // 서명 당시 계약서들 (기능 signSnapshot, 최근 것부터) — 금액 권한이 없으면 금액을 가림
  async signSnapshots(id) {
    const { db, user } = await authorize('contract.view');
    requireFeature(db, user, 'signSnapshot');
    const c = findReadableContract(db, user, id);
    const showAmount = ownsContract(user, c) && can(user, 'contract.amount');
    return (db.paymentReceipts || [])
      .filter((r) => r.contractId === c.id && r.kind === SNAPSHOT_KIND)
      .sort((a, b) => b.id - a.id)
      .map((r) => ({
        id: r.id,
        signedAt: r.signedAt,
        signerName: r.signerName,
        company: clone(r.company),
        contracts: r.contracts.map((x) => {
          const v = clone(x);
          v.esign.signature = r.signature;
          return showAmount ? v : hideAmounts(v);
        }),
      }));
  },

  // POST /api/contracts/:id/esign  → 고객에게 서명 링크 발송
  //   같은 계약자·현장의 서명 안 된 계약(줄눈·청소 등)을 한 링크로 묶어 한 번에 서명
  //   서명요청 권한, 또는 계약 등록 권한(등록 직후 그 자리에서 고객 서명 받기)이 있으면 됨
  async requestSign(id) {
    const { db, user } = await authorizeAny(['esign.send', 'contract.create']);
    const c = findContract(db, user, id);
    if (c.deletedAt) throw new ApiError('휴지통에 있는 계약입니다.');
    if (c.esign?.status === ESIGN_STATUS.SIGNED) throw new ApiError('이미 서명이 완료된 계약입니다.');
    const list = signBundle(db, user, c);
    const token = newToken();
    const together = list.length > 1 ? list.map((x) => x.category).join('·') : '';
    for (const x of list) {
      // 예전에 보낸 서명 링크도 계속 열리게 이전 값을 보관 (bundleByToken)
      const pastTokens = [...new Set([...(x.esign?.pastTokens || []), x.esign?.token].filter(Boolean))].slice(-10);
      x.esign = { ...x.esign, status: ESIGN_STATUS.WAITING, token, pastTokens, requestedAt: nowIso(), requestedBy: user.id };
      x.updatedAt = nowIso();
      addHistory(x, user, together ? `전자서명 요청 (${together} 한 장으로)` : '전자서명 요청');
    }
    saveDb(db);
    return { token, url: signUrlOf(token), count: list.length, ids: list.map((x) => x.id) };
  },
};

// 링크용 고유값 만들기
const newToken = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

// ---------------- 고객 링크 사용 기간 (기능 customerLinkExpiry) ----------------
//   고객확인페이지 값(customerToken)은 만든 때(customerTokenAt)부터 30일 — 예전 값(만든 때 없음)은 계약 등록일부터
//   서명 링크 값으로 고객 페이지에 들어올 때는 서명 요청·서명한 때부터 30일 (서명 화면 자체는 그대로 열림)
export const CUSTOMER_LINK_DAYS = 30;
const DAY_MS = 86400000;
// 이 계약 업체가 링크 30일 기능을 켰는지
const linkExpiryOn = (db, c) => hasFeature(db.companies.find((x) => x.id === c.companyId), 'customerLinkExpiry');
// 고객 링크를 만든 때 (없으면 계약 등록일)
const customerTokenIssuedAt = (c) => c.customerTokenAt || c.createdAt || '';
// 만든 지 30일이 지났는지
const tooOld = (at) => !at || !(Date.now() - Date.parse(at) <= CUSTOMER_LINK_DAYS * DAY_MS);
// 고객 링크 새로 만들기
function issueCustomerToken(c) {
  c.customerToken = newToken();
  c.customerTokenAt = nowIso();
}
// 고객 링크 기간이 지났는지
const customerTokenExpired = (db, c) => linkExpiryOn(db, c) && tooOld(customerTokenIssuedAt(c));
// 링크 값이 없거나 기간이 지났으면 새로 만듦 → 새로 만들었으면 true
function ensureCustomerToken(db, c) {
  if (c.customerToken && !customerTokenExpired(db, c)) return false;
  issueCustomerToken(c);
  return true;
}
// 서명 링크 기간이 지났는지 (마지막 요청·서명 때부터)
const esignLinkExpired = (db, c) => {
  if (!linkExpiryOn(db, c)) return false;
  const at = [c.esign?.signedAt, c.esign?.requestedAt].filter(Boolean).sort().pop() || c.createdAt;
  return tooOld(at);
};
const LINK_EXPIRED_MSG = `링크 사용 기간(${CUSTOMER_LINK_DAYS}일)이 지났습니다. 업체에 새 링크를 요청해 주세요.`;

// 고객에게 보낼 서명 주소
const signUrlOf = (token) => `${publicBaseUrl().replace(/\/+$/, '')}/sign/${token}`;

// ============================================================
// 전자서명 / 고객 모바일웹 (로그인 불필요)   GET/POST /api/esign/:token
// ============================================================

export const esign = {
  // 계약서에 함께 넣는 시공 도면 (기능 drawings + drawingsInContract) — 서명 링크로 보는 고객용, 아이콘 메모는 뺌
  async drawings(token) {
    const db = await loadDb();
    const list = bundleByToken(db, token);
    const company = db.companies.find((x) => x.id === list[0].companyId);
    if (!hasFeature(company, 'drawings') || !hasFeature(company, 'drawingsInContract')) return [];
    return list.filter((c) => customerDrawingList(db, c).length).map((c) => ({ ...drawingGroup(db, c, { forCustomer: true }), iconImages: iconImagesOf(db, company, iconKeysIn(db, c, customerDrawingList(db, c))) }));
  },

  // 한 링크에 묶인 계약들(줄눈·청소 등)을 한 장의 계약서로
  async getByToken(token) {
    const db = await loadDb();
    const list = bundleByToken(db, token);
    const company = db.companies.find((x) => x.id === list[0].companyId);
    const signature = list.find((c) => c.esign.signature)?.esign.signature;
    const views = list.map((c) => {
      const view = clone(c);
      view.no = numberOf(db, c);
      view.ownerName = db.users.find((u) => u.id === c.ownerId)?.name || ''; // 계약서의 '상담자' (계약을 작성한 실장)
      if (view.esign.status === ESIGN_STATUS.SIGNED) {
        if (signature) view.esign.signature = signature; // 서명 완료 후에는 고객 본인 서명 표시
      } else delete view.esign.signature;
      delete view.history;
      // 도면 아이콘의 사무실 메모는 고객에게 보이지 않게
      // 확정된 도면만(기능 drawingConfirm), 아이콘 메모 없이
      view.drawings = customerDrawingList(db, c).map((d) => ({ ...d, icons: (d.icons || []).map(({ note, circuit, ...ic }) => ic) })); // eslint-disable-line no-unused-vars
      delete view.contractFiles;
      delete view.customerDocs;
      delete view.memo; // 내부 메모는 고객에게 노출하지 않음
      delete view.happyCallMemo;
      delete view.notes;
      delete view.engineerNote;
      INNER_FIELDS.forEach((k) => delete view[k]); // 기사 도급가·정산·접속 기록 등 사무실 자료는 고객에게 보내지 않음
      return view;
    });
    const brand = list[0].brand;
    return {
      contract: views[0],
      contracts: views,
      // 계약 조건은 이 계약 브랜드 것만 (ContractDocument 가 brandTerms 로 계산)
      company: {
        drawingSymbols: hasFeature(company, 'drawingSymbols'), // 도면 아이콘 그림 (서명 화면은 로그인이 없어 여기서 알려 줌)
        name: company.name,
        ceo: company.ceo,
        bizNo: company.bizNo,
        address: company.address,
        ...Object.fromEntries(COMPANY_DOC_FIELDS.map((k) => [k, company[k] || ''])), // 신화탄성 양식 계약서 하단 업체 정보
        code: company.code,
        ...(hasFeature(company, 'paintContract') ? { features: { paintContract: true } } : {}), // 서명 화면도 같은 계약서 양식
        contractTerms: { [brand]: clone(company.contractTerms?.[brand] || []) },
      },
    };
  },

  // 고객 서명 저장 (묶음 계약 모두 서명 완료)
  async sign(token, { signerName, signature, agreed }) {
    const db = await loadDb();
    const list = bundleByToken(db, token);
    if (list.some((c) => c.esign.status === ESIGN_STATUS.SIGNED)) throw new ApiError('이미 서명이 완료된 계약입니다.');
    if (!agreed) throw new ApiError('계약 내용에 동의해 주세요.');
    if (!signerName?.trim()) throw new ApiError('서명자 성함을 입력해 주세요.');
    if (!signature) throw new ApiError('서명을 해 주세요.');
    const info = await clientInfo(); // 서명 증빙: 접속 기기(서버에서는 IP 포함)
    const signedAt = nowIso();
    const company = db.companies.find((x) => x.id === list[0].companyId);
    const terms = contractTermsFor(company, list[0].brand, list.map((c) => c.category)); // 서명 당시 계약 조건 보관 (나중에 조건을 바꿔도 그대로)
    for (const c of list) {
      c.esign = { ...c.esign, status: ESIGN_STATUS.SIGNED, signerName: signerName.trim(), signature, signedAt, terms, ...info };
      c.updatedAt = signedAt;
      addHistory(c, { id: null, name: `고객(${signerName.trim()})`, role: 'CUSTOMER' }, '전자서명 완료');
    }
    if (hasFeature(company, 'signSnapshot')) saveSignSnapshot(db, company, list, signature);
    saveDb(db);
  },
};

// ---------------- 서명 당시 계약서 보관 (기능 signSnapshot) ----------------
//   사진 표(paymentReceipts)에 kind 'signSnapshot' 으로 계약마다 한 줄 — 계약 자료와 따로라 목록이 무거워지지 않고, 나중에 계약을 고쳐도 바뀌지 않음
//   다시 서명받으면 한 줄 더 쌓임 (예전 것도 남음). 도면 그림은 넣지 않음
const SNAPSHOT_KIND = 'signSnapshot';
// 계약서에 필요 없는 사무실 자료 (고객 서명 화면·보관본에서 모두 뺌)
const INNER_FIELDS = ['engSeen', 'workConfirm', 'customerToken', 'customerTokenAt', 'customerVisits', 'lineDone', 'settles', 'settlePrices', 'scheduleMemo', 'taxRequest', 'asLogs', 'review', 'links', 'dayBefore'];
const SNAPSHOT_DROP = [...INNER_FIELDS, 'history', 'memo', 'happyCallMemo', 'notes', 'engineerNote', 'drawings', 'contractFiles', 'customerDocs'];

function saveSignSnapshot(db, company, list, signature) {
  const contracts = list.map((c) => {
    const v = clone(c);
    SNAPSHOT_DROP.forEach((k) => delete v[k]);
    const { token, pastTokens, signature: _sig, ...esign } = v.esign; // eslint-disable-line no-unused-vars
    return { ...v, esign, no: numberOf(db, c), ownerName: db.users.find((u) => u.id === c.ownerId)?.name || '' };
  });
  const co = {
    ...Object.fromEntries(['name', 'ceo', 'bizNo', 'address', 'code', ...COMPANY_DOC_FIELDS].map((k) => [k, company[k] || ''])),
    ...(hasFeature(company, 'paintContract') ? { features: { paintContract: true } } : {}),
  };
  db.paymentReceipts = db.paymentReceipts || [];
  list.forEach((c) =>
    db.paymentReceipts.push({ id: nextId(db, 'paymentReceipts'), companyId: c.companyId, contractId: c.id, paymentId: null, kind: SNAPSHOT_KIND, signedAt: c.esign.signedAt, signerName: c.esign.signerName, signature, contracts, company: co, createdAt: nowIso() }),
  );
}

// 서명 링크 값 → 한 장으로 묶인 계약들
//   /e/?q=값 에는 지금 서명 링크 값 말고도 이런 값이 올 수 있어 모두 받아 줌 (알림톡을 받은 고객이 '안 열린다'고 하지 않게)
//     - 다시 서명 요청하기 전에 보냈던 예전 서명 링크 값 (pastTokens)
//     - 고객확인페이지 값(customerToken) — 계약완료 알림톡의 #{ecode} 는 이 값이라 /e/?q= 로 보내도 열리게
function bundleByToken(db, token) {
  const t = String(token || '');
  const live = (x) => !x.deletedAt;
  const byToken = (v) => (v ? db.contracts.filter((x) => live(x) && x.esign?.token === v).sort((a, b) => a.id - b.id) : []);
  let list = byToken(t);
  if (!list.length && t) {
    const c = db.contracts.find((x) => live(x) && ((x.esign?.pastTokens || []).includes(t) || x.customerToken === t));
    if (c && !(c.esign?.pastTokens || []).includes(t) && customerTokenExpired(db, c)) throw new ApiError(LINK_EXPIRED_MSG, 'LINK_EXPIRED');
    if (c) list = c.esign?.token ? byToken(c.esign.token) : [c];
  }
  if (!list.length) throw new ApiError('유효하지 않거나 만료된 서명 링크입니다.', 'NOT_FOUND');
  return list;
}

// ============================================================
// 알림톡   POST /api/notifications   (서버에서 비즈고 API 호출)
// ============================================================

export const notifications = {
  // templateKey/templateCode/variables/buttons: 비즈고 알림톡 발송용 (utils/alimtalk.js 에서 만든 값)
  // 알림톡 발송: 비즈고 연결(서버 + API Key)이 있으면 실제 발송, 없으면(데모) 기록만 (result 'MOCK')
  //   템플릿 코드·채널은 운영자(super) 알림톡연결 화면에서 업체·브랜드별로 — 승인된 코드가 없으면 보내지 않고 안내
  //   알림톡은 따로 권한 없이 계약을 볼 수 있는 직원이면 누구나 보냄 (볼 수 없는 계약은 findContract 가 막음)
  async send({ contractId, template, templateKey, variables, buttons, target, brand, receiverName, receiverPhone, message }) {
    const { db, user } = await authorize('contract.view');
    requireFeature(db, user, 'alimtalk');
    const contract = findReadableContract(db, user, contractId); // 볼 수 있는 계약이면 알림톡 발송 가능 (다른 사람 계약 포함)
    if (digitsOnly(receiverPhone).length < 10) throw new ApiError('수신자 연락처가 없습니다.');
    const tpl = ALIMTALK_TEMPLATES[templateKey];
    if (!tpl) throw new ApiError('알림톡 종류가 올바르지 않습니다.');
    const company = db.companies.find((x) => x.id === user.companyId) || {};
    const cfg = company.alimtalk?.brands?.[brand] || {};
    const code = String(cfg.codes?.[templateKey] || '').trim();
    const gw = alimtalkGateway();
    const live = !!(gw && gw.configured());
    if (live && !code) throw new ApiError(`${brand} [${tpl.label}] 알림톡은 아직 비즈고 템플릿 코드가 없습니다. 운영자에게 승인된 템플릿 코드 등록을 요청해 주세요.`);
    // 템플릿에 있는 #{빈칸}만 골라 보냄
    const names = [...new Set([tpl.body, ...tpl.buttons.map((x) => x.url)].join(' ').match(/#\{[^}]+\}/g) || [])].map((x) => x.slice(2, -1));
    const vars = { ...(variables && typeof variables === 'object' ? variables : {}) };
    // 버튼 링크 값 #{ecode}: 화면이 보낸 값이 비었거나 이 계약 것이 아니면 서버가 채움 (빈 링크 /e/?q= 로 나가지 않게)
    //   /e/?q= 와 /업체/c/?q= 는 서명 링크 값·고객확인페이지 값 어느 쪽이든 열림 (bundleByToken, customerApp.linkLogin)
    if (names.includes('ecode')) {
      const given = String(vars.ecode || '').trim();
      // 기간이 지난 고객 링크 값은 쓰지 않음 (기능 customerLinkExpiry — 새 값으로 바꿔 보냄)
      const liveCustomer = contract.customerToken && !customerTokenExpired(db, contract) ? contract.customerToken : '';
      const mine = [liveCustomer, contract.esign?.token, ...(contract.esign?.pastTokens || [])].filter(Boolean);
      if (!given || !mine.includes(given)) {
        if (templateKey === '서명요청' && contract.esign?.token) vars.ecode = contract.esign.token;
        else {
          ensureCustomerToken(db, contract);
          vars.ecode = contract.customerToken;
        }
      }
    }
    const replaceWords = Object.fromEntries(names.map((k) => [k, String(vars[k] ?? '').slice(0, 500)]));
    const log = {
      id: nextId(db, 'notifications'),
      companyId: user.companyId,
      contractId,
      template,
      templateKey,
      templateCode: code,
      variables: replaceWords,
      buttons: Array.isArray(buttons) ? buttons.slice(0, 5).map((b) => ({ ...b, url: String(b?.url || '').replace(/([?&]q=)(?=$|&)/, `$1${replaceWords.ecode || ''}`) })) : [],
      target,
      brand,
      receiverName,
      receiverPhone,
      message,
      sentBy: user.id,
      sentAt: nowIso(),
      result: 'MOCK',
    };
    let failure = null;
    if (live) {
      try {
        const r = await gw.sendAlimtalk({ to: receiverPhone, templateCode: code, replaceWords, senderKey: cfg.senderKey || '', channel: cfg.channel || '', ref: `c${contractId}` });
        log.result = 'SENT';
        log.msgKey = r.msgKey || '';
      } catch (e) {
        log.result = 'FAILED';
        log.error = String(e.message || '').slice(0, 300);
        failure = e;
      }
    }
    db.notifications.push(log);
    saveDb(db); // 실패도 기록
    if (failure) throw new ApiError(`알림톡 발송 실패: ${failure.message}`);
    return clone(log);
  },

  // 업체별 알림톡 설정 (운영자 super 전용): 브랜드마다 { 카카오톡 채널, 템플릿 코드(승인된 것) }
  //   company.alimtalk = { brands: { 더좋은집: { channel: '@thegood7777', codes: { 서명요청: '…', … } }, … } }
  async saveAlimtalkSettings({ companyId, brands } = {}) {
    const { db, user } = await authorize();
    if (user.role !== ROLES.SUPER) throw new ApiError('운영자만 바꿀 수 있습니다.', 'FORBIDDEN');
    const company = db.companies.find((x) => x.id === Number(companyId));
    if (!company) throw new ApiError('업체를 선택해 주세요.');
    const names = company.brands?.length ? company.brands : Object.keys(brands || {});
    const badKey = names.find((b) => brands?.[b]?.senderKey && !/^[0-9A-Za-z]{30,}$/.test(String(brands[b].senderKey).trim()));
    if (badKey) throw new ApiError(`${badKey}: 발신프로필 키 형식이 아닙니다. 비즈고 카카오 발신프로필 관리 화면의 긴 영문·숫자 키(보통 40자리)를 넣어 주세요.`);
    const clean = Object.fromEntries(
      names.map((b) => [
        b,
        {
          channel: String(brands?.[b]?.channel || '').trim().slice(0, 60),
          senderKey: String(brands?.[b]?.senderKey || '').trim().slice(0, 100), // 채널 목록이 안 나올 때 직접 입력
          codes: Object.fromEntries(Object.keys(ALIMTALK_TEMPLATES).map((k) => [k, String(brands?.[b]?.codes?.[k] || '').trim().slice(0, 60)])),
        },
      ]),
    );
    company.alimtalk = { brands: clean };
    saveDb(db);
    return clone(company.alimtalk);
  },

  // ---------------- 비즈고 연결 (운영자 super 전용) ----------------
  // 연결 상태: API Key 등록 여부 + 카카오 발신프로필(채널) 목록 + 업체별 설정
  async gatewayStatus() {
    const { db, user } = await authorize();
    if (user.role !== ROLES.SUPER) throw new ApiError('운영자만 확인할 수 있습니다.', 'FORBIDDEN');
    const companies = db.companies.map((c) => ({ id: c.id, name: c.name, code: c.code, brandList: clone(c.brands || []), brands: clone(c.alimtalk?.brands || {}) }));
    const gw = alimtalkGateway();
    if (!gw) return { mode: 'demo', configured: false, senders: [], companies, error: '데모 모드에서는 알림톡을 보낼 수 없습니다.' };
    if (!gw.configured()) return { mode: 'server', configured: false, senders: [], companies, error: 'Vercel 환경변수 BIZGO_API_KEY 가 없습니다.' };
    try {
      return { mode: 'server', configured: true, senders: await gw.listSenders(), companies, error: '' };
    } catch (e) {
      return { mode: 'server', configured: true, senders: [], companies, error: e.message, code: e.code || '' };
    }
  },

  // 시험 발송: 승인된 템플릿 코드 + 빈칸 값으로 한 번호에 실제 발송
  async testSend({ to, templateCode, replaceWords, channel, senderKey } = {}) {
    const { user } = await authorize();
    if (user.role !== ROLES.SUPER) throw new ApiError('운영자만 시험 발송할 수 있습니다.', 'FORBIDDEN');
    const gw = alimtalkGateway();
    if (!gw) throw new ApiError('데모 모드에서는 알림톡을 보낼 수 없습니다.');
    try {
      const r = await gw.sendAlimtalk({ to, templateCode: String(templateCode || '').trim(), replaceWords: replaceWords || {}, senderKey: String(senderKey || '').trim(), channel: channel || '', ref: 'test-super' });
      return { ok: true, msgKey: r.msgKey };
    } catch (e) {
      throw new ApiError(e.message || '발송에 실패했습니다.');
    }
  },

  // 시험 발송 결과: 비즈고가 '접수'한 뒤 카카오에 실제로 도착했는지 (메시지 키로 조회)
  async testResult(msgKey) {
    const { user } = await authorize();
    if (user.role !== ROLES.SUPER) throw new ApiError('운영자만 확인할 수 있습니다.', 'FORBIDDEN');
    const gw = alimtalkGateway();
    if (!gw?.inquiryReport) throw new ApiError('데모 모드에서는 확인할 수 없습니다.');
    try {
      return await gw.inquiryReport(msgKey);
    } catch (e) {
      throw new ApiError(e.message || '결과를 확인하지 못했습니다.');
    }
  },

  // 이 계약의 알림톡 보낸 기록
  async history(contractId) {
    const { db, user } = await authorize('contract.view');
    return clone(db.notifications.filter((n) => n.companyId === user.companyId && n.contractId === contractId));
  },
};

// ============================================================
// 통계/진행현황   GET /api/reports/contracts?dateType=&from=&to=
// ============================================================

// ============================================================
// 고객모바일 (/{업체}/c) — 고객이 이름+휴대폰번호, 또는 알림톡 링크로 들어와 내 계약 확인
//   직원 로그인과 같은 쿠키에 customer 칸만 따로 저장 (직원이 고객 링크를 열어도 직원 로그인 유지)
//   보여주는 것: 진행상태·시공일정·담당기사·금액 요약·고객 참고사항·계약서(서명) — 내부 메모·입금 상세는 제외
// ============================================================

// 이름 비교용 (띄어쓰기 무시)
const nameKey = (s) => String(s || '').replace(/\s+/g, '');
// 이 계약이 로그인한 고객의 것인지 (업체·이름·전화)
const ownedBy = (c, cust) =>
  c.companyId === cust.companyId &&
  !c.deletedAt &&
  nameKey(c.customerName) === nameKey(cust.name) &&
  [c.customerPhone, c.customerPhone2].some((p) => p && digitsOnly(p) === cust.phone);

// 기능 customerScheduleText: 고객에게는 조명 시공일만 글자로 (목공·도배 등은 날짜가 자주 바뀌어 알리지 않음, 달력 숨김)
const isLightingContract = (c) => /조명/.test(c.category || '');

// 고객 화면에 보여 줄 계약 모양 (금액·서명·일정·문서 수)
function customerContractView(db, c) {
  const a = calcAmounts(c);
  const waiting = c.esign?.status === ESIGN_STATUS.WAITING || c.esign?.status === ESIGN_STATUS.SIGNED;
  const company = db.companies.find((x) => x.id === c.companyId);
  const textOnly = hasFeature(company, 'customerScheduleText');
  const showSchedule = !textOnly || isLightingContract(c);
  return {
    id: c.id,
    no: numberOf(db, c),
    brand: c.brand,
    category: c.category,
    workType: c.workType,
    status: c.status,
    completedDate: c.completedDate || '',
    contractDate: c.contractDate,
    address: formatAddress(c),
    lineItems: (c.lineItems || []).map((l) => ({ name: l.name, qty: l.qty, detail: l.detail || '' })),
    items: c.items || '',
    customerNote: c.customerNote || '',
    schedules: showSchedule
      ? c.schedules
          .filter((s) => !textOnly || s.date)
          .map((s) => ({
            date: s.date || '',
            time: s.time || '',
            ampm: s.ampm || '',
            assigneeName: textOnly ? '' : assigneeOf(db, s).assigneeName.replace(/^\[팀\]\s*/, ''),
            done: s.mobileStatus === '시공완료' || c.status === '시공완료',
          }))
      : [],
    scheduleText: textOnly, // 화면: '조명 시공일' 글자로만 · 날짜 없으면 '확정되면 안내'
    scheduleHidden: !showSchedule, // 조명이 아닌 시공: 날짜 대신 '담당자가 따로 안내'
    tax: hasFeature(company, 'taxRequest') ? { on: true, request: taxRequestView(c), kinds: TAX_KINDS.filter((k) => hasFeature(company, k === '세금계산서' ? 'taxReqInvoice' : 'taxReqCash')), cert: hasFeature(company, 'taxReqCert') } : null, // 현금영수증·세금계산서 요청
    amounts: { total: a.total, discount: a.discount + a.voucher, actual: a.actual - a.canceled, deposit: a.byKind['계약금'] || 0, paid: a.paid - a.refund, balance: a.balance },
    esign: { status: c.esign?.status || ESIGN_STATUS.NONE, token: waiting ? c.esign.token : null, signedAt: c.esign?.signedAt || null },
    drawingCount: customerSeesDrawings(db, c) ? customerDrawingList(db, c).length : 0, // 고객 도면 보기 (기능 drawings + customerDrawings, 확정된 것만)
    docCount: customerDocCount(db, c), // 고객이 내려받을 수 있는 문서 수 (기능 customerDocs)
    bank: a.balance > 0 ? bankText(company) : '', // 잔금 입금 계좌 (기능 bankAccount)
    confirm: workConfirmView(company, c), // 시공 확인 서명 (기능 workConfirm)
    install: customerInstall(company, c), // 설치 진행 { done, total } (기능 customerInstall — 기사가 도면에서 설치 체크한 수)
  };
}

// 고객 페이지 설치 진행 (기능 drawings + drawingField + customerInstall): 도면 아이콘 중 기사가 설치 체크한 수 — 아이콘 없으면 null
function customerInstall(company, c) {
  if (!hasFeature(company, 'drawings') || !hasFeature(company, 'drawingField') || !hasFeature(company, 'customerInstall')) return null;
  const n = contractInstallCount(c);
  return n.total ? n : null;
}

// 고객이 내려받을 수 있는 문서 (기능 customerDocs) — 사무실이 고른 것 중 지금 실제로 있는 것만
function customerDocItems(db, c) {
  const company = db.companies.find((x) => x.id === c.companyId);
  if (!hasFeature(company, 'customerDocs')) return null;
  const d = customerDocsOf(c);
  const signed = c.esign?.status === ESIGN_STATUS.SIGNED;
  const waiting = c.esign?.status === ESIGN_STATUS.WAITING;
  return {
    contract: d.contract && c.esign?.token && (signed || waiting) ? { token: c.esign.token, signed } : null,
    drawings: d.drawings && hasFeature(company, 'drawings') ? customerDrawingList(db, c).map((x) => ({ id: x.id, name: x.name })) : [],
    statement: d.statement && hasFeature(company, 'statement'),
    fileIds: d.fileIds,
  };
}
// 고객이 받을 수 있는 문서 수
const customerDocCount = (db, c) => {
  const it = customerDocItems(db, c);
  return it ? (it.contract ? 1 : 0) + it.drawings.length + (it.statement ? 1 : 0) + it.fileIds.length : 0;
};

// 고객에게 도면을 보여 주는 업체인지
const customerSeesDrawings = (db, c) => {
  const company = db.companies.find((x) => x.id === c.companyId);
  return hasFeature(company, 'drawings') && hasFeature(company, 'customerDrawings');
};

// 고객 로그인 상태 확인 (없으면 오류)
async function customerSession(db) {
  const raw = (await getSession()) || {};
  const cust = raw.customer;
  if (!cust?.companyId || !cust.phone) throw new ApiError('로그인이 필요합니다.', 'UNAUTHORIZED');
  if (!db.contracts.some((c) => ownedBy(c, cust))) throw new ApiError('로그인이 필요합니다.', 'UNAUTHORIZED');
  requireFeature(db, cust.companyId, 'customer');
  return cust;
}

// 고객 로그인 상태 저장 (직원 로그인은 그대로 둠)
async function startCustomerSession(company, name, phone) {
  const raw = (await getSession()) || {};
  const { exp, ...keep } = raw; // eslint-disable-line no-unused-vars
  await setSession({ ...keep, customer: { companyId: company.id, name: nameKey(name), phone: digitsOnly(phone) } });
}

export const customerApp = {
  // 이름 + 휴대폰번호
  async login(companyCode, name, phone) {
    const db = await loadDb();
    const company = db.companies.find((x) => x.code && x.code === String(companyCode || '').toLowerCase());
    if (!company || !company.active) throw new ApiError('존재하지 않는 업체 주소입니다.');
    requireFeature(db, company.id, 'customer');
    // 기능 customerLinkOnly: 이름·전화번호만 알면 누구나 들어오는 길을 막고, 계약마다 따로 보낸 링크(난수)로만
    if (hasFeature(company, 'customerLinkOnly')) throw new ApiError('알림톡·문자로 받은 링크로만 들어올 수 있습니다. 링크가 없거나 기간이 지났으면 업체에 요청해 주세요.', 'LINK_ONLY');
    if (!nameKey(name) || digitsOnly(phone).length < 10) throw new ApiError('이름과 휴대폰번호를 입력해 주세요.');
    const cust = { companyId: company.id, name: nameKey(name), phone: digitsOnly(phone) };
    if (!db.contracts.some((c) => ownedBy(c, cust))) throw new ApiError('이름과 휴대폰번호가 일치하는 계약이 없습니다.');
    await startCustomerSession(company, name, phone);
    return customerApp.me();
  },

  // 알림톡 링크 (/{업체}/c/{고유값}) — 계약의 고객으로 바로 로그인
  //   companyCode: 연 주소의 업체 (틀린 링크일 때 그 업체에 맞는 안내를 하려고)
  async linkLogin(token, companyCode = '') {
    const db = await loadDb();
    // 고객확인페이지 값, 또는 서명 링크 값(지금·예전)으로도 들어올 수 있게 (알림톡 #{ecode} 가 어느 값이든 열림)
    const t = String(token || '');
    const byCustomer = t ? db.contracts.find((x) => !x.deletedAt && x.customerToken === t) : null;
    const c = byCustomer || (t ? db.contracts.find((x) => !x.deletedAt && (x.esign?.token === t || (x.esign?.pastTokens || []).includes(t))) : null);
    const company0 = db.companies.find((x) => (c ? x.id === c.companyId : !!companyCode && x.code === String(companyCode)));
    if (!c) throw new ApiError(hasFeature(company0, 'customerLinkOnly') ? '유효하지 않은 링크입니다. 업체에 새 링크를 요청해 주세요.' : '유효하지 않은 링크입니다. 이름과 휴대폰번호로 로그인해 주세요.', 'NOT_FOUND');
    // 기능 customerLinkExpiry: 30일 지난 링크는 열리지 않음
    if (byCustomer ? customerTokenExpired(db, c) : esignLinkExpired(db, c)) throw new ApiError(LINK_EXPIRED_MSG, 'LINK_EXPIRED');
    const company = company0;
    if (!company || !company.active) throw new ApiError('사용이 정지된 업체입니다.');
    requireFeature(db, company.id, 'customer');
    await startCustomerSession(company, c.customerName, c.customerPhone);
    return customerApp.me();
  },

  // 로그인한 고객 정보 + 내 계약들
  async me() {
    const db = await loadDb();
    const cust = await customerSession(db);
    const company = db.companies.find((x) => x.id === cust.companyId);
    const list = db.contracts
      .filter((c) => ownedBy(c, cust))
      .sort((x, y) => (y.contractDate || '').localeCompare(x.contractDate || '') || y.id - x.id)
      .map((c) => customerContractView(db, c));
    // 상담 버튼(기능 customerHelp): 고객센터 전화 · 카카오톡 상담 주소 · 상담 시간
    const help = hasFeature(company, 'customerHelp') ? { csPhone: company?.csPhone || '', kakaoUrl: company?.kakaoUrl || '', csHours: company?.csHours || '' } : null;
    return { company: { name: company?.name || '', code: company?.code || '', help, scheduleText: hasFeature(company, 'customerScheduleText'), logVisits: hasFeature(company, 'customerAccessLog'), drawingSymbols: hasFeature(company, 'drawingSymbols') }, customer: { name: db.contracts.find((c) => ownedBy(c, cust))?.customerName || '' }, contracts: list };
  },

  // 고객 링크 접근 기록 (기능 customerAccessLog): 고객 화면이 들어온 뒤 한 번 부름 → 내 계약마다 customerVisits [{ at, via }] (최근 30개)
  //   via: 'link'(링크로) · 'login'(이름·번호) · 'open'(이미 로그인된 채로 다시 열기) — 같은 방법으로 30분 안에 다시 오면 남기지 않음
  //   로그인 호출은 읽기 전용(저장 잠금 없음)으로 두고, 기록만 따로 저장 — 기능이 꺼진 업체는 아무것도 안 함
  //   token: 링크로 들어왔으면 그 링크 값 — 로그인 쿠키와 상관없이 그 계약에 남김 (화면이 다른 요청과 겹쳐도 빠지지 않게)
  async recordVisit(via = 'open', token = '') {
    const db = await loadDb();
    const t = String(token || '');
    const byToken = t ? db.contracts.find((x) => !x.deletedAt && (x.customerToken === t || x.esign?.token === t || (x.esign?.pastTokens || []).includes(t))) : null;
    if (t && !byToken) throw new ApiError('유효하지 않은 링크입니다.', 'NOT_FOUND');
    const cust = byToken ? null : await customerSession(db);
    const company = db.companies.find((x) => x.id === (byToken ? byToken.companyId : cust.companyId));
    if (!hasFeature(company, 'customerAccessLog')) return { recorded: 0 };
    const how = byToken ? 'link' : ['link', 'login', 'open'].includes(via) ? via : 'open';
    const now = nowIso();
    let n = 0;
    (byToken ? [byToken] : db.contracts.filter((c) => ownedBy(c, cust)))
      .forEach((c) => {
        const last = (c.customerVisits || []).filter((v) => v.via === how).slice(-1)[0];
        if (last && Date.parse(now) - Date.parse(last.at) < 30 * 60000) return;
        c.customerVisits = [...(c.customerVisits || []), { at: now, via: how }].slice(-30);
        n += 1;
      });
    if (n) saveDb(db);
    return { recorded: n };
  },

  // 시공 확인 서명 (기능 workConfirm): 시공이 끝난 내 계약에 고객이 직접 서명 → 바뀐 계약
  async confirmWork(id, input) {
    const db = await loadDb();
    const cust = await customerSession(db);
    const c = db.contracts.find((x) => x.id === Number(id) && ownedBy(x, cust));
    if (!c) throw new ApiError('계약을 찾을 수 없습니다.', 'NOT_FOUND');
    saveWorkConfirm(db, c, input, { via: 'customer', by: '' });
    saveDb(db);
    return customerContractView(db, c);
  },

  // 시공 도면 (읽기 전용) + 상품 줄별 제품 설명(이름·수량·내용·사양·사진) — 아이콘을 누르면 그 제품 카드
  async drawings(id) {
    const db = await loadDb();
    const cust = await customerSession(db);
    const c = db.contracts.find((x) => x.id === Number(id) && ownedBy(x, cust));
    if (!c) throw new ApiError('계약을 찾을 수 없습니다.', 'NOT_FOUND');
    requireFeature(db, cust.companyId, 'drawings');
    requireFeature(db, cust.companyId, 'customerDrawings');
    const lines = productLines(db, c);
    const shown = new Set(customerDrawingList(db, c).map((d) => d.id));
    const drawings = listDrawings(db, c).filter((d) => shown.has(d.id)).map(({ id: did, name, image, w, h, icons, shapes }) => ({ id: did, name, image, w, h, shapes: shapes || [], icons: (icons || []).map(({ id: iid, type, x, y, line, rot, scale }) => ({ id: iid, type, x, y, line, ...(rot ? { rot } : {}), ...(scale ? { scale } : {}) })) })); // 각도·크기도 (기능 drawingRotate·drawingDirect — 고객 도면이 사무실 도면과 똑같이 보이게)
    // 도면 아이콘 정보 (기능 drawingInfo): 이 도면들에 있는 종류의 설명·사진 유무만 (사진은 drawingInfoPhoto 로 따로)
    const infoAll = drawingInfoOf(db.companies.find((x) => x.id === c.companyId));
    const used = new Set(drawings.flatMap((d) => d.icons.map((ic) => ic.type)));
    const info = Object.fromEntries(Object.entries(infoAll).filter(([t, v]) => used.has(t) && (v.desc || v.photo || v.label)).map(([t, v]) => [t, { label: v.label || '', desc: v.desc || '', photo: !!v.photo }]));
    return { drawings, lines, info, iconImages: iconImagesOf(db, db.companies.find((x) => x.id === c.companyId), iconKeysIn(db, c, drawings)) };
  },

  // 도면 아이콘 예시 사진 (기능 drawingInfo) — 내 계약의 고객 공개 도면에 그 종류의 아이콘이 있을 때만
  async drawingInfoPhoto(id, type) {
    const db = await loadDb();
    const cust = await customerSession(db);
    const c = db.contracts.find((x) => x.id === Number(id) && ownedBy(x, cust));
    if (!c) throw new ApiError('계약을 찾을 수 없습니다.', 'NOT_FOUND');
    requireFeature(db, cust.companyId, 'drawings');
    requireFeature(db, cust.companyId, 'customerDrawings');
    requireFeature(db, cust.companyId, 'drawingInfo');
    const shown = customerDrawingList(db, c);
    if (!shown.some((d) => (d.icons || []).some((ic) => ic.type === type))) throw new ApiError('도면에 없는 아이콘입니다.', 'NOT_FOUND');
    return infoPhotoOf(db, c.companyId, type);
  },

  // 내려받을 수 있는 문서 (기능 customerDocs): 계약서 링크 · 확정 도면 · 거래명세서(인쇄용 자료) · 파일(내려받기 주소)
  async documents(id) {
    const db = await loadDb();
    const cust = await customerSession(db);
    const c = db.contracts.find((x) => x.id === Number(id) && ownedBy(x, cust));
    if (!c) throw new ApiError('계약을 찾을 수 없습니다.', 'NOT_FOUND');
    requireFeature(db, cust.companyId, 'customerDocs');
    const it = customerDocItems(db, c);
    const company = db.companies.find((x) => x.id === c.companyId);
    const statement = it.statement
      ? {
          contract: {
            ...Object.fromEntries(['id', 'category', 'customerName', 'customerPhone', 'aptName', 'dong', 'ho', 'aptType', 'contractDate', 'items', 'discountReason', 'totalAmount', 'discount', 'voucher', 'status'].map((k) => [k, c[k]])),
            no: numberOf(db, c),
            lineItems: (c.lineItems || []).map((l) => ({ name: l.name, detail: l.detail || '', qty: l.qty, unitPrice: l.unitPrice })),
            payments: (c.payments || []).map((p) => ({ kind: p.kind, amount: p.amount, method: p.method, refund: p.refund })),
          },
          company: { ...Object.fromEntries(['name', 'ceo', 'bizNo', 'address', 'bizType', 'bizItem', 'csPhone', 'mobile'].map((k) => [k, company?.[k] || ''])), bankLine: bankText(company) }, // 입금 계좌 (기능 bankAccount)
        }
      : null;
    // 도면: 그림 + 도형 + 아이콘(메모 없이) — 화면에서 그림 파일로 만들어 내려받음
    const ids = new Set(it.drawings.map((x) => x.id));
    const drawings = listDrawings(db, c)
      .filter((x) => ids.has(x.id))
      .map(({ id: did, name, image, w, h, icons, shapes }) => ({ id: did, name, image, w, h, shapes: shapes || [], icons: (icons || []).map(({ note, circuit, ...ic }) => ic) })); // eslint-disable-line no-unused-vars
    const looks = lineLooks(db, c); // 상품에 정한 색·이미지
    const lines = (c.lineItems || []).map((l, i) => ({ name: l.name, qty: l.qty, ...looks[i] }));
    const iconImages = iconImagesOf(db, company, iconKeysIn(db, c, drawings)); // 내려받는 그림에도 올린 아이콘으로
    return { contract: it.contract, drawings, iconImages, lines, statement, files: it.fileIds.length ? await contractFileList(c, it.fileIds) : [] };
  },

  // 현금영수증 · 세금계산서 요청 (기능 taxRequest) — photo: 사업자등록증 사진(data URL, 세금계산서는 처음 요청 때 꼭)
  //   발급 완료된 뒤에는 바꿀 수 없음 (업체에 문의)
  async requestTax(id, input = {}) {
    const db = await loadDb();
    const cust = await customerSession(db);
    const c = db.contracts.find((x) => x.id === Number(id) && ownedBy(x, cust) && !x.deletedAt);
    if (!c) throw new ApiError('계약을 찾을 수 없습니다.', 'NOT_FOUND');
    requireFeature(db, cust.companyId, 'taxRequest');
    if (taxStateOf(c) === '완료') throw new ApiError('이미 발급이 끝난 요청입니다. 바꿀 내용이 있으면 업체에 문의해 주세요.');
    const v = cleanTaxInput(input);
    requireFeature(db, cust.companyId, v.kind === '세금계산서' ? 'taxReqInvoice' : 'taxReqCash'); // 세부 기능: 받을 종류
    const certOn = hasFeature(db.companies.find((x) => x.id === cust.companyId), 'taxReqCert'); // 사업자등록증 사진 받기
    const photo = certOn && input.photo ? String(input.photo) : '';
    if (photo) checkReceiptImage(photo);
    db.paymentReceipts = db.paymentReceipts || [];
    const had = db.paymentReceipts.filter((r) => r.contractId === c.id && r.kind === BIZ_CERT_KIND).length;
    if (certOn && v.kind === '세금계산서' && !photo && !had) throw new ApiError('사업자등록증 사진을 올려 주세요.');
    if (photo) {
      db.paymentReceipts = db.paymentReceipts.filter((r) => !(r.contractId === c.id && r.kind === BIZ_CERT_KIND)); // 한 장만 (새로 올리면 바꿈)
      db.paymentReceipts.push({ id: nextId(db, 'paymentReceipts'), companyId: c.companyId, contractId: c.id, paymentId: null, kind: BIZ_CERT_KIND, image: photo, createdAt: nowIso() });
    }
    const prev = c.taxRequest;
    if (prev && prev.kind !== v.kind && c[taxField(prev.kind)] === '발행요청') c[taxField(prev.kind)] = ''; // 종류를 바꿨으면 예전 요청 칸은 비움
    const field = taxField(v.kind);
    const before = c[field] || '';
    c[field] = '발행요청';
    c.taxRequest = { ...v, photoCount: photo || had ? 1 : 0, requestedAt: nowIso(), doneAt: '', doneByName: '' };
    addHistory(c, { id: null, name: `고객 ${c.customerName || ''}`.trim(), role: 'customer' }, `고객 ${v.kind} 요청`, [{ label: v.kind, from: before, to: '발행요청' }]);
    saveDb(db);
    return customerContractView(db, c);
  },

  // 고객 로그아웃 (직원 로그인은 그대로)
  async logout() {
    const raw = (await getSession()) || {};
    const { exp, customer, ...keep } = raw; // eslint-disable-line no-unused-vars
    await setSession(keep);
  },
};

// 이 도면들에 쓰인 아이콘 이미지 이름: 아이콘 종류 + 이어진 상품의 'p상품번호' (기능 drawingIconImage·productIconImage)
function iconKeysIn(db, c, drawings) {
  const looks = lineLooks(db, c);
  const icons = drawings.flatMap((d) => d.icons || []);
  return new Set([...icons.map((ic) => ic.type), ...icons.map((ic) => looks[ic.line]?.iconKey).filter(Boolean)]);
}

// 계약서에 넣는 도면 묶음: 계약 하나의 도면들 + 상품 줄(이름·수량)
function drawingGroup(db, c, { forCustomer = false } = {}) {
  const looks = lineLooks(db, c);
  return {
    contractId: c.id,
    category: c.category,
    lines: (c.lineItems || []).map((l, i) => ({ name: l.name, qty: l.qty, ...looks[i] })),
    drawings: listDrawings(db, c).filter((d) => !forCustomer || customerDrawingList(db, c).some((x) => x.id === d.id)).map(({ id, name, image, w, h, icons, shapes }) => ({
      id,
      name,
      image,
      w,
      h,
      shapes: shapes || [],
      icons: (icons || []).map(({ note, circuit, ...ic }) => (forCustomer ? ic : { ...ic, note, ...(circuit ? { circuit } : {}) })),
    })),
  };
}

// 통계 시공기사별에서 여러 기사가 나눠 맡은 계약의 금액을 모으는 줄 이름
export const SHARED_ROW = '여러 기사 공동 시공';

export const reports = {
  // 기사 정산 비용 (기능 statsSettle): 정산 완료한 금액을 정산한 날(한국 날짜) 기준으로 → [{ date, category, amount }]
  //   통계 '차액'에서 매입처럼 뺌 — 금액이라 '회사 매출 합계 보기' 권한이 있어야
  async settleCosts({ from, to } = {}) {
    const { db, user } = await authorize('stats.view');
    requireFeature(db, user, 'engineerSettle');
    requireFeature(db, user, 'statsSettle');
    if (!can(user, 'sales.total')) return [];
    const kst = (iso) => new Date(Date.parse(iso) + 9 * 3600000).toISOString().slice(0, 10);
    const out = [];
    visibleContracts(db, user)
      .filter((c) => !c.deletedAt)
      .forEach((c) =>
        Object.values(c.settles || {}).forEach((s) => {
          const date = s?.doneAt ? kst(s.doneAt) : '';
          if (date && (!from || date >= from) && (!to || date <= to)) out.push({ date, category: c.category, amount: Number(s.amount) || 0 });
        }),
      );
    return out;
  },
  // 통계용 계약 목록 (기간 안, 휴지통 제외)
  async contracts({ dateType = 'contractDate', from, to } = {}) {
    const { db, user } = await authorize('stats.view');
    return visibleContracts(db, user)
      .filter((c) => !c.deletedAt)
      .filter((c) => matchesFilter(c, { dateType, startDate: from, endDate: to }))
      .map((c) => contractListView(c, user, db))
      .map((v) => (can(user, 'sales.total') ? v : hideAmounts(v))); // 매출 합계 권한 없으면 통계에 금액 없음
  },

  // 시공기사별: 시공 회차(①②③) 날짜 기준으로 기사(팀)마다 배정·완료 집계 (취소 계약 제외)
  //   완료 = 기사가 '시공완료' 보고했거나 계약이 시공완료 상태
  //   금액(총금액·할인·계약금·입금·잔액)은 '회사 매출 합계 보기' 권한(관리자)만, 같은 기사의 같은 계약은 한 번만 합산
  //   여러 기사가 나눠 맡은 계약(1차 A, 2차 B)의 금액은 기사 개인에서 빼고 '여러 기사 공동 시공' 줄에 한 번만
  //   → 기사별 금액 + 공동 줄 = 회사 전체 (중복 없음)
  async engineers({ from, to } = {}) {
    const { db, user } = await authorize('stats.view');
    const withAmount = can(user, 'sales.total');
    const zero = () => ({ total: 0, discount: 0, deposit: 0, paid: 0, balance: 0 });
    const add = (t, m) => Object.keys(m).forEach((k) => (t[k] += m[k]));
    const map = {};
    const shared = { name: SHARED_ROW, shared: true, assigned: 0, done: 0, postponed: 0, unable: 0, byCategory: {}, jobs: [], amounts: zero(), doneAmounts: zero() };
    for (const c of visibleContracts(db, user)) {
      if (c.deletedAt || c.status === '취소') continue;
      const a = withAmount ? calcAmounts(c) : null;
      const money = a && { total: a.total, discount: a.discount + a.voucher, deposit: a.byKind['계약금'] || 0, paid: a.paid - a.refund, balance: a.balance };
      const names = [...new Set(c.schedules.map((s) => assigneeOf(db, s).assigneeName).filter(Boolean))];
      const sharedWith = money && names.length > 1 ? names : null; // 회차별 담당이 다른 계약
      const inRangeSteps = c.schedules.filter((s) => s.date && inRange(s.date, from, to) && assigneeOf(db, s).assigneeName);
      if (sharedWith && inRangeSteps.length) {
        const allDone = c.status === '시공완료' || c.schedules.every((s) => !assigneeOf(db, s).assigneeName || s.mobileStatus === '시공완료');
        shared.assigned += 1;
        add(shared.amounts, money);
        if (allDone) {
          shared.done += 1;
          shared.byCategory[c.category] = (shared.byCategory[c.category] || 0) + 1;
          add(shared.doneAmounts, money);
        }
        const step = c.schedules.indexOf(inRangeSteps[0]);
        shared.jobs.push({
          contractId: c.id, no: numberOf(db, c), date: inRangeSteps[0].date, step: step + 1, category: c.category, workType: c.workType,
          customerName: c.customerName, site: formatAddress(c), done: allDone, mobileStatus: '', money, engineers: names,
        });
      }
      c.schedules.forEach((s, i) => {
        if (!s.date || !inRange(s.date, from, to)) return;
        const who = assigneeOf(db, s).assigneeName;
        if (!who) return;
        const done = s.mobileStatus === '시공완료' || c.status === '시공완료';
        const r = (map[who] = map[who] || { name: who, assigned: 0, done: 0, postponed: 0, unable: 0, byCategory: {}, jobs: [], seen: new Set(), ...(withAmount ? { amounts: zero(), doneAmounts: zero() } : {}) });
        r.assigned += 1;
        if (done) {
          r.done += 1;
          r.byCategory[c.category] = (r.byCategory[c.category] || 0) + 1;
        } else if (s.mobileStatus === '시공연기요청') r.postponed += 1;
        else if (s.mobileStatus === '시공불가') r.unable += 1;
        const first = !r.seen.has(c.id); // 같은 계약의 다른 회차면 금액은 이미 셈
        r.seen.add(c.id);
        if (money && first && !sharedWith) {
          add(r.amounts, money);
          if (done) add(r.doneAmounts, money);
        }
        r.jobs.push({
          contractId: c.id, no: numberOf(db, c), date: s.date, step: i + 1, category: c.category, workType: c.workType,
          customerName: c.customerName, site: formatAddress(c), done, mobileStatus: s.mobileStatus || '',
          ...(money ? { money: first && !sharedWith ? money : null, sharedWith } : {}),
        });
      });
    }
    const rows = Object.values(map)
      .map(({ seen, ...r }) => ({ ...r, jobs: r.jobs.sort((x, y) => x.date.localeCompare(y.date)) }))
      .sort((x, y) => y.done - x.done || x.name.localeCompare(y.name));
    if (shared.assigned) rows.push({ ...shared, jobs: shared.jobs.sort((x, y) => x.date.localeCompare(y.date)) }); // 맨 아래
    return rows;
  },
};

// ============================================================
// 기존 프로그램 데이터 가져오기 (관리자 전용)   설정 > 데이터 가져오기
//   - 기사 목록: 이름/아이디/연락처 (비밀번호는 가져오지 않음 → 기사관리에서 설정)
//   - 계약: 예전 번호(legacyNo)로 이미 가져온 건은 건너뜀 → 같은 파일을 다시 올려도 중복 없음
//   화면에서 100건씩 나눠 보냅니다.
// ============================================================

const IMPORT_BATCH_MAX = 200;

// 가져오기는 업체 관리자만
function authorizeImport(ctx) {
  if (ctx.user.role !== 'ADMIN') throw new ApiError('데이터 가져오기는 업체 관리자만 할 수 있습니다.', 'FORBIDDEN');
  return ctx;
}

// 예전 프로그램 파일로 이미 가져온 계약의 시공일·기사·시공상태 맞추기 (바뀐 것이 있으면 true)
//   회차마다 파일에 날짜나 기사가 있을 때만 바꿈 (파일이 비어 있으면 우리 쪽 입력 유지)
//   기사 보고(모바일웹·시공 기록)는 그대로, 시공상태는 파일이 '미정'이 아닐 때만
//   예전 번호로 잘못 맞춰졌던 계약(바로잡기 전)은 '정확히' 파일대로: 파일이 비어 있는 회차는 비우고, 시공상태도 '미정'까지 파일대로
const OLD_SYNC_MARK = '기존 프로그램 파일로 일정 맞춤'; // 예전 번호로 찾던 때의 기록 (잘못 맞춰졌을 수 있음)
const SYNC_MARK = '기존 프로그램 파일 일정 반영';
const FIX_MARK = '기존 프로그램 파일로 일정 바로잡음';
// 예전 번호로 맞춰졌고 아직 바로잡지 않은 계약인지
function needsRepair(c) {
  const h = (c.history || []).map((x) => x.action || '');
  const last = h.findLastIndex((a) => a.startsWith(OLD_SYNC_MARK));
  return last >= 0 && !h.slice(last + 1).some((a) => a.startsWith(FIX_MARK));
}
// 예전 프로그램 파일 한 줄로 이 계약의 일정·기사·상태 맞추기
function syncFromLegacy(db, user, c, r, engineerFor) {
  const exact = needsRepair(c);
  const changes = [];
  const steps = [...(c.schedules || [])];
  const fileSteps = r.schedules || [];
  const count = exact ? Math.max(2, fileSteps.length) : fileSteps.length;
  for (let i = 0; i < Math.min(count, MAX_SCHEDULE_STEPS); i++) {
    const f = fileSteps[i] || { date: '', time: '', engineerName: '' };
    if (!exact && !f.date && !f.engineerName) continue;
    if (exact && !steps[i] && !f.date && !f.engineerName) continue;
    const cur = steps[i] || { assignType: ASSIGN_TYPES.ENGINEER, engineerId: null, teamId: null, memo: '' };
    const next = { ...cur };
    // 파일에 시간이 없으면 우리 쪽 시간(직접 고른 '무관' 등)은 그대로 — 바로잡기일 때만 파일대로
    if (exact) Object.assign(next, { date: f.date || '', time: f.time || '', ampm: f.time ? '' : f.ampm || '' });
    else if (f.date) Object.assign(next, { date: f.date, ...(f.time || f.ampm ? { time: f.time || '', ampm: f.time ? '' : f.ampm } : {}) });
    if (f.engineerName) Object.assign(next, { assignType: ASSIGN_TYPES.ENGINEER, engineerId: engineerFor(f.engineerName), teamId: null });
    else if (exact) Object.assign(next, { assignType: ASSIGN_TYPES.ENGINEER, engineerId: null, teamId: null });
    const label = `${i + 1}차`;
    if ((cur.date || '') !== (next.date || '') || (cur.time || '') !== (next.time || '') || (cur.ampm || '') !== (next.ampm || '')) {
      changes.push({ label: `시공일 ${label}`, from: [cur.date, cur.time].filter(Boolean).join(' ') || '-', to: [next.date, timeLabel(next)].filter(Boolean).join(' ') });
    }
    if ((cur.engineerId || null) !== (next.engineerId || null) || cur.assignType !== next.assignType) {
      const nameOf = (id) => db.engineers.find((e) => e.id === id)?.name || '-';
      changes.push({ label: `시공담당 ${label}`, from: nameOf(cur.engineerId), to: nameOf(next.engineerId) });
    }
    steps[i] = next;
  }
  if (r.status && WORK_STATUS.includes(r.status) && r.status !== c.status && (exact || r.status !== '미정')) {
    changes.push({ label: '시공상태', from: c.status, to: r.status });
    c.status = r.status;
    if (r.status === '시공완료') c.completedDate = r.completedDate || c.completedDate || '';
    if (r.status === '취소') Object.assign(c, { canceledDate: r.canceledDate || c.canceledDate || '', cancelReason: c.cancelReason || r.cancelReason || '' });
    if (exact && r.status !== '시공완료') c.completedDate = '';
    if (exact && r.status !== '취소') Object.assign(c, { canceledDate: '', cancelReason: c.cancelReason === '기존 프로그램에서 취소' ? '' : c.cancelReason || '' });
  }
  if (!changes.length && !exact) return false;
  c.schedules = steps;
  addHistory(c, user, `${exact ? FIX_MARK : SYNC_MARK} (예전 번호 ${c.legacyNo})`, changes);
  return true;
}


// 가져오기로만 생기고 아무 작업도 안 한 계약인지 (중복 정리 대상)
const IMPORT_ONLY = /^(기존 프로그램에서 가져옴|기존 프로그램 파일)/;
function importOnly(db, c) {
  return (
    (c.history || []).every((h) => IMPORT_ONLY.test(h.action || '')) &&
    (c.esign?.status || ESIGN_STATUS.NONE) === ESIGN_STATUS.NONE &&
    !c.paperPhotoCount &&
    !(c.notes || []).length &&
    (c.payments || []).every((p) => p.memo === '기존 프로그램 입금액') &&
    !(c.schedules || []).some((s) => s.mobileStatus || s.workRecord)
  );
}

// 가져오기 중 새 기사 만들기 (구분은 이름에서 짐작)
function newEngineer(db, user, { name, loginId = '', phone = '', categories }) {
  const cats = categories && categories.length ? categories : categoriesFromName(name);
  const e = {
    id: nextId(db, 'engineers'),
    companyId: user.companyId,
    name: String(name).trim(),
    categories: cats,
    category: cats.join('·') || '기타',
    phone: phone ? formatPhone(phone) : '',
    loginId,
    passwordHash: null,
    teamId: null,
    email: '',
    zipcode: '',
    address: '',
    addressDetail: '',
    memo: '기존 프로그램에서 가져옴',
    active: true,
    createdAt: nowIso(),
  };
  db.engineers.push(e);
  return e;
}

export const imports = {
  // 기사 목록 가져오기 (같은 이름은 건너뜀)
  async engineers(list = []) {
    const { db, user } = authorizeImport(await authorize('settings.manage'));
    const result = { created: 0, skipped: 0, errors: [] };
    list.slice(0, IMPORT_BATCH_MAX).forEach((row) => {
      const name = String(row.name || '').trim();
      if (!name) return;
      const mine = db.engineers.filter((e) => e.companyId === user.companyId);
      if (mine.some((e) => e.name === name)) {
        result.skipped += 1;
        return;
      }
      let loginId = String(row.loginId || '').trim();
      if (loginId && (!/^[a-zA-Z0-9_.-]{3,20}$/.test(loginId) || isLoginIdTaken(db, loginId, { kind: 'engineer' }))) {
        result.errors.push({ name, message: `아이디 [${loginId}] 는 형식이 맞지 않거나 이미 사용 중이라 비워 두었습니다.` });
        loginId = '';
      }
      newEngineer(db, user, { name, loginId, phone: digitsOnly(row.phone).length >= 10 ? row.phone : '', categories: row.categories });
      result.created += 1;
    });
    saveDb(db);
    return result;
  },

  // 직원 계정 일괄 등록 (예전 프로그램 사용자 목록: 이름, 아이디, 비밀번호, 부서, 직급[, 연락처])
  //   부서가 '시공팀'이면 기사모바일 계정 — 같은 아이디 또는 같은 이름('줄)' 같은 머리글 빼고)의 기사에 아이디·비밀번호를 넣고, 없으면 기사로 새로 등록
  //   연락처는 새 기사이거나 기사 연락처가 비어 있을 때만 넣음
  //   그 외는 실장 계정 (기본 권한, 권한은 관리자가 사용자관리에서 조정). 이미 있는 아이디는 건너뜀
  //   resetPassword: 이미 있는 실장 계정(같은 업체)은 건너뛰지 않고 비밀번호만 바꿈 (관리자 계정은 바꾸지 않음)
  async users(rows = [], { resetPassword = false } = {}) {
    const { db, user } = authorizeImport(await authorize());
    const result = { created: 0, engineers: 0, updated: 0, skipped: 0, errors: [] };
    const bare = (n) => String(n || '').replace(/^[^)]*\)/, '').trim(); // '줄)김주하' → '김주하'
    for (const row of rows.slice(0, IMPORT_BATCH_MAX)) {
      const name = String(row.name || '').trim();
      const loginId = String(row.loginId || '').trim();
      const password = String(row.password || '');
      const department = DEPARTMENTS.includes(String(row.department || '').trim()) ? String(row.department).trim() : '';
      const position = POSITIONS.includes(String(row.position || '').trim()) ? String(row.position).trim() : '';
      const phone = digitsOnly(row.phone).length >= 10 && !/^0100000/.test(digitsOnly(row.phone)) ? String(row.phone).trim() : ''; // 010-0000-0000 같은 빈 번호는 버림
      const fail = (message) => result.errors.push({ name: name || loginId, message });
      if (!name || !loginId) {
        fail('이름 또는 아이디가 비어 있습니다.');
        continue;
      }
      if (!/^[a-zA-Z0-9_.-]{3,20}$/.test(loginId)) {
        fail(`아이디 [${loginId}] 는 영문/숫자 3~20자가 아닙니다.`);
        continue;
      }
      try {
        validatePassword(password);
      } catch (e) {
        fail(`${e.message} (아이디 ${loginId})`);
        continue;
      }
      if (department === '시공팀') {
        const mine = db.engineers.filter((e) => e.companyId === user.companyId);
        let eng = mine.find((e) => e.loginId === loginId) || mine.find((e) => bare(e.name) === bare(name)); // 같은 이름 기사면 아이디를 목록 것으로
        if (!eng && isLoginIdTaken(db, loginId, { kind: 'engineer' })) {
          result.skipped += 1;
          continue;
        }
        if (!eng) eng = newEngineer(db, user, { name, loginId, phone });
        else if (eng.loginId !== loginId) {
          if (isLoginIdTaken(db, loginId, { kind: 'engineer', exceptEngineerId: eng.id })) {
            result.skipped += 1;
            continue;
          }
          eng.loginId = loginId;
        }
        if (phone && !eng.phone) eng.phone = formatPhone(phone);
        eng.passwordHash = await hashPassword(password);
        result.engineers += 1;
        continue;
      }
      if (isLoginIdTaken(db, loginId, { kind: 'user' })) {
        const existing = db.users.find((u) => u.loginId === loginId);
        if (resetPassword && existing.companyId === user.companyId && existing.role === ROLES.MANAGER) {
          existing.passwordHash = await hashPassword(password);
          result.updated += 1;
        } else result.skipped += 1;
        continue;
      }
      db.users.push({
        id: nextId(db, 'users'),
        loginId,
        passwordHash: await hashPassword(password),
        name,
        phone: '',
        role: ROLES.MANAGER,
        companyId: user.companyId,
        permissions: [...DEFAULT_MANAGER_PERMISSIONS],
        dataScope: DATA_SCOPES.ALL,
        teamId: null,
        department,
        position,
        active: true,
        createdBy: user.id,
        createdAt: nowIso(),
        lastLoginAt: null,
      });
      result.created += 1;
    }
    saveDb(db);
    return result;
  },

  // 상품 일괄 등록 (예전 프로그램 상품 목록: 상품명, 구분, 품목, 상세품목, 노출여부)
  //   같은 상품명·상세품목이 이미 있으면 건너뜀 (다시 올려도 중복 없음). 가격은 없어서 0 — [상품관리]에서 입력
  //   품목이 비어 있으면 상품명·상세품목으로 짐작 (코팅·오염방지 → 나노코팅, 청소, 탄성, 그 외 줄눈 / 조명 업체는 목공·전선, 그 외 조명)
  async products(rows = []) {
    const { db, user } = authorizeImport(await authorize('settings.manage'));
    const result = { created: 0, skipped: 0, errors: [] };
    const key = (name, detail) => `${String(name).trim()}\u0000${String(detail || '').trim()}`;
    const have = new Set(db.products.filter((p) => p.companyId === user.companyId).map((p) => key(p.name, p.detail)));
    const cats = companyCategories(db.companies.find((c) => c.id === user.companyId));
    const lighting = cats.includes('조명');
    const guess = (text) => {
      // 조명 업체: 목공·전선 글자가 있으면 그 구분, 그 외 조명 (줄눈 등 없는 구분으로 들어가지 않게)
      if (lighting) return /목공|목작업|박스/.test(text) && cats.includes('목공') ? '목공' : /배선|전선|이설/.test(text) && cats.includes('전선') ? '전선' : '조명';
      return /코팅|오염방지/.test(text) ? '나노코팅' : /청소/.test(text) ? '청소' : /탄성/.test(text) ? '탄성' : '줄눈';
    };
    for (const row of rows.slice(0, IMPORT_BATCH_MAX)) {
      const name = String(row.name || '').trim();
      const detail = String(row.detail || '').trim();
      if (!name) continue;
      if (have.has(key(name, detail))) {
        result.skipped += 1;
        continue;
      }
      const kind = PRODUCT_KINDS.includes(String(row.kind || '').trim()) ? String(row.kind).trim() : PRODUCT_KINDS[0];
      const cat = String(row.category || '').trim();
      const visible = !(row.visible === false || /^(n|no|아니오|숨김|비활성)$/i.test(String(row.visible ?? '').trim()));
      db.products.push({
        id: nextId(db, 'products'),
        companyId: user.companyId,
        createdAt: nowIso(),
        name,
        kind,
        category: cats.includes(cat) ? cat : guess(`${name} ${detail}`),
        detail,
        freeDetail: String(row.freeDetail || '').trim(),
        price: Math.max(0, Number(String(row.price ?? '').replace(/[^\d.]/g, '')) || 0),
        visible,
      });
      have.add(key(name, detail));
      result.created += 1;
    }
    saveDb(db);
    return result;
  },

  // 가져오기 뒤 중복 정리: counts = { 계약 열쇠: 파일에 있는 수 } — 우리 쪽이 더 많으면
  //   가져오기로만 생기고 아무 작업도 안 한 나중 계약을 휴지통으로 (되살리기 가능)
  async contractDuplicates(counts = {}) {
    const { db, user } = authorizeImport(await authorize('contract.create'));
    const groups = new Map();
    db.contracts
      .filter((c) => c.companyId === user.companyId && c.legacyNo && !c.deletedAt)
      .forEach((c) => {
        const k = legacyKeys(c)[0];
        if (counts[k]) groups.set(k, [...(groups.get(k) || []), c]);
      });
    let trashed = 0;
    groups.forEach((list, k) => {
      let extra = list.length - Number(counts[k] || 0);
      if (extra <= 0) return;
      for (const c of [...list].sort((a, b) => b.id - a.id)) {
        if (extra <= 0) break;
        if (!importOnly(db, c)) continue;
        c.deletedAt = nowIso();
        addHistory(c, user, '가져오기 중복 정리 (같은 계약이 두 번 들어와 휴지통으로)');
        extra -= 1;
        trashed += 1;
      }
    });
    if (trashed) {
      invalidateNumbers(db);
      saveDb(db);
    }
    return { trashed };
  },

  // [임시 · 한 번만] 예전 프로그램 계약의 작성자(계약담당) 맞추기
  //   가져온 계약은 모두 가져오기 한 관리자 이름으로 들어가 있어서, 관리자가 보내 준 실장님별 목록(ownerFixData.js)대로
  //   관리자가 로그인할 때 한 번 계약담당을 바꿈. 실장님마다 끝나면 company.ownerFix.owners 에 기록해 다시 하지 않음
  //   (실장 계정이 아직 없으면 그분만 건너뛰고 다음 로그인 때 다시 시도) — 다 옮긴 뒤 이 함수와 ownerFixData.js 를 지웁니다.
  async ownerFixAuto() {
    const { db, user } = await authorize();
    if (user.role !== 'ADMIN') return { skipped: true };
    const company = db.companies.find((c) => c.id === user.companyId);
    const state = company.ownerFix || { owners: {} };
    const todo = OWNER_FIX.filter((o) => !state.owners[o.loginId || o.name]);
    if (!todo.length) return { done: true, owners: state.owners };
    const byKey = new Map();
    db.contracts
      .filter((c) => c.companyId === user.companyId)
      .forEach((c) => {
        const k = ownerFixKey(c);
        byKey.set(k, [...(byKey.get(k) || []), c]);
      });
    const staffAll = db.users.filter((u) => u.companyId === user.companyId && (u.role === 'MANAGER' || u.role === 'ADMIN'));
    const result = {};
    let changedAny = false;
    todo.forEach((o) => {
      const named = staffAll.filter((u) => (o.loginId ? u.loginId === o.loginId : u.role === 'MANAGER' && u.name === o.name));
      if (named.length !== 1) {
        result[o.name] = { error: named.length ? '같은 이름의 실장 계정이 여러 개' : '실장 계정 없음' };
        return;
      }
      const staff = named[0];
      const keys = o.keys.match(/.{8}/g) || [];
      let changed = 0;
      let already = 0;
      let missing = 0;
      new Set(keys).forEach((k) => {
        const list = byKey.get(k) || [];
        if (!list.length) missing += keys.filter((x) => x === k).length;
        list.forEach((c) => {
          if (c.ownerId === staff.id) {
            already += 1;
            return;
          }
          const before = db.users.find((u) => u.id === c.ownerId);
          addHistory(c, user, '계약담당 변경 (예전 프로그램 작성자 맞추기)', [{ label: '계약담당', from: before ? `${before.name}(${before.loginId})` : '-', to: `${staff.name}(${staff.loginId})` }]);
          c.ownerId = staff.id;
          changed += 1;
        });
      });
      if (!changed && !already) {
        result[o.name] = { error: '맞는 계약을 못 찾음 (예전 계약을 가져오기 전) — 다음 로그인 때 다시' };
        return;
      }
      state.owners[o.loginId || o.name] = { name: staff.name, loginId: staff.loginId, changed, already, missing, at: nowIso() };
      result[o.name] = state.owners[o.loginId || o.name];
      changedAny = true;
    });
    if (changedAny) {
      state.done = OWNER_FIX.every((o) => state.owners[o.loginId || o.name]);
      company.ownerFix = state;
      saveDb(db);
    }
    return { result, done: !!state.done };
  },

  //   options.sync: 이미 가져온 계약도 시공일·기사·시공상태를 파일대로 맞춤 (그 밖의 항목은 그대로)
  async contracts(rows = [], options = {}) {
    const { db, user } = authorizeImport(await authorize('contract.create'));
    const company = db.companies.find((c) => c.id === user.companyId);
    const result = { created: 0, skipped: 0, updated: 0, errors: [], newEngineers: [], newBrands: [] };
    // 이미 가져온 계약 찾기 — 예전 프로그램 '번호'는 목록 줄 번호라 예전에서 계약을 지우면 당겨짐 (번호로 찾으면 다른 계약이 됨)
    //   그래서 계약일·구분·연락처·고객명·현장(아파트·동·호)으로 찾고, 못 찾으면 계약일·구분·연락처로 한 번 더
    const imported = db.contracts.filter((c) => c.companyId === user.companyId && c.legacyNo);
    const pools = [new Map(), new Map()];
    imported.forEach((c) => legacyKeys(c).forEach((k, i) => pools[i].set(k, [...(pools[i].get(k) || []), c])));
    const used = new Set();
    const findExisting = (r) => {
      const ks = legacyKeys(r);
      for (let i = 0; i < ks.length; i++) {
        // 휴지통에 있는 것보다 살아 있는 계약 먼저, 그다음 먼저 만든 계약
        const c = (pools[i].get(ks[i]) || []).filter((x) => !used.has(x.id)).sort((a, b) => !!a.deletedAt - !!b.deletedAt || a.id - b.id)[0];
        if (c) {
          used.add(c.id);
          return c;
        }
      }
      return null;
    };
    // 기사 찾기: 같은 이름 → 없으면 앞 표시('청)', '줄)' 등)와 띄어쓰기를 빼고 같은 이름 (중복 기사가 생기지 않게)
    const bare = (s) => String(s || '').replace(/^[가-힣,]+\)\s*/, '').replace(/\s+/g, '');
    const engineerFor = (name) => {
      const n = String(name || '').trim();
      if (!n) return null;
      const mine = db.engineers.filter((x) => x.companyId === user.companyId);
      let e = mine.find((x) => x.name === n) || (bare(n) ? mine.filter((x) => bare(x.name) === bare(n)) : []).find((x, _, all) => all.length === 1);
      if (!e) {
        e = newEngineer(db, user, { name: n });
        result.newEngineers.push(n);
      }
      return e.id;
    };

    rows.slice(0, IMPORT_BATCH_MAX).forEach((r) => {
      const key = String(r.legacyNo || '').trim();
      const existing = findExisting(r);
      if (existing) {
        if (key) existing.legacyNo = key; // 지금 파일의 번호로
        if (options.sync && !existing.deletedAt && syncFromLegacy(db, user, existing, r, engineerFor)) result.updated += 1;
        else result.skipped += 1;
        return;
      }
      try {
        const brands = company.brands?.length ? company.brands : [company.name];
        let brand = String(r.brand || '').trim() || brands[0];
        if (!brands.includes(brand)) {
          company.brands = [...brands, brand];
          result.newBrands.push(brand);
        }
        const schedules = (r.schedules || []).map((s) => ({ ...s, assignType: ASSIGN_TYPES.ENGINEER, engineerId: engineerFor(s.engineerName) }));
        const input = { ...r, brand, schedules, ownerId: null };
        // 예전 데이터에 할인+상품권이 총액보다 큰 경우: 총액을 실계약금 기준으로 맞춤
        if ((Number(input.discount) || 0) + (Number(input.voucher) || 0) > (Number(input.totalAmount) || 0)) {
          input.totalAmount = (Number(input.discount) || 0) + (Number(input.voucher) || 0);
        }
        const fields = normalizeContractInput(db, user, input, null);
        const cust = upsertCustomerForContract(db, user, fields.customerName, fields.customerPhone, fields.customerPhone2, fields);
        const contract = {
          totalAmount: 0,
          discount: 0,
          voucher: 0,
          payments: [],
          lineItems: [],
          ...fields,
          legacyNo: key || null,
          id: nextId(db, 'contracts'),
          companyId: user.companyId,
          customerId: cust.id,
          esign: { status: ESIGN_STATUS.NONE, token: null },
          history: [],
          createdAt: nowIso(),
          updatedAt: nowIso(),
          deletedAt: null,
        };
        addHistory(contract, user, `기존 프로그램에서 가져옴 (예전 번호 ${key || '-'})`);
        db.contracts.push(contract);
        used.add(contract.id); // 같은 요청 안에서 같은 줄이 또 오면 이 계약으로 (중복 생성 방지)
        legacyKeys(contract).forEach((k, i) => pools[i].set(k, [...(pools[i].get(k) || []), contract]));
        result.created += 1;
      } catch (e) {
        result.errors.push({ legacyNo: key, customerName: r.customerName || '', message: e.message });
      }
    });
    invalidateNumbers(db);
    saveDb(db);
    return result;
  },
};
