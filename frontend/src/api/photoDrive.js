// ============================================================
// 사진 드라이브 백업 (설정 > 사진 드라이브 백업, 기능 스위치 photoDrive) — 업체 관리자만
//   업체가 연결한 구글 드라이브 / 원드라이브에 시공 사진을 월별 ZIP 으로 올림
//   - 6개월마다 자동 (1월·7월 새벽에 지난 6개월) + [지금 올리기](기간 골라서)
//   - 실제 연결·올리기는 서버만 (server/drive.js) — 연결 열쇠는 서버 전용 표에 암호화, 화면·업무 자료로는 안 보냄
//   - 한 번에 다 못 올리면 작업 상태를 저장해 두고 step 을 여러 번 불러 이어서 함
// ============================================================
import { ApiError, authorize, requireFeature } from './core.js';
import { ROLES } from '../auth/permissions.js';
import { driveGateway, publicBaseUrl } from './runtime.js';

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
};
