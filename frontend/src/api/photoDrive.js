// ============================================================
// 사진 드라이브 백업 (설정 > 사진 드라이브 백업, 기능 스위치 photoDrive) — 업체 관리자만
//   업체가 연결한 구글 드라이브 / 원드라이브에 시공 사진을 월별 ZIP 으로 올림
//   - 6개월마다 자동 (1월·7월 새벽에 지난 6개월) + [지금 올리기](기간 골라서)
//   - 실제 연결·올리기는 서버만 (server/drive.js) — 연결 열쇠는 서버 전용 표에 암호화, 화면·업무 자료로는 안 보냄
//   - 한 번에 다 못 올리면 작업 상태를 저장해 두고 step 을 여러 번 불러 이어서 함
//   - 서버에서 정리(기능 photoDriveClean): 드라이브에 올라간 사진 중 시공일이 N개월 지난 것만 서버에서 지움
//     (올린 사진 번호를 서버가 기억 — 올린 뒤 새로 붙인 사진·정산 안 끝난 품목 완료 사진은 남김)
// ============================================================
import { ApiError, authorize, nowIso, requireFeature } from './core.js';
import { ROLES } from '../auth/permissions.js';
import { driveGateway, fileStore, publicBaseUrl, saveDb } from './runtime.js';
import { addHistory } from './views.js';
import { numberOf } from './numbering.js';
import { formatAddress } from '../utils/format.js';
import { today } from '../utils/date.js';
import { STEP_KIND } from './stepPhotos.js';

export const CLEAN_BATCH = 5; // clean 한 번에 계약 몇 건까지
export const CLEAN_MONTHS = [1, 3, 6, 12]; // 시공일이 몇 개월 지난 사진을 정리할지 (고르는 값)

// 업체 관리자만 + 기능 스위치
async function admin() {
  const ctx = await authorize('contract.view');
  if (ctx.user.role !== ROLES.ADMIN) throw new ApiError('사진 드라이브 백업은 업체 관리자만 쓸 수 있습니다.', 'FORBIDDEN');
  requireFeature(ctx.db, ctx.user, 'photoDrive');
  return ctx;
}

// 서버에서만 (데모 모드는 안내)
function gate() {
  const g = driveGateway();
  if (!g) throw new ApiError('사진 드라이브 백업은 서버에 연결된 실제 서비스에서만 쓸 수 있습니다. (데모 모드 아님)', 'UNAVAILABLE');
  return g;
}

// 정리 기준일: 오늘에서 months 개월 전 (그날까지 시공한 회차가 대상)
export function cleanCutoff(months, todayKey = today()) {
  const m = Number(months);
  if (!CLEAN_MONTHS.includes(m)) throw new ApiError('몇 개월 지난 사진을 정리할지 골라 주세요.');
  const [y, mo, d] = todayKey.split('-').map(Number);
  const t = new Date(Date.UTC(y, mo - 1 - m, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); // 그 달 마지막 날 (3월 31일 - 1개월 → 2월 28일)
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

// 드라이브 기록 { '계약:회차': { ids } } → 기준일 이전 회차만 [{ c, i, s, ids }]
function dueSteps(db, user, backed, cutoff, onlyIds = null) {
  const out = [];
  Object.entries(backed || {}).forEach(([key, b]) => {
    const [cid, i] = key.split(':').map(Number);
    if (onlyIds && !onlyIds.has(cid)) return;
    const c = db.contracts.find((x) => x.id === cid && x.companyId === user.companyId && !x.deletedAt);
    const s = c?.schedules?.[i];
    if (!s?.date || s.date > cutoff || !(b?.ids || []).length) return;
    out.push({ c, i, s, key, ids: b.ids });
  });
  return out;
}

// 드라이브 작업 오류 → 화면 문구
const wrap = async (fn) => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(e.message || '드라이브 작업에 실패했습니다.');
  }
};

export const photoDrive = {
  // 연결 상태·하는 중인 작업·지난 기록 + 쓸 수 있는 드라이브 종류
  async status() {
    const { user } = await admin();
    const g = driveGateway();
    if (!g) return { available: false, connected: false, providers: [], runs: [] };
    return { available: true, providers: g.providers(), ...(await wrap(() => g.status(user.companyId))) };
  },

  // [연결] → 구글·마이크로소프트 로그인 주소 (화면이 그 주소로 이동)
  async connect(provider) {
    const { db, user } = await admin();
    const g = gate();
    const company = db.companies.find((c) => c.id === user.companyId);
    return { url: await wrap(() => g.connectUrl({ provider: String(provider || ''), companyId: user.companyId, companyCode: company?.code || '', userId: user.id, baseUrl: publicBaseUrl() })) };
  },

  // 연결 끊기 (드라이브에 이미 올린 파일은 그대로)
  async disconnect() {
    const { user } = await admin();
    return wrap(() => gate().disconnect(user.companyId));
  },

  // [지금 올리기]: 기간(시공일 기준) → 작업 만들기
  async start(range = {}) {
    const { user } = await admin();
    return wrap(() => gate().start(user.companyId, { from: range.from, to: range.to, by: user.name }));
  },

  // 이어서 하기 (화면이 끝날 때까지 여러 번 부름)
  async step() {
    const { user } = await admin();
    return wrap(() => gate().step(user.companyId));
  },

  // 실패로 멈춘 작업 다시 / 작업 그만두기
  async retry() {
    const { user } = await admin();
    return wrap(() => gate().retry(user.companyId));
  },
  async cancel() {
    const { user } = await admin();
    return wrap(() => gate().cancel(user.companyId));
  },

  // 서버에서 정리 ① 대상 확인: 드라이브에 올라간 사진 중 시공일이 months 개월 지난 것 (계약별)
  async cleanSummary(months) {
    const { db, user } = await admin();
    requireFeature(db, user, 'photoDriveClean');
    const cutoff = cleanCutoff(months);
    const steps = dueSteps(db, user, await wrap(() => gate().backed(user.companyId)), cutoff);
    const byC = new Map();
    steps.forEach(({ c, i, s, ids }) => {
      const n = Math.min(ids.length, s.photoCount || 0); // 지금 남아 있는 장수까지만
      if (!n) return;
      if (!byC.has(c.id)) byC.set(c.id, { id: c.id, no: numberOf(db, c), customerName: c.customerName, site: formatAddress(c), steps: [] });
      byC.get(c.id).steps.push({ stepIndex: i, date: s.date, photoCount: n });
    });
    const contracts = [...byC.values()].sort((a, b) => a.id - b.id);
    return { months: Number(months), cutoff, contracts, photoCount: contracts.reduce((n, x) => n + x.steps.reduce((m, st) => m + st.photoCount, 0), 0) };
  },

  // 서버에서 정리 ② 지우기: 계약 몇 건씩 (되돌릴 수 없음 — 드라이브의 ZIP 이 원본)
  //   드라이브에 올라간 사진 번호만 지움, 정산이 안 끝난 품목 완료 사진은 남김
  async clean(contractIds, months) {
    const { db, user } = await admin();
    requireFeature(db, user, 'photoDriveClean');
    const cutoff = cleanCutoff(months);
    const list = [].concat(contractIds || []).map(Number);
    if (!list.length || list.length > CLEAN_BATCH) throw new ApiError(`계약은 한 번에 ${CLEAN_BATCH}건까지 보내 주세요.`);
    const g = gate();
    const steps = dueSteps(db, user, await wrap(() => g.backed(user.companyId)), cutoff, new Set(list));
    const paths = [];
    const patch = {};
    let removed = 0;
    let kept = 0;
    const touched = new Map(); // 계약 → 기록할 변경
    steps.forEach(({ c, i, s, key, ids }) => {
      const want = new Set(ids);
      const rows = (db.paymentReceipts || []).filter((p) => p.contractId === c.id && p.kind === STEP_KIND && Number(p.stepIndex) === i && want.has(p.id));
      // 정산 대기 중인 품목의 완료 사진은 남김 (기사 정산이 끝나면 다음 정리 때 지움)
      const waiting = (p) => {
        const done = p.lineKey && c.lineDone?.[p.lineKey];
        return !!done && !c.settles?.[done.engineerId];
      };
      const gone = rows.filter((p) => !waiting(p));
      const stay = rows.filter(waiting);
      kept += stay.length;
      patch[key] = stay.map((p) => p.id); // 남긴 것만 기록에 (나머지는 지웠거나 이미 없음)
      if (!gone.length) return;
      gone.forEach((p) => String(p.image || '').startsWith('vbstore:') && paths.push(String(p.image).slice('vbstore:'.length)));
      const goneIds = new Set(gone.map((p) => p.id));
      db.paymentReceipts = db.paymentReceipts.filter((p) => !goneIds.has(p.id));
      s.photosArchived = { at: nowIso(), count: (s.photosArchived?.count || 0) + gone.length, byName: user.name, drive: true };
      s.photoCount = db.paymentReceipts.filter((p) => p.contractId === c.id && p.kind === STEP_KIND && Number(p.stepIndex) === i).length;
      if (!touched.has(c)) touched.set(c, []);
      touched.get(c).push({ label: `${i + 1}차 사진`, from: `${gone.length}장`, to: '드라이브에 백업 후 서버에서 정리' });
      removed += gone.length;
    });
    touched.forEach((changes, c) => {
      addHistory(c, user, '시공 사진 정리 (드라이브)', changes);
      c.updatedAt = nowIso();
    });
    saveDb(db);
    await wrap(() => g.setBacked(user.companyId, patch));
    const store = fileStore();
    if (paths.length && store && store.configured()) await store.remove(paths).catch(() => {}); // 저장소 삭제가 실패해도 목록에서는 빠짐
    return { removed, kept };
  },
};
