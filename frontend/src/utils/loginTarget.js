// 쉬운 로그인 (기능 easyLogin): 계정 종류에 맞는 화면 고르기
//   기사 → 기사모바일(/m) · '자재 요청 처리' 권한만 있는 직원 → 자재 담당(/material) · 그 밖 직원 → 들어온 화면(기사·자재 주소면 일반 화면)
//   로그인(AuthContext.login)과 초대 링크(JoinPage)가 함께 씀
import { ROLES, can } from '../auth/permissions.js';
import { hasFeature } from '../constants.js';

export const APP_PATH = { staff: '/', manager: '/t', engineer: '/m', material: '/material' };

// 자재 요청 처리 권한만 있는 실장 계정인지 (자재 담당)
export const isMaterialOnly = (user) => user?.role === ROLES.MANAGER && (user.permissions || []).length > 0 && user.permissions.every((p) => p === 'material.manage');

// user·company: 로그인한 계정·업체 / kind: 들어온 로그인 화면 → 가야 할 화면 종류
export function targetApp(user, company, kind = 'staff') {
  if (!user || user.role === ROLES.SUPER) return kind;
  if (user.role === ROLES.ENGINEER) return 'engineer';
  if (isMaterialOnly(user) && hasFeature(company, 'materialApp')) return 'material';
  if (kind === 'engineer') return 'staff';
  if (kind === 'material' && !(hasFeature(company, 'materialApp') && can(user, 'material.manage'))) return 'staff';
  if (kind === 'manager' && !hasFeature(company, 'manager')) return 'staff';
  return kind || 'staff';
}
