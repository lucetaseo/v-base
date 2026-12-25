// ============================================================
// 서비스 계층 공통: 세션, 권한 검사, 공통 유틸
// (백엔드에서는 인증 미들웨어 + 권한 가드에 해당)
// ============================================================

import { getSession, loadDb, requestCompany } from './runtime.js';
import { ROLES, can, isOwnScopeOnly } from '../auth/permissions.js';
import { today } from '../utils/date.js';
import { FEATURES, hasFeature } from '../constants.js';

export class ApiError extends Error {
  constructor(message, code = 'BAD_REQUEST') {
    super(message);
    this.code = code;
  }
}

// 깊은 복사 (저장된 자료를 화면에 그대로 내주지 않게)
export const clone = (v) => JSON.parse(JSON.stringify(v));
// 지금 시각 (ISO 글자)
export const nowIso = () => new Date().toISOString();

// 화면에 보낼 계정 정보 (비밀번호 암호값 빼고)
export function publicUser(u) {
  if (!u) return null;
  // 초대 링크 값(invite.token)은 내려주지 않고 보낸 때(invitedAt)만 (기능 easyLogin)
  const { passwordHash, invite, ...rest } = u;
  return clone(invite?.token ? { ...rest, invitedAt: invite.at } : rest);
}

// 비밀번호 규칙 (4자 이상)
export function validatePassword(pw) {
  if (!pw || pw.length < 4) throw new ApiError('비밀번호는 4자 이상이어야 합니다.');
}

// 로그인 아이디는 같은 종류 안에서만 유일하면 됨 — 로그인 주소로 나눔
//   kind 'user'  : 직원(관리자·실장) 계정끼리   → /업체주소 에서 로그인
//   kind 'engineer': 기사 계정끼리              → /업체주소/m (기사모바일) 에서 로그인
export function isLoginIdTaken(db, loginId, { kind, exceptUserId, exceptEngineerId } = {}) {
  if (kind === 'engineer') return db.engineers.some((e) => e.loginId === loginId && e.id !== exceptEngineerId);
  return db.users.some((u) => u.loginId === loginId && u.id !== exceptUserId);
}

// 업체가 쉬는 중·기간 끝이면 오류 문구 (운영자는 늘 통과)
export function companyAccessError(db, user) {
  if (user.role === ROLES.SUPER) return null;
  const company = db.companies.find((c) => c.id === user.companyId);
  if (!company || !company.active) return '사용이 정지된 업체입니다. 운영자에게 문의해 주세요.';
  const t = today();
  if (company.periodStart && t < company.periodStart) return `이용기간 시작 전입니다. (${company.periodStart} 부터)`;
  if (company.periodEnd && t > company.periodEnd) return `이용기간이 만료되었습니다. (${company.periodEnd} 까지)`;
  return null;
}

// 기사 계정을 직원 계정과 같은 모양의 "세션 사용자"로 변환
export function engineerAsUser(e) {
  return {
    id: e.id,
    engineerId: e.id,
    role: ROLES.ENGINEER,
    companyId: e.companyId,
    name: e.name,
    loginId: e.loginId,
    phone: e.phone,
    category: e.category,
    teamId: e.teamId,
    active: e.active,
    permissions: [],
  };
}

// 운영자 → 한 업체의 자재 담당 직원 (자재 요청 처리 권한만, 그 업체 자료만)
//   세션에는 운영자 아이디 + 업체 번호(materialCo)만 — 그 업체 자재 담당 칸(cos[업체].mat)에만 저장됨
export function superAsMaterial(su, company) {
  return { ...su, role: ROLES.MANAGER, companyId: company.id, permissions: ['material.manage'], dataScope: 'all', superId: su.id, name: /운영자/.test(su.name || '') ? su.name : `${su.name}(운영자)` };
}

// 로그인 상태 읽기 → { db, user } (로그인 안 됐으면 오류)
export async function session() {
  const db = await loadDb();
  const raw = await getSession();
  let user = null;
  if (raw?.userId) user = db.users.find((u) => u.id === raw.userId);
  if (raw?.engineerId) {
    const e = db.engineers.find((x) => x.id === raw.engineerId);
    user = e && e.passwordHash ? engineerAsUser(e) : null;
  }
  if (!user || !user.active) throw new ApiError('로그인이 필요합니다.', 'UNAUTHORIZED');
  // 업체 주소별 로그인: 이 탭의 업체(예: /filelike)가 아닌 다른 업체 계정이면 로그인 안 된 것으로 (업체끼리 섞이지 않게)
  const co = requestCompany();
  if (co && user.role === ROLES.SUPER) {
    // 운영자 로그인은 업체 화면에 쓰지 않음 (운영자는 / · /admin)
    //   예외: 자재 담당 주소(/업체/material)에서 운영자 아이디로 로그인 (기능 materialAppSuper) — 그 업체의 자재 담당 직원처럼
    const target = raw.materialCo ? db.companies.find((c) => c.id === raw.materialCo) : null;
    if (!target || target.code !== co || !hasFeature(target, 'materialAppSuper')) throw new ApiError('로그인이 필요합니다.', 'UNAUTHORIZED');
    user = superAsMaterial(user, target);
  }
  if (co) {
    const mine = db.companies.find((c) => c.id === user.companyId);
    if (mine && mine.code && mine.code !== co) throw new ApiError('로그인이 필요합니다.', 'UNAUTHORIZED');
  }
  const err = companyAccessError(db, user);
  if (err) throw new ApiError(err, 'UNAUTHORIZED');
  return { db, user };
}

// 로그인 + 권한 검사 (permission 이 없으면 로그인만)
export async function authorize(permission) {
  const ctx = await session();
  if (permission && !can(ctx.user, permission)) throw new ApiError('권한이 없습니다.', 'FORBIDDEN');
  return ctx;
}

// 여러 권한 중 하나라도 있으면 통과
export async function authorizeAny(permissions) {
  const ctx = await session();
  if (!permissions.some((p) => can(ctx.user, p))) throw new ApiError('권한이 없습니다.', 'FORBIDDEN');
  return ctx;
}

// 기사 계정만
export async function authorizeEngineer() {
  const ctx = await session();
  if (ctx.user.role !== ROLES.ENGINEER) throw new ApiError('기사 계정으로 로그인해 주세요.', 'FORBIDDEN');
  return ctx;
}

// 실장 dataScope 까지 반영한 "내가 볼 수 있는 계약"
export function visibleContracts(db, user) {
  return db.contracts.filter(
    (c) => c.companyId === user.companyId && (!isOwnScopeOnly(user) || c.ownerId === user.id),
  );
}

// 수정·삭제·입금 등 바꾸는 작업용: '본인 계약만' 실장은 본인 계약만
export function findContract(db, user, id) {
  const c = visibleContracts(db, user).find((x) => x.id === Number(id));
  if (!c) {
    if (readableContracts(db, user).some((x) => x.id === Number(id))) throw new ApiError('본인이 담당한 계약만 수정할 수 있습니다. (다른 사람 계약은 보기만 가능)', 'FORBIDDEN');
    throw new ApiError('계약을 찾을 수 없습니다.', 'NOT_FOUND');
  }
  return c;
}

// 보기용: 직원은 회사의 모든 계약을 볼 수 있음 ('본인 계약만' 실장은 다른 사람 계약의 금액이 가려지고 보기만 — views.js)
//   통계·매출 합계는 그대로 visibleContracts(본인 계약만)
export function readableContracts(db, user) {
  return db.contracts.filter((c) => c.companyId === user.companyId);
}

// 볼 수 있는 계약 하나 찾기 (없으면 오류)
export function findReadableContract(db, user, id) {
  const c = readableContracts(db, user).find((x) => x.id === Number(id));
  if (!c) throw new ApiError('계약을 찾을 수 없습니다.', 'NOT_FOUND');
  return c;
}

// 이 계약을 바꿀 수 있는지 (금액 보기도 같은 기준)
export const ownsContract = (user, c) => !isOwnScopeOnly(user) || c.ownerId === user.id;

// 로그인한 계정의 업체
export function companyOf(db, user) {
  return db.companies.find((c) => c.id === user.companyId);
}

// 업체별 기능 스위치 — 꺼진 기능이면 막음 (운영자는 업체가 없으므로 통과)
export function requireFeature(db, userOrCompanyId, key) {
  const companyId = typeof userOrCompanyId === 'object' ? userOrCompanyId?.companyId : userOrCompanyId;
  if (!companyId) return;
  const company = db.companies.find((c) => c.id === companyId);
  if (!hasFeature(company, key)) {
    const label = FEATURES.find((f) => f.key === key)?.label || key;
    throw new ApiError(`이 업체는 '${label}' 기능을 쓰지 않습니다.`, 'FORBIDDEN');
  }
}
