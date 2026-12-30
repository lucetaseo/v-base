// ============================================================
// 도면 아이콘 정보 (기능 drawingInfo) — 설정에서 아이콘 종류마다 설명·예시 사진을 미리 넣어 두면
//   도면을 보는 사람(사무실·기사·고객)이 아이콘을 눌러 그 설명과 사진을 봄
//   업체의 drawingInfo: { [아이콘 종류]: { label, desc, photo: true|false } } — label 은 비우면 기본 이름
//   사진: 사진 표(paymentReceipts)에 kind 'drawingInfoPhoto', infoType, contractId = DRAWING_INFO_SLOT (계약 그림과 섞이지 않게)
//     → 서버는 이 번호의 사진만 읽음 (server/handler.js 의 DRAWING_INFO_PHOTO_CALLS). 아이콘 종류마다 1장
//   보기: 업체 직원·기사 (고객은 customerApp.drawingInfoPhoto — 자기 계약 도면에 있는 종류만) / 고치기: 설정 권한(settings.manage)
// ============================================================
import { ApiError, authorize, nowIso, requireFeature } from './core.js';
import { nextId, saveDb } from './runtime.js';
import { ROLES } from '../auth/permissions.js';
import { ICON_TYPES } from './drawings.js';
import { hasFeature } from '../constants.js';

export const FEATURE = 'drawingInfo';
export const DRAWING_INFO_SLOT = -900000100; // 사진을 담는 계약 번호 자리 (상담 문구 그림 CANNED_SLOT 과도 다름)
export const ICON_IMAGE_SLOT = -900000101; // 올린 아이콘 이미지 자리 (예시 사진과 따로 — 도면을 열 때 작은 이미지만 읽게)
const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

// 업체의 아이콘 정보 (기능 꺼졌으면 빈 것)
export function drawingInfoOf(company) {
  if (!company || !hasFeature(company, 'drawings') || !hasFeature(company, FEATURE)) return {};
  return company.drawingInfo || {};
}
// 사진 한 장 찾기
export const infoPhotoOf = (db, companyId, type) => (db.paymentReceipts || []).find((r) => r.kind === 'drawingInfoPhoto' && r.companyId === companyId && r.infoType === type)?.image || '';

// 업체가 올린 아이콘 이미지 { [종류]: 그림 } (기능 drawingIconImage) — types 를 주면 그 종류만
export function iconImagesOf(db, company, types = null) {
  if (!company || !hasFeature(company, 'drawings') || !hasFeature(company, 'drawingIconImage')) return {};
  return Object.fromEntries((db.paymentReceipts || []).filter((r) => r.kind === 'iconImage' && r.companyId === company.id && (!types || types.has(r.infoType)) && (r.infoType[0] !== 'p' || !/^p\d+$/.test(r.infoType) || hasFeature(company, 'productIconImage'))).map((r) => [r.infoType, r.image]));
}

// 업체 계정(직원·기사) + 기능 확인 → { db, user, company }
async function member(manage = false) {
  const ctx = await authorize(manage ? 'settings.manage' : null);
  if (ctx.user.role === ROLES.SUPER) throw new ApiError('업체 계정으로 들어와 주세요.', 'FORBIDDEN');
  requireFeature(ctx.db, ctx.user, 'drawings');
  requireFeature(ctx.db, ctx.user, FEATURE);
  const company = ctx.db.companies.find((c) => c.id === ctx.user.companyId);
  if (!company) throw new ApiError('업체를 찾을 수 없습니다.', 'NOT_FOUND');
  return { ...ctx, company };
}
// 아이콘 종류 확인
const checkType = (type) => {
  if (!ICON_TYPES.includes(type)) throw new ApiError('아이콘 종류를 확인해 주세요.');
  return type;
};

export const drawingInfo = {
  // 전체 아이콘 정보 (사진은 있는지만)
  async list() {
    const { company } = await member();
    return company.drawingInfo || {};
  },

  // 아이콘 하나의 예시 사진 (없으면 '')
  async photo(type) {
    const { db, company } = await member();
    return infoPhotoOf(db, company.id, checkType(type));
  },

  // 올린 아이콘 이미지 모두 (직원·기사)
  async icons() {
    const { db, company } = await member();
    return iconImagesOf(db, company);
  },

  // 아이콘 이미지 바꾸기 — type: 아이콘 종류, 또는 'p상품번호' = 그 상품만의 이미지 (기능 productIconImage) (image 가 비면 기본 아이콘으로) → 전체 정보. icon: 올린 때 (화면이 다시 불러올지 알려고)
  async setIcon(type, image) {
    const { db, user, company } = await member(true);
    requireFeature(db, user, 'drawingIconImage');
    const pid = /^p(\d{1,12})$/.exec(String(type))?.[1];
    if (pid) {
      requireFeature(db, user, 'productIconImage');
      if (!db.products.some((p) => p.id === Number(pid) && p.companyId === company.id)) throw new ApiError('상품을 찾을 수 없습니다.', 'NOT_FOUND');
    } else checkType(type);
    if (image && (!IMAGE_RE.test(String(image)) || image.length > 300 * 1024)) throw new ApiError('이미지 파일(png·jpg)을 확인해 주세요.');
    db.paymentReceipts = (db.paymentReceipts || []).filter((r) => !(r.kind === 'iconImage' && r.companyId === company.id && r.infoType === type));
    if (image) db.paymentReceipts.push({ id: nextId(db, 'paymentReceipts'), companyId: company.id, contractId: ICON_IMAGE_SLOT, paymentId: null, kind: 'iconImage', infoType: type, image, createdAt: nowIso() });
    const prev = (company.drawingInfo || {})[type] || {};
    const { [type]: _old, ...others } = company.drawingInfo || {}; // eslint-disable-line no-unused-vars
    company.drawingInfo = pid && !image ? others : { ...others, [type]: { ...prev, icon: image ? nowIso() : '', updatedAt: nowIso() } };
    saveDb(db);
    return company.drawingInfo;
  },

  // 이름·설명 저장 → 전체
  async save(type, { label = '', desc = '' } = {}) {
    const { db, company } = await member(true);
    checkType(type);
    const prev = (company.drawingInfo || {})[type] || {};
    const next = { ...prev, label: String(label || '').trim().slice(0, 30), desc: String(desc || '').trim().slice(0, 1000), updatedAt: nowIso() };
    company.drawingInfo = { ...(company.drawingInfo || {}), [type]: next };
    saveDb(db);
    return company.drawingInfo;
  },

  // 예시 사진 바꾸기 (image 가 비면 지움) → 전체
  async setPhoto(type, image) {
    const { db, company } = await member(true);
    checkType(type);
    db.paymentReceipts = (db.paymentReceipts || []).filter((r) => !(r.kind === 'drawingInfoPhoto' && r.companyId === company.id && r.infoType === type));
    if (image) {
      if (!IMAGE_RE.test(String(image)) || image.length > 3 * 1024 * 1024) throw new ApiError('사진 파일(jpg·png)을 확인해 주세요. (3MB 이하)');
      db.paymentReceipts.push({ id: nextId(db, 'paymentReceipts'), companyId: company.id, contractId: DRAWING_INFO_SLOT, paymentId: null, kind: 'drawingInfoPhoto', infoType: type, image, createdAt: nowIso() });
    }
    const prev = (company.drawingInfo || {})[type] || {};
    company.drawingInfo = { ...(company.drawingInfo || {}), [type]: { ...prev, photo: !!image, updatedAt: nowIso() } };
    saveDb(db);
    return company.drawingInfo;
  },
};
