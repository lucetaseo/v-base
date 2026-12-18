// ============================================================
// 상담 문구 모음 (기능 cannedMessages) — 상담원이 고객에게 자주 보내는 문구·그림을 한 번에 복사
//   업체의 cannedMessages: [{ id, group, title, text, imageCount }] 최대 300개 — 묶음(group)별로 보기
//   그림: 사진 표(paymentReceipts)에 kind 'cannedImage', cannedId, contractId = CANNED_SLOT (계약 그림과 섞이지 않게 특별한 번호)
//     → 서버는 이 번호의 그림만 읽음 (server/handler.js 의 CANNED_IMAGE_CALLS)
//   보기·복사: 직원 누구나 (기사 제외) / 추가·수정·삭제: 설정 권한(settings.manage)
// ============================================================
import { ApiError, authorize, nowIso, requireFeature } from './core.js';
import { nextId, saveDb } from './runtime.js';
import { can, ROLES } from '../auth/permissions.js';

const FEATURE = 'cannedMessages';
export const CANNED_SLOT = -900000000; // 그림을 담는 계약 번호 자리 (계약·아파트 도면 번호와 겹치지 않음)
const MAX_ITEMS = 300;
const MAX_IMAGES = 6; // 문구 하나에 그림 수
const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

// 직원(기사 아님) + 기능 켜짐 확인 → { db, user, company }
async function staff(manage = false) {
  const ctx = await authorize(manage ? 'settings.manage' : null);
  if (ctx.user.role === ROLES.ENGINEER || ctx.user.role === ROLES.SUPER) throw new ApiError('권한이 없습니다.', 'FORBIDDEN');
  requireFeature(ctx.db, ctx.user, FEATURE);
  const company = ctx.db.companies.find((c) => c.id === ctx.user.companyId);
  if (!company) throw new ApiError('업체를 찾을 수 없습니다.', 'NOT_FOUND');
  return { ...ctx, company };
}
// 문구 찾기 (없으면 오류)
const findItem = (company, id) => {
  const it = (company.cannedMessages || []).find((x) => x.id === Number(id));
  if (!it) throw new ApiError('문구를 찾을 수 없습니다.', 'NOT_FOUND');
  return it;
};
// 이 문구의 그림들
const imagesOf = (db, company, id) => (db.paymentReceipts || []).filter((r) => r.kind === 'cannedImage' && r.companyId === company.id && r.cannedId === Number(id));
// 그림 수를 문구에 다시 적음
const recount = (db, company, it) => {
  it.imageCount = imagesOf(db, company, it.id).length;
};

export const canned = {
  // 전체 문구 (그림은 빼고 개수만) + 고칠 수 있는지
  async list() {
    const { user, company } = await staff();
    return { items: company.cannedMessages || [], canEdit: can(user, 'settings.manage') };
  },

  // 문구 하나의 그림 (복사·내려받기용)
  async images(id) {
    const { db, company } = await staff();
    findItem(company, id);
    return imagesOf(db, company, id).map((r) => ({ id: r.id, image: r.image }));
  },

  // 문구 추가·수정 { id?, group, title, text } → 전체 목록
  async save(input = {}) {
    const { db, company } = await staff(true);
    const title = String(input.title || '').trim().slice(0, 60);
    const text = String(input.text || '').slice(0, 3000);
    const group = String(input.group || '').trim().slice(0, 20) || '기본';
    if (!title) throw new ApiError('문구 이름을 입력해 주세요.');
    const list = [...(company.cannedMessages || [])];
    if (input.id) {
      const it = findItem(company, input.id);
      list[list.indexOf(it)] = { ...it, group, title, text, updatedAt: nowIso() };
    } else {
      if (list.length >= MAX_ITEMS) throw new ApiError(`문구는 ${MAX_ITEMS}개까지 넣을 수 있습니다.`);
      const id = Math.max(0, ...list.map((x) => x.id)) + 1;
      list.push({ id, group, title, text, imageCount: 0, updatedAt: nowIso() });
    }
    company.cannedMessages = list;
    saveDb(db);
    return list;
  },

  // 문구 지우기 (그림도 같이)
  async remove(id) {
    const { db, company } = await staff(true);
    findItem(company, id);
    company.cannedMessages = company.cannedMessages.filter((x) => x.id !== Number(id));
    db.paymentReceipts = (db.paymentReceipts || []).filter((r) => !(r.kind === 'cannedImage' && r.companyId === company.id && r.cannedId === Number(id)));
    saveDb(db);
    return company.cannedMessages;
  },

  // 그림 붙이기 (화면에서 줄인 jpeg/png, 3MB 이하) → 그 문구의 그림 목록
  async addImage(id, image) {
    const { db, company } = await staff(true);
    const it = findItem(company, id);
    if (!IMAGE_RE.test(String(image || '')) || image.length > 3 * 1024 * 1024) throw new ApiError('그림 파일(jpg·png)을 확인해 주세요. (3MB 이하)');
    if (imagesOf(db, company, id).length >= MAX_IMAGES) throw new ApiError(`그림은 문구 하나에 ${MAX_IMAGES}장까지 붙일 수 있습니다.`);
    db.paymentReceipts = db.paymentReceipts || [];
    db.paymentReceipts.push({ id: nextId(db, 'paymentReceipts'), companyId: company.id, contractId: CANNED_SLOT, paymentId: null, kind: 'cannedImage', cannedId: it.id, image, createdAt: nowIso() });
    recount(db, company, it);
    company.cannedMessages = [...company.cannedMessages];
    saveDb(db);
    return imagesOf(db, company, id).map((r) => ({ id: r.id, image: r.image }));
  },

  // 그림 하나 지우기 → 그 문구의 그림 목록
  async removeImage(id, imageId) {
    const { db, company } = await staff(true);
    const it = findItem(company, id);
    const before = (db.paymentReceipts || []).length;
    db.paymentReceipts = (db.paymentReceipts || []).filter((r) => !(r.id === Number(imageId) && r.kind === 'cannedImage' && r.companyId === company.id && r.cannedId === it.id));
    if (db.paymentReceipts.length === before) throw new ApiError('그림을 찾을 수 없습니다.', 'NOT_FOUND');
    recount(db, company, it);
    company.cannedMessages = [...company.cannedMessages];
    saveDb(db);
    return imagesOf(db, company, id).map((r) => ({ id: r.id, image: r.image }));
  },
};
