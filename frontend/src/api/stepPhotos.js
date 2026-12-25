// ============================================================
// 시공 사진 (회차별, 기능 스위치 stepPhotos) — 아르떼(조명): 시공 1~4차마다 10장 안팎
//   영수증·AS 사진과 같은 표(paymentReceipts)에 kind 'stepPhoto', stepIndex(몇 번째 회차, 0부터)로 저장
//   사진 저장소를 켠 업체는 저장할 때 DB 대신 사진 저장소로 (server/pg.js)
//   회차에는 사진 장수만(photoCount) 남기고, 사진은 볼 때만 읽음
//   사무실(계약 수정 권한)과 그 회차에 배정된 기사가 올림 — 고객 화면에는 나오지 않음
// ============================================================
import { ApiError, nowIso } from './core.js';
import { nextId } from './runtime.js';
import { hasFeature } from '../constants.js';

export const STEP_KIND = 'stepPhoto';
export const STEP_PHOTOS_MAX = 30; // 회차 하나 최대 (평균 10장 — 넉넉하게)
export const STEP_PHOTOS_PER_SEND = 5; // 한 번에 보내는 장수 (요청 용량 한도)
const THUMB_MAX = 120 * 1024; // 작은 미리보기 최대 (넘으면 저장하지 않음)
const thumbOk = (v) => typeof v === 'string' && v.length <= THUMB_MAX && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v);
const IMAGE_MAX = 3 * 1024 * 1024; // 1장 최대 약 3MB (화면에서 줄여서 올림)

// 계약(·회차)의 시공 사진들
const rowsOf = (db, c, stepIndex) =>
  (db.paymentReceipts || []).filter((r) => r.contractId === c.id && r.kind === STEP_KIND && (stepIndex === null || Number(r.stepIndex) === stepIndex));

// 회차 번호 검사 (없는 회차면 오류)
export function stepIndexOf(c, stepIndex) {
  const i = Number(stepIndex);
  if (!Number.isInteger(i) || i < 0 || !c.schedules?.[i]) throw new ApiError('시공 회차를 찾을 수 없습니다.', 'NOT_FOUND');
  return i;
}

// 사진 목록 (stepIndex 가 없으면 모든 회차)
export function listStepPhotos(db, c, stepIndex = null) {
  const want = stepIndex === null || stepIndex === undefined ? null : Number(stepIndex);
  return rowsOf(db, c, want)
    .sort((a, b) => a.id - b.id)
    .map((r) => ({
      id: r.id,
      image: r.image,
      ...(r.thumb ? { thumb: r.thumb } : {}), // 작은 미리보기 (기능 photoThumb — 없으면 화면이 원본을 씀)
      stepIndex: Number(r.stepIndex),
      byName: r.byName || '',
      byEngineerId: r.byEngineerId || null,
      createdAt: r.createdAt,
      takenAt: r.takenAt || '', // 촬영 시각 (사진 파일의 시각 — 없으면 빈 값)
      item: r.item || '', // 품목 (예: 거실 다운라이트)
      space: r.space || '', // 공간 (예: 거실)
      memo: r.memo || '', // 특이사항 (추가 작업·파손·현장 변경·미시공 사유 등)
      ...(r.lineKey ? { lineKey: r.lineKey } : {}), // 품목 완료 사진 (기사 정산)
    }));
}

// 이 사진 줄이 사진 저장소에 둔 파일들 (원본 + 작은 미리보기) — 서버에서 정리할 때 함께 지움
export const storePathsOf = (r) => [r.image, r.thumb].filter((v) => String(v || '').startsWith('vbstore:')).map((v) => v.slice('vbstore:'.length));

// 사진 추가 → 그 회차의 사진 장수
//   photos: data URL 들, 또는 { image, takenAt, item, space, memo } 들
//   lineKey: 기사 정산(기능 engineerSettle)의 품목 완료 사진이면 그 품목 줄 이름표 (settlements.js)
export function addStepPhotos(db, user, c, stepIndex, photos, { lineKey = '' } = {}) {
  const i = stepIndexOf(c, stepIndex);
  const list = (Array.isArray(photos) ? photos : []).filter(Boolean).map((p) => (typeof p === 'string' ? { image: p } : p));
  if (!list.length) return c.schedules[i].photoCount || 0;
  if (list.length > STEP_PHOTOS_PER_SEND) throw new ApiError(`시공 사진은 한 번에 ${STEP_PHOTOS_PER_SEND}장씩 보내 주세요. (나머지는 이어서 올라갑니다)`);
  list.forEach(({ image: img }) => {
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(img))) throw new ApiError('사진 파일(jpg, png)만 올릴 수 있습니다.');
    if (img.length > IMAGE_MAX) throw new ApiError('사진이 너무 큽니다. 다시 찍거나 작은 사진으로 올려 주세요.');
  });
  const thumbOn = hasFeature(db.companies.find((x) => x.id === c.companyId), 'photoThumb');
  db.paymentReceipts = db.paymentReceipts || [];
  const now = rowsOf(db, c, i).length;
  if (now + list.length > STEP_PHOTOS_MAX) throw new ApiError(`시공 사진은 회차마다 ${STEP_PHOTOS_MAX}장까지 올릴 수 있습니다. (지금 ${now}장)`);
  list.forEach((p) =>
    db.paymentReceipts.push({
      id: nextId(db, 'paymentReceipts'),
      companyId: c.companyId,
      contractId: c.id,
      paymentId: null,
      kind: STEP_KIND,
      stepIndex: i,
      image: p.image,
      ...(thumbOn && thumbOk(p.thumb) ? { thumb: p.thumb } : {}),
      ...noteOf(p),
      ...(isIso(p.takenAt) ? { takenAt: p.takenAt } : {}),
      ...(lineKey ? { lineKey } : {}),
      byName: user.name || '',
      byEngineerId: user.engineerId || null,
      createdAt: nowIso(),
    }),
  );
  c.schedules[i].photoCount = now + list.length;
  c.updatedAt = nowIso();
  return c.schedules[i].photoCount;
}

// 품목 줄 이름표: 이름 + 같은 이름 몇 번째 (줄 순서가 바뀌어도 같은 품목은 같은 이름표) — 기사 정산
export function lineKeysOf(c) {
  const seen = {};
  return (c.lineItems || []).map((l) => {
    const n = (seen[l.name] = (seen[l.name] || 0) + 1);
    return `${l.name}#${n}`;
  });
}

// ISO 시각 형식인지
const isIso = (v) => /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(String(v || ''));
// 사진 설명 정리 (품목·공간·특이사항 길이 제한)
const noteOf = (p) => ({ item: String(p?.item || '').trim().slice(0, 50), space: String(p?.space || '').trim().slice(0, 30), memo: String(p?.memo || '').trim().slice(0, 500) });

// 사진의 품목·공간·특이사항 고치기 — onlyMine: 기사는 본인이 올린 사진만
export function updateStepPhoto(db, user, c, photoId, note, { onlyMine = false } = {}) {
  const row = (db.paymentReceipts || []).find((r) => r.id === Number(photoId) && r.contractId === c.id && r.kind === STEP_KIND);
  if (!row) throw new ApiError('사진을 찾을 수 없습니다.', 'NOT_FOUND');
  if (onlyMine && row.byEngineerId !== user.engineerId) throw new ApiError('본인이 올린 사진만 고칠 수 있습니다.', 'FORBIDDEN');
  Object.assign(row, noteOf(note));
  return row;
}

// 사진 지우기 — onlyMine: 기사는 본인이 올린 사진만
export function removeStepPhoto(db, user, c, photoId, { onlyMine = false } = {}) {
  const row = (db.paymentReceipts || []).find((r) => r.id === Number(photoId) && r.contractId === c.id && r.kind === STEP_KIND);
  if (!row) throw new ApiError('사진을 찾을 수 없습니다.', 'NOT_FOUND');
  if (onlyMine && row.byEngineerId !== user.engineerId) throw new ApiError('본인이 올린 사진만 지울 수 있습니다.', 'FORBIDDEN');
  const done = row.lineKey && c.lineDone?.[row.lineKey];
  if (done && c.settles?.[done.engineerId]) throw new ApiError('정산이 끝난 품목의 완료 사진은 지울 수 없습니다. (먼저 정산 완료를 취소해 주세요)');
  db.paymentReceipts = db.paymentReceipts.filter((r) => r !== row);
  if (done) {
    // 품목 완료 사진: 그 줄의 장수를 다시 셈 (0장이면 완료 취소 → 정산 대기에서 빠짐)
    const left = db.paymentReceipts.filter((r) => r.contractId === c.id && r.lineKey === row.lineKey).length;
    c.lineDone = { ...c.lineDone };
    if (left) c.lineDone[row.lineKey] = { ...done, count: left };
    else delete c.lineDone[row.lineKey];
    if (!Object.keys(c.lineDone).length) delete c.lineDone;
  }
  const i = Number(row.stepIndex);
  if (c.schedules?.[i]) c.schedules[i].photoCount = rowsOf(db, c, i).length;
  c.updatedAt = nowIso();
  return i;
}
