// ============================================================
// 서비스 계층 (업무 로직 + 권한 검사)
//
// 이 코드는 두 곳에서 똑같이 실행됩니다.
//   - 데모 모드: 브라우저에서 직접 실행 (저장소 = localStorage)
//   - 서버 모드: 서버(/api/rpc)에서 실행 (저장소 = PostgreSQL), 화면은 api/index.js 를 통해 요청만 보냄
// 권한 검사는 여기서 하므로, 서버 모드에서는 화면을 우회해도 차단됩니다.
//
//   core.js      세션/권한 공통
//   contracts.js 계약·전자서명·알림톡·통계
//   schedule.js  일정·기사 휴무·기사모바일·일정관리설정
// ============================================================

import {
  loadDb,
  saveDb,
  nextId,
  hashPassword,
  verifyPassword,
  setSession,
  clearSession,
  resetDemoData,
  fileStore,
} from './runtime.js';
import { ROLES, DATA_SCOPES, permissionsOf, isOwnScopeOnly, ALL_PERMISSION_KEYS, can } from '../auth/permissions.js';
import { digitsOnly, formatPhone } from '../utils/format.js';
import { WARRANTY_MAX } from '../utils/warranty.js';
import { PAGES } from '../routePages.js';
import { BANK_FIELDS, CATEGORIES, COMPANY_DOC_FIELDS, HELP_FIELDS, LIGHTING_TEAMS, DEPARTMENTS, brandTerms, companyCategories, hasFeature, parseCategories, parseFeatures, purchaseCategories, termsSource } from '../constants.js';
import { today } from '../utils/date.js';
import { AUDIT_KEEP_DAYS, UNDO_KEEP, auditText, skipAudit, undoComparable } from './audit.js';
import { addHistory } from './views.js';
import { ICON_TYPES, isHexColor, addAptPlan, aptPlanImages, removeAptPlan, renameAptPlan, saveAptTypes, APT_PLAN_KIND, aptPlanCid, cleanPreset, PRESETS_MAX } from './drawings.js';
import {
  ApiError,
  authorize,
  clone,
  companyAccessError,
  engineerAsUser,
  isLoginIdTaken,
  nowIso,
  publicUser,
  session,
  validatePassword,
  readableContracts,
  requireFeature,
  companyOf,
} from './core.js';

export { ApiError } from './core.js';
export { contracts, esign, notifications, reports, imports, customerApp } from './contracts.js';
export { companyFiles } from './files.js';
export { photoArchive } from './photoArchive.js';
export { photoDrive } from './photoDrive.js';
export { backup } from './backup.js';
export { materials, specialMaterials } from './materials.js';
import { stockNeeds } from './materials.js';
export { settlements } from './settlements.js';
export { canned } from './canned.js';
export { todayBoard } from './todayBoard.js';
export { drawingInfo } from './drawingInfo.js';
export { schedules, engineerOffs, engineerApp, scheduleSettings, fairs } from './schedule.js';

// ============================================================
// 수정 로그 (설정 > 수정로그, 업체 관리자) — 최근 2주, 서버가 저장할 때 자동 기록
//   데모 모드(브라우저)에서는 기록하지 않음
// ============================================================
export const auditLogs = {
  // 수정로그 목록 (업체 관리자만, 기간·누가·검색어로 거르기)
  async list({ from = '', to = '', actor = '', q = '' } = {}) {
    const { db, user } = await session();
    if (user.role !== ROLES.ADMIN) throw new ApiError('업체 관리자만 볼 수 있습니다.', 'FORBIDDEN');
    const since = new Date(Date.now() - AUDIT_KEEP_DAYS * 86400000).toISOString();
    const text = String(q || '').trim();
    const rows = (db.auditLogs || []).filter((r) => {
      if (r.at < since) return false;
      if (skipAudit(r.call)) return false; // 지금은 남기지 않는 종류의 예전 기록 (고객 서명·상품·아파트 가져오기 등)
      const day = new Date(Date.parse(r.at) + 9 * 3600000).toISOString().slice(0, 10); // 한국 날짜
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (actor && `${r.actor?.kind}:${r.actor?.id}` !== actor) return false;
      if (text && !`${r.actor?.name} ${r.action} ${auditText(r)}`.includes(text)) return false;
      return true;
    });
    // 되돌린 기록 표시: 다른 기록의 undoOf 가 이 기록을 가리키면 '되돌림'
    const undone = new Map((db.auditLogs || []).filter((r) => r.undoOf).map((r) => [Number(r.undoOf), r]));
    const canUndo = hasFeature(companyOf(db, user), 'auditUndo');
    return {
      keepDays: AUDIT_KEEP_DAYS,
      demo: !db.auditLogs,
      canUndo,
      rows: clone(
        rows.slice(0, 1000).map(({ undo, ...r }) => {
          const by = undone.get(r.id);
          return { ...r, canUndo: canUndo && !!(undo?.length || r.hasUndo) && !by, undoneAt: by?.at || null, undoneBy: by?.actor?.name || '' };
        }),
      ),
    };
  },

  // 되돌리기: 그 기록이 바꾼 행을 바뀌기 전으로 (업체 관리자만)
  //   그 뒤에 같은 자료를 또 바꿨으면 막음 (나중 수정을 덮어쓰지 않게) — 나중 기록부터 차례로 되돌리면 됨
  async undo(logId) {
    const { db, user } = await session();
    if (user.role !== ROLES.ADMIN) throw new ApiError('업체 관리자만 되돌릴 수 있습니다.', 'FORBIDDEN');
    requireFeature(db, user, 'auditUndo');
    if (!db.auditLogs) throw new ApiError('데모 모드에서는 되돌리기를 쓸 수 없습니다.');
    const target = db.auditLogs.find((r) => r.id === Number(logId));
    if (!target) throw new ApiError('기록을 찾을 수 없습니다. (2주 지난 기록은 지워집니다)', 'NOT_FOUND');
    if (db.auditLogs.some((r) => Number(r.undoOf) === target.id)) throw new ApiError('이미 되돌린 기록입니다.');
    const undo = target.undo; // 되돌리기 기록도 다시 되돌릴 수 있음 (다시 적용)
    if (!Array.isArray(undo) || !undo.length) throw new ApiError('이 기록은 되돌릴 수 없습니다. (되돌리기 기능이 생기기 전 기록, 또는 알림톡 발송·대량 가져오기 등)');
    const mine = (table, row) => (table === 'companies' ? row.id === user.companyId : row.companyId === user.companyId);
    // 먼저 모두 확인하고 (하나라도 안 되면 아무것도 바꾸지 않음)
    for (const ch of undo) {
      const list = db[ch.table];
      if (!Array.isArray(list)) throw new ApiError('되돌릴 수 없는 자료가 들어 있습니다.');
      if (![ch.before, ch.after].filter(Boolean).every((r) => mine(ch.table, r))) throw new ApiError('권한이 없습니다.', 'FORBIDDEN');
      const now = list.find((r) => r.id === ch.id) || null;
      if (undoComparable(now) !== undoComparable(ch.after)) {
        throw new ApiError('그 뒤에 같은 자료가 또 바뀌어서 되돌릴 수 없습니다. 더 나중 기록부터 차례로 되돌려 주세요.');
      }
    }
    for (const ch of undo) {
      const list = db[ch.table];
      const i = list.findIndex((r) => r.id === ch.id);
      if (!ch.before) {
        list.splice(i, 1); // 그때 새로 생긴 것 → 없앰
        continue;
      }
      const now = i >= 0 ? list[i] : null;
      const row = clone(ch.before);
      UNDO_KEEP.forEach((k) => {
        if (now && k in now) row[k] = now[k];
      });
      if (ch.table === 'contracts') {
        row.history = now?.history || ch.before.history || [];
        addHistory(row, user, '되돌리기 (수정로그)', [{ label: '작업', from: '', to: target.action || '' }]);
      }
      if (i >= 0) list[i] = row;
      else list.push(row); // 그때 지운 것 → 다시 살림
    }
    saveDb(db);
    return { ok: true };
  },
};

// ============================================================
// 인증   POST /api/auth/login, POST /api/auth/logout, GET /api/auth/me
// ============================================================

// 비밀번호 확인 — 연속으로 틀려도 잠그지 않음 (업체 요청으로 로그인 잠김 기능 없앰)
const LOGIN_FAIL_MSG = '아이디 또는 비밀번호가 올바르지 않습니다.';

// 비밀번호가 맞는지 (틀리면 같은 안내 문구로 오류)
async function checkPassword(db, rec, password) {
  if (await verifyPassword(password, rec.passwordHash)) return;
  throw new ApiError(LOGIN_FAIL_MSG);
}

// 확인된 계정으로 로그인 (주소 하나로 로그인 · 초대 링크) — 정지·이용기간만 다시 보고 세션을 만듦
async function loginAs(db, { user, engineer }) {
  if (user) {
    if (!user.active) throw new ApiError('사용이 중지된 계정입니다. 관리자에게 문의해 주세요.');
    const err = companyAccessError(db, user);
    if (err) throw new ApiError(err);
    user.lastLoginAt = nowIso();
    saveDb(db);
    await setSession({ userId: user.id });
    return auth.me();
  }
  if (!engineer.active) throw new ApiError('사용이 중지된 기사 계정입니다. 사무실에 문의해 주세요.');
  const err = companyAccessError(db, engineerAsUser(engineer));
  if (err) throw new ApiError(err);
  engineer.lastLoginAt = nowIso();
  saveDb(db);
  await setSession({ engineerId: engineer.id });
  return auth.me();
}

// ---------------- 초대 링크 (기능 easyLogin) ----------------
//   관리자가 직원·기사 계정을 만들고 [🔗 초대 링크] → /업체/join/값 을 카톡·문자로 보냄
//   받은 사람이 링크를 열어 본인 비밀번호(아이디가 없는 기사는 아이디도)를 정하면 바로 로그인 → 앱 설치 안내
//   계정의 invite: { token, at, by } — 7일 지나거나 한 번 쓰면 끝. 목록에는 값 대신 invitedAt 만 내려 줌 (core.js publicUser)
export const INVITE_DAYS = 7;
const newInviteToken = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`);
const inviteAlive = (inv) => !!inv?.token && Date.now() - Date.parse(inv.at) < INVITE_DAYS * 86400000;
// 링크 값 → { kind: 'user'|'engineer', rec, company } (없거나 지났으면 오류)
function findInvite(db, token) {
  const t = String(token || '');
  if (t.length < 16) throw new ApiError('초대 링크가 올바르지 않습니다.', 'NOT_FOUND');
  const u = db.users.find((x) => x.invite?.token === t);
  const e = !u && db.engineers.find((x) => x.invite?.token === t);
  const rec = u || e;
  if (!rec || !inviteAlive(rec.invite)) throw new ApiError('초대 링크가 만료되었거나 이미 사용되었습니다. 관리자에게 새 링크를 받아 주세요.', 'NOT_FOUND');
  const company = db.companies.find((c) => c.id === rec.companyId);
  if (!company || !hasFeature(company, 'easyLogin')) throw new ApiError('초대 링크를 쓸 수 없는 업체입니다.', 'NOT_FOUND');
  return { kind: u ? 'user' : 'engineer', rec, company };
}
// 들어갈 화면: 기사 → 기사모바일 / 자재 요청 처리 권한만 있는 직원 → 자재 담당 화면 / 그 밖 → 일반 화면
export function appKindOf(company, rec, kind) {
  if (kind === 'engineer') return 'engineer';
  const perms = rec.permissions || [];
  if (rec.role === ROLES.MANAGER && perms.length && perms.every((p) => p === 'material.manage') && hasFeature(company, 'materialApp')) return 'material';
  return 'staff';
}
// 계정에 새 초대 링크 값 (예전 링크는 못 씀)
function makeInvite(rec, by) {
  rec.invite = { token: newInviteToken(), at: nowIso(), by: by.name };
  return { token: rec.invite.token, at: rec.invite.at, days: INVITE_DAYS };
}

export const auth = {
  // companyCode: 업체 주소(veritybase.vercel.app/thegood)에서 로그인하면 그 업체 계정만 허용
  // kind: 'engineer' = 기사모바일(/업체주소/m) 로그인 → 기사 계정만
  //       'manager'  = 상담실장(/업체주소/t) 로그인 → 직원 계정만
  //       그 외(일반 화면 /업체주소) → 직원 계정, 그 아이디의 직원이 없으면 기사 계정 (예전처럼 일반 화면에서 들어온 기사)
  async login(loginId, password, companyCode, kind) {
    const db = await loadDb();
    const id = String(loginId || '').trim();
    const code = String(companyCode || '').trim().toLowerCase();
    const company = code ? db.companies.find((c) => c.code === code) : null;
    if (code && !company) throw new ApiError('존재하지 않는 업체 주소입니다. 주소를 확인해 주세요.');
    const sameCompany = (rec) => !company || rec.companyId === company.id;
    // 주소 하나로 로그인 (기능 easyLogin): 기사 주소(/m)에 직원 아이디, 직원 주소(/t·/material)에 기사 아이디를 넣어도 들어감
    //   → 화면(LoginPage)이 계정 종류에 맞는 화면으로 옮김. 같은 아이디가 기사·직원 둘 다면 들어온 주소 쪽 계정 먼저
    const easy = !!company && hasFeature(company, 'easyLogin');
    if (easy) {
      const u = db.users.find((x) => x.loginId === id && sameCompany(x));
      const e = db.engineers.find((x) => x.loginId === id && x.passwordHash && sameCompany(x));
      const order = kind === 'engineer' ? [e && 'engineer', u && 'user'] : [u && 'user', e && 'engineer'];
      for (const k of order.filter(Boolean)) {
        const rec = k === 'user' ? u : e;
        if (!(await verifyPassword(password, rec.passwordHash))) continue;
        return loginAs(db, k === 'user' ? { user: rec } : { engineer: rec });
      }
      if (u || e) throw new ApiError(LOGIN_FAIL_MSG);
      // 그 업체에 그 아이디가 없으면 예전 흐름 (자재 담당 주소의 운영자 로그인 등)
    }
    const user = kind === 'engineer' ? null : db.users.find((u) => u.loginId === id && sameCompany(u));
    if (!user && kind === 'material' && company) {
      // 자재 담당 주소에 운영자 아이디로 로그인 (기능 materialAppSuper) — 그 업체 자재 요청만 처리
      const su = db.users.find((u) => u.loginId === id && u.role === ROLES.SUPER);
      if (su) {
        await checkPassword(db, su, password);
        if (!su.active) throw new ApiError('사용이 중지된 계정입니다.');
        requireFeature(db, company.id, 'materialApp');
        requireFeature(db, company.id, 'materialAppSuper');
        su.lastLoginAt = nowIso();
        saveDb(db);
        await setSession({ userId: su.id, materialCo: company.id });
        return auth.me();
      }
    }
    if (!user && (kind === 'manager' || kind === 'material')) throw new ApiError(LOGIN_FAIL_MSG); // 상담실장(/t)·자재 담당(/material) 주소는 직원 계정만
    if (user) {
      await checkPassword(db, user, password);
      if (!user.active) throw new ApiError('사용이 중지된 계정입니다. 관리자에게 문의해 주세요.');
      const err = companyAccessError(db, user);
      if (err) throw new ApiError(err);
      if (kind === 'manager') requireFeature(db, user, 'manager'); // 상담실장 화면을 끈 업체
      if (kind === 'material') {
        // 자재 담당 주소 (기능 materialApp): 자재 요청 처리 권한이 있는 직원만
        requireFeature(db, user, 'materialApp');
        if (!can(user, 'material.manage')) throw new ApiError("이 주소는 자재 담당 전용입니다. 관리자에게 '자재 요청 처리' 권한을 받아 주세요.", 'FORBIDDEN');
      }
      user.lastLoginAt = nowIso();
      saveDb(db);
      await setSession({ userId: user.id });
      return auth.me();
    }
    // 기사 계정 (기사모바일)
    const engineer = db.engineers.find((e) => e.loginId === id && e.passwordHash && sameCompany(e));
    if (!engineer) throw new ApiError(LOGIN_FAIL_MSG);
    await checkPassword(db, engineer, password);
    if (!engineer.active) throw new ApiError('사용이 중지된 기사 계정입니다. 사무실에 문의해 주세요.');
    const err = companyAccessError(db, engineerAsUser(engineer));
    if (err) throw new ApiError(err);
    engineer.lastLoginAt = nowIso();
    saveDb(db);
    await setSession({ engineerId: engineer.id });
    return auth.me();
  },

  // 로그아웃
  async logout() {
    await clearSession();
  },

  // 초대 링크 열기 (로그인 없이): 누구의 어느 업체 초대인지 (기능 easyLogin)
  async inviteInfo(token) {
    const db = await loadDb();
    const { kind, rec, company } = findInvite(db, token);
    return {
      companyCode: company.code,
      companyName: company.name,
      name: rec.name,
      loginId: rec.loginId || '',
      needLoginId: !rec.loginId,
      app: appKindOf(company, rec, kind),
      expiresAt: new Date(Date.parse(rec.invite.at) + INVITE_DAYS * 86400000).toISOString(),
    };
  },

  // 초대 받기: 비밀번호(아이디 없는 기사는 아이디도) 정하고 바로 로그인 — 링크는 한 번 쓰면 끝
  async acceptInvite(token, { loginId = '', password = '' } = {}) {
    const db = await loadDb();
    const { kind, rec } = findInvite(db, token);
    if (!rec.loginId) {
      const id = String(loginId || '').trim();
      if (!/^[a-zA-Z0-9_.-]{3,20}$/.test(id)) throw new ApiError('아이디는 영문/숫자 3~20자로 정해 주세요.');
      if (isLoginIdTaken(db, id, { kind: 'engineer', exceptEngineerId: rec.id })) throw new ApiError('이미 사용 중인 아이디입니다. 다른 아이디로 정해 주세요.');
      rec.loginId = id;
    }
    validatePassword(password);
    rec.passwordHash = await hashPassword(password);
    delete rec.invite;
    rec.updatedAt = nowIso();
    return loginAs(db, kind === 'user' ? { user: rec } : { engineer: rec });
  },

  // 로그인한 계정·업체 정보 (화면 첫 불러오기)
  async me() {
    const { db, user } = await session();
    const company = db.companies.find((c) => c.id === user.companyId) || null;
    const { files: _files, vendors: _vendors, ...co } = company || {}; // eslint-disable-line no-unused-vars -- 회사 자료 목록·자재 거래처는 그 화면에서만 받음
    // 바로가기 링크 (기능 quickLinks): 기능이 꺼져 있으면 빼고, 기사는 '기사에게도' 링크만
    if (company && (!hasFeature(company, 'quickLinks') || user.role === ROLES.ENGINEER)) {
      co.quickLinks = hasFeature(company, 'quickLinks') ? (company.quickLinks || []).filter((l) => l.forEngineer) : [];
    }
    return { user: publicUser(user), company: company && clone(co) };
  },

  // 비밀번호 바꾸기 (지금 비밀번호 확인 후, 기사는 기사 정보에 저장)
  async changePassword(currentPassword, newPassword) {
    const { db, user } = await session();
    const record = user.role === ROLES.ENGINEER ? db.engineers.find((e) => e.id === user.engineerId) : user;
    if (!(await verifyPassword(currentPassword, record.passwordHash))) throw new ApiError('현재 비밀번호가 올바르지 않습니다.');
    validatePassword(newPassword);
    record.passwordHash = await hashPassword(newPassword);
    saveDb(db);
  },

  resetDemoData,
};

// ============================================================
// 업체 (운영자 전용)   GET/POST/PATCH /api/companies
// ============================================================

// 업체 주소 코드: veritybase.vercel.app/{코드}  (영문 소문자로 시작, 영문 소문자·숫자·-, 2~20자)
// 화면 이름(routePages.js)과 몇 가지 예약어는 업체 코드로 못 씀
export const RESERVED_CODES = [...PAGES, 'login', 'uffice', 'www'];
// 업체 주소 코드 검사 (영문 소문자로 시작, 다른 업체와 겹치면 안 됨)
function normalizeCode(db, code, exceptId) {
  const v = String(code || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{1,19}$/.test(v)) throw new ApiError('업체 주소 코드는 영문 소문자로 시작하는 영문·숫자·- 2~20자로 입력해 주세요. (예: thegood)');
  if (RESERVED_CODES.includes(v)) throw new ApiError('사용할 수 없는 주소 코드입니다. 다른 코드를 입력해 주세요.');
  if (db.companies.some((c) => c.code === v && c.id !== exceptId)) throw new ApiError('이미 다른 업체가 쓰고 있는 주소 코드입니다.');
  return v;
}

const TOOL_HTML_MAX_MB = 10; // 사내 도구 HTML 파일 크기 (그림이 많으면 원드라이브 등 주소로)

export const companies = {
  // 로그인 화면용 (로그인 전): 주소 코드로 업체 이름 + 이용기간(언제까지 쓸 수 있는지) 조회
  async publicInfo(code) {
    const db = await loadDb();
    const c = db.companies.find((x) => x.code && x.code === String(code || '').toLowerCase());
    return c ? { code: c.code, name: c.name, periodStart: c.periodStart || '', periodEnd: c.periodEnd || '', linkOnly: hasFeature(c, 'customerLinkOnly'), easyLogin: hasFeature(c, 'easyLogin') } : null;
  },

  // 업체 목록 (운영자만)
  async list() {
    const { db, user } = await session();
    if (user.role !== ROLES.SUPER) throw new ApiError('권한이 없습니다.', 'FORBIDDEN');
    return db.companies.map((c) => ({
      ...clone(c),
      admins: db.users.filter((u) => u.companyId === c.id && u.role === ROLES.ADMIN).map(publicUser),
      managerCount: db.users.filter((u) => u.companyId === c.id && u.role === ROLES.MANAGER).length,
      contractCount: db.contracts.filter((x) => x.companyId === c.id && !x.deletedAt).length,
    }));
  },

  // 업체 + 최초 관리자 계정을 함께 발급
  async create({ company, admin }) {
    const { db, user } = await session();
    if (user.role !== ROLES.SUPER) throw new ApiError('권한이 없습니다.', 'FORBIDDEN');
    if (!company.name?.trim()) throw new ApiError('업체명을 입력해 주세요.');
    if (!company.periodStart || !company.periodEnd || company.periodStart > company.periodEnd) {
      throw new ApiError('이용기간을 올바르게 입력해 주세요.');
    }
    const code = normalizeCode(db, company.code);
    const newCompany = {
      id: nextId(db, 'companies'),
      code,
      name: company.name.trim(),
      ceo: company.ceo || '',
      bizNo: company.bizNo || '',
      address: company.address || '',
      // 계약서 하단 업체 정보 (신화탄성 양식: 업태·종목·고객센터·휴대번호·빠른문의)
      ...Object.fromEntries(COMPANY_DOC_FIELDS.map((k) => [k, String(company[k] || '').trim().slice(0, 50)])),
      ...Object.fromEntries(HELP_FIELDS.map((k) => [k, String(company[k] || '').trim().slice(0, 200)])),
      ...Object.fromEntries(BANK_FIELDS.map((k) => [k, String(company[k] || '').trim().slice(0, 50)])), // 입금 계좌 (기능 bankAccount)
      brands: company.brands?.length ? company.brands : [company.name.trim()],
      ...(parseCategories(company.categories).length ? { categories: parseCategories(company.categories) } : {}),
      ...(company.features ? { features: parseFeatures(company.features) } : {}),
      periodStart: company.periodStart,
      periodEnd: company.periodEnd,
      active: true,
      contractSeq: 0,
      createdAt: nowIso(),
    };
    const adminUser = await buildUser(db, { ...admin, role: ROLES.ADMIN, companyId: newCompany.id, createdBy: user.id });
    db.companies.push(newCompany);
    db.users.push(adminUser);
    saveDb(db);
    return clone(newCompany);
  },

  // 업체 정보 수정 (운영자 — 이름·사용 기간·기능 스위치 등)
  async update(id, patch) {
    const { db, user } = await session();
    if (user.role !== ROLES.SUPER) throw new ApiError('권한이 없습니다.', 'FORBIDDEN');
    const c = db.companies.find((x) => x.id === id);
    if (!c) throw new ApiError('업체를 찾을 수 없습니다.', 'NOT_FOUND');
    if ('code' in patch) patch = { ...patch, code: normalizeCode(db, patch.code, c.id) };
    // 시공 구분: 운영자가 정한 순서 그대로 (비우면 기본 목록)
    if ('categories' in patch) patch = { ...patch, categories: parseCategories(patch.categories) };
    // 기능 스위치: 아는 기능 이름의 켜기/끄기만 저장
    if ('features' in patch) patch = { ...patch, features: parseFeatures(patch.features) };
    COMPANY_DOC_FIELDS.forEach((k) => {
      if (k in patch) patch = { ...patch, [k]: String(patch[k] || '').trim().slice(0, 50) };
    });
    HELP_FIELDS.forEach((k) => {
      if (k in patch) patch = { ...patch, [k]: String(patch[k] || '').trim().slice(0, 200) };
    });
    BANK_FIELDS.forEach((k) => {
      if (k in patch) patch = { ...patch, [k]: String(patch[k] || '').trim().slice(0, 50) };
    });
    const allowed = ['code', 'name', 'ceo', 'bizNo', 'address', ...COMPANY_DOC_FIELDS, ...HELP_FIELDS, ...BANK_FIELDS, 'brands', 'categories', 'features', 'periodStart', 'periodEnd', 'active'];
    allowed.forEach((k) => {
      if (k in patch) c[k] = patch[k];
    });
    if (c.periodStart > c.periodEnd) throw new ApiError('이용기간을 올바르게 입력해 주세요.');
    saveDb(db);
    return clone(c);
  },

  // ---------------- 계약조건 (운영자 전용) ----------------
  // 업체별 · 브랜드별 지금 계약서에 쓰이는 조건 (입력 안 했으면 예전 고정 조건 또는 기본 조건)
  async termsSettings() {
    const { db, user } = await session();
    if (user.role !== ROLES.SUPER) throw new ApiError('운영자만 볼 수 있습니다.', 'FORBIDDEN');
    return {
      categories: [...new Set(db.companies.flatMap((c) => companyCategories(c)))],
      companies: db.companies.map((c) => {
        const brands = c.brands?.length ? c.brands : Object.keys(c.contractTerms || {});
        return {
          id: c.id,
          name: c.name,
          code: c.code,
          brands: [...brands],
          terms: Object.fromEntries(brands.map((b) => [b, clone(brandTerms(c, b))])),
          saved: Object.fromEntries(brands.map((b) => [b, termsSource(c, b) === 'saved'])),
          source: Object.fromEntries(brands.map((b) => [b, termsSource(c, b)])),
        };
      }),
    };
  },

  // 도면 — 자주 쓰는 배치 (기능 drawingPresets): 업체 전체가 같이 씀 (예: 다운라이트 3×2, 거실 기본 세트)
  async drawingPresets() {
    const { db, user } = await authorize('contract.view');
    requireFeature(db, user, 'drawingPresets');
    const c = db.companies.find((x) => x.id === user.companyId);
    return c?.drawingPresets || [];
  },
  // 배치 저장 (같은 id 면 고침, 없으면 새로) → 전체 목록
  async saveDrawingPreset(preset = {}) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'drawingPresets');
    const c = db.companies.find((x) => x.id === user.companyId);
    if (!c) throw new ApiError('업체를 찾을 수 없습니다.', 'NOT_FOUND');
    const list = c.drawingPresets || [];
    const clean = { ...cleanPreset(preset), byName: user.name || '', updatedAt: nowIso() };
    const old = preset.id ? list.find((p) => p.id === Number(preset.id)) : null;
    if (old) Object.assign(old, clean);
    else {
      if (list.length >= PRESETS_MAX) throw new ApiError(`자주 쓰는 배치는 ${PRESETS_MAX}개까지 저장할 수 있습니다. 안 쓰는 것을 지워 주세요.`);
      list.push({ id: Math.max(0, ...list.map((p) => Number(p.id) || 0)) + 1, ...clean });
    }
    c.drawingPresets = list;
    saveDb(db);
    return list;
  },
  // 배치 지우기 → 전체 목록
  async removeDrawingPreset(id) {
    const { db, user } = await authorize('contract.edit');
    requireFeature(db, user, 'drawingPresets');
    const c = db.companies.find((x) => x.id === user.companyId);
    if (!c) throw new ApiError('업체를 찾을 수 없습니다.', 'NOT_FOUND');
    c.drawingPresets = (c.drawingPresets || []).filter((p) => p.id !== Number(id));
    saveDb(db);
    return c.drawingPresets;
  },

  // 회사 바로가기 링크 (기능 quickLinks): 상단 [🔗 바로가기]에 — 사내 도구(이슈 체커·매뉴얼·공유 폴더 등)
  //   [{ id, title, url, forEngineer, embed, htmlPath, htmlName }] 최대 30개, http(s) 주소만 / forEngineer: 기사모바일에도 보임
  //   embed·HTML 파일 (기능 toolEmbed): 프로그램 화면 안에서 열기 / 올린 HTML 파일(toolUpload)을 주소 대신
  async saveQuickLinks(list) {
    const { db, user } = await authorize('settings.manage');
    requireFeature(db, user, 'quickLinks');
    const c = db.companies.find((x) => x.id === user.companyId);
    if (!c) throw new ApiError('업체를 찾을 수 없습니다.', 'NOT_FOUND');
    const embedOn = hasFeature(c, 'toolEmbed');
    const before = c.quickLinks || [];
    // 올려도 되는 HTML 파일: 이미 쓰던 것 + 방금 올린 것 (다른 업체 파일 경로는 못 씀)
    const knownHtml = new Map([...(c.toolUploads || []), ...before.filter((l) => l.htmlPath)].map((x) => [x.htmlPath || x.path, x.htmlName || x.name]));
    let seq = Math.max(0, ...before.map((l) => Number(l.id) || 0));
    const rows = (Array.isArray(list) ? list : []).map((l) => {
      const htmlPath = embedOn && knownHtml.has(l?.htmlPath) ? l.htmlPath : '';
      return {
        id: before.some((b) => b.id && b.id === Number(l?.id)) ? Number(l.id) : 0,
        title: String(l?.title || '').trim().slice(0, 30),
        url: htmlPath ? '' : String(l?.url || '').trim().slice(0, 500),
        forEngineer: !!l?.forEngineer,
        ...(embedOn && (l?.embed || htmlPath) ? { embed: true } : {}),
        ...(htmlPath ? { htmlPath, htmlName: knownHtml.get(htmlPath) || 'tool.html' } : {}),
      };
    });
    if (rows.some((l) => l.url && !/^https?:\/\/\S+$/i.test(l.url))) throw new ApiError('주소는 http:// 또는 https:// 로 시작해야 합니다.');
    const clean = rows
      .filter((l) => l.url || l.htmlPath)
      .map((l) => ({ ...l, id: l.id || (seq += 1), title: l.title || (l.htmlName || l.url.replace(/^https?:\/\//i, '')).slice(0, 30) }));
    if (clean.length > 30) throw new ApiError('바로가기는 30개까지 넣을 수 있습니다.');
    c.quickLinks = clean;
    c.toolUploads = [];
    saveDb(db);
    // 빠진 HTML 파일은 저장소에서도 지움
    const keep = new Set(clean.map((l) => l.htmlPath).filter(Boolean));
    const drop = [...knownHtml.keys()].filter((p) => p && !keep.has(p));
    const s = fileStore();
    if (drop.length && s && s.configured()) await s.remove(drop).catch(() => {});
    return clean;
  },

  // AS 보증기간 (기능 asWarranty): { categories: { 구분: 개월 }, products: { 상품번호: 개월 } } — 0·빈칸은 저장 안 함 (계산은 utils/warranty.js)
  async saveWarranty({ categories = {}, products: byProduct = {} } = {}) {
    const { db, user } = await authorize('settings.manage');
    requireFeature(db, user, 'asWarranty');
    const c = companyOf(db, user);
    const known = new Set(companyCategories(c));
    const mine = new Set(db.products.filter((p) => p.companyId === user.companyId).map((p) => String(p.id)));
    const clean = (map, ok) =>
      Object.fromEntries(
        Object.entries(map || {}).flatMap(([k, v]) => {
          const n = Number(v) || 0;
          if (v !== '' && v !== null && v !== undefined && (!Number.isInteger(Number(v)) || n < 0 || n > WARRANTY_MAX)) throw new ApiError(`보증기간은 ${WARRANTY_MAX}개월(${WARRANTY_MAX / 12}년)까지 넣을 수 있습니다.`);
          return n && ok.has(k) ? [[k, n]] : [];
        }),
      );
    c.warranty = { categories: clean(categories, known), products: clean(byProduct, mine) };
    saveDb(db);
    return clone(c.warranty);
  },

  // 사내 도구 HTML 파일 올릴 자리 (기능 toolEmbed) → { path, uploadUrl } — 화면이 저장소로 직접 올린 뒤 바로가기 줄에 넣고 [저장]
  async toolUpload({ name, size } = {}) {
    const { db, user } = await authorize('settings.manage');
    requireFeature(db, user, 'quickLinks');
    requireFeature(db, user, 'toolEmbed');
    const s = fileStore();
    if (!s || !s.configured()) throw new ApiError('파일 저장소가 연결되어 있지 않아 HTML 파일을 올릴 수 없습니다. 주소(https://…)로 넣어 주세요.');
    const fileName = String(name || '').trim().replace(/[\\/]/g, '_').slice(0, 100);
    if (!/\.html?$/i.test(fileName)) throw new ApiError('HTML 파일(.html)만 올릴 수 있습니다.');
    const bytes = Number(size) || 0;
    if (bytes <= 0 || bytes > TOOL_HTML_MAX_MB * 1024 * 1024) throw new ApiError(`HTML 파일은 ${TOOL_HTML_MAX_MB}MB 까지 올릴 수 있습니다. 큰 그림은 원드라이브 등에 두고 주소로 연결해 주세요.`);
    const c = db.companies.find((x) => x.id === user.companyId);
    const path = `tools/${c.id}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.html`;
    c.toolUploads = [...(c.toolUploads || []).slice(-19), { path, name: fileName, at: nowIso() }];
    const uploadUrl = await s.uploadUrl(path);
    saveDb(db);
    return { path, uploadUrl };
  },

  // 사내 도구 HTML 내용 받을 주소 (기능 toolEmbed) — 기사는 '기사에게도' 링크만
  async toolHtml(id) {
    const { db, user } = await session();
    requireFeature(db, user, 'quickLinks');
    requireFeature(db, user, 'toolEmbed');
    const c = companyOf(db, user);
    const l = (c?.quickLinks || []).find((x) => x.id === Number(id) && x.htmlPath);
    if (!l || (user.role === ROLES.ENGINEER && !l.forEngineer)) throw new ApiError('도구를 찾을 수 없습니다.', 'NOT_FOUND');
    const s = fileStore();
    if (!s || !s.configured()) throw new ApiError('파일 저장소가 연결되어 있지 않습니다.');
    const urls = await s.downloadUrls([{ path: l.htmlPath, name: l.htmlName }]);
    return { url: urls[l.htmlPath] || '' };
  },

  // 브랜드 계약조건 저장. terms = 묶음 목록 ('[구분]' 첫 줄 + 항목들 / 구분 없는 묶음 = 중요 조항). 빈 목록이면 기본 조건으로
  async saveContractTerms({ companyId, brand, terms } = {}) {
    const { db, user } = await session();
    if (user.role !== ROLES.SUPER) throw new ApiError('운영자만 바꿀 수 있습니다.', 'FORBIDDEN');
    const c = db.companies.find((x) => x.id === Number(companyId));
    if (!c) throw new ApiError('업체를 선택해 주세요.');
    const b = String(brand || '').trim();
    if (!b || (c.brands?.length && !c.brands.includes(b))) throw new ApiError('이 업체의 브랜드가 아닙니다.');
    if (!Array.isArray(terms)) throw new ApiError('계약 조건 형식이 올바르지 않습니다.');
    const clean = terms.map((t) => String(t ?? '').replace(/\r\n?/g, '\n').trim()).filter(Boolean);
    if (clean.length > 30) throw new ApiError('조건 묶음은 30개까지 넣을 수 있습니다.');
    if (clean.some((t) => t.length > 5000)) throw new ApiError('한 묶음은 5,000자까지 넣을 수 있습니다.');
    c.contractTerms = { ...(c.contractTerms || {}), [b]: clean };
    if (!clean.length) delete c.contractTerms[b];
    saveDb(db);
    return clone(brandTerms(c, b));
  },
};

// ============================================================
// 계정 (운영자: 업체 관리자 / 관리자: 실장)   GET/POST/PATCH /api/users
// ============================================================

// 새 계정 모양 만들기 (아이디·비밀번호 검사 + 비밀번호 암호화)
async function buildUser(db, data) {
  const loginId = (data.loginId || '').trim();
  if (!/^[a-zA-Z0-9_.-]{3,20}$/.test(loginId)) throw new ApiError('아이디는 영문/숫자 3~20자로 입력해 주세요.');
  if (isLoginIdTaken(db, loginId, { kind: 'user' })) throw new ApiError('이미 사용 중인 아이디입니다.');
  if (!data.name?.trim()) throw new ApiError('이름을 입력해 주세요.');
  validatePassword(data.password);
  return {
    id: nextId(db, 'users'),
    loginId,
    passwordHash: await hashPassword(data.password),
    name: data.name.trim(),
    phone: data.phone ? formatPhone(data.phone) : '',
    role: data.role,
    companyId: data.companyId,
    permissions: data.role === ROLES.MANAGER ? data.permissions || [] : [],
    dataScope: data.dataScope || DATA_SCOPES.ALL,
    teamId: data.teamId ? Number(data.teamId) : null,
    department: DEPARTMENTS.includes(data.department) ? data.department : '',
    position: data.position || '',
    active: true,
    createdBy: data.createdBy,
    createdAt: nowIso(),
    lastLoginAt: null,
  };
}

// 요청자가 대상 계정을 관리할 수 있는지
function assertCanManage(actor, target) {
  if (actor.role === ROLES.SUPER && target.role === ROLES.ADMIN) return;
  if (actor.role === ROLES.ADMIN && target.role === ROLES.MANAGER && target.companyId === actor.companyId) return;
  throw new ApiError('해당 계정을 관리할 권한이 없습니다.', 'FORBIDDEN');
}

// 관리자는 본인이 가진 권한 범위 안에서만 위임 가능
function sanitizePermissions(actor, permissions = []) {
  const own = permissionsOf(actor);
  return permissions.filter((p) => ALL_PERMISSION_KEYS.includes(p) && own.includes(p));
}

export const users = {
  // 계정 목록 (운영자: 업체 관리자들 / 업체 관리자: 우리 업체 계정들)
  async list() {
    const { db, user } = await session();
    if (user.role === ROLES.SUPER) return db.users.filter((u) => u.role === ROLES.ADMIN).map(publicUser);
    if (user.role === ROLES.ADMIN) {
      return db.users.filter((u) => u.companyId === user.companyId && u.role === ROLES.MANAGER).map(publicUser);
    }
    throw new ApiError('권한이 없습니다.', 'FORBIDDEN');
  },

  // 운영자 → 기존 업체에 관리자 추가 / 관리자 → 실장 생성
  async create(data) {
    const { db, user } = await session();
    let newUser;
    if (user.role === ROLES.SUPER) {
      if (!db.companies.some((c) => c.id === Number(data.companyId))) throw new ApiError('업체를 선택해 주세요.');
      newUser = await buildUser(db, { ...data, companyId: Number(data.companyId), role: ROLES.ADMIN, createdBy: user.id });
    } else if (user.role === ROLES.ADMIN) {
      // 비밀번호를 비워 두면 (기능 easyLogin) 아무도 모르는 값으로 두고, 초대 링크로 본인이 정함
      const noPw = !data.password && hasFeature(db.companies.find((c) => c.id === user.companyId), 'easyLogin');
      newUser = await buildUser(db, {
        ...data,
        ...(noPw ? { password: newInviteToken() } : {}),
        role: ROLES.MANAGER,
        companyId: user.companyId,
        permissions: sanitizePermissions(user, data.permissions),
        dataScope: data.dataScope === DATA_SCOPES.OWN ? DATA_SCOPES.OWN : DATA_SCOPES.ALL,
        createdBy: user.id,
      });
    } else {
      throw new ApiError('권한이 없습니다.', 'FORBIDDEN');
    }
    db.users.push(newUser);
    saveDb(db);
    return publicUser(newUser);
  },

  // 계정 수정 (이름·권한·비밀번호 다시 정하기 등)
  async update(id, patch) {
    const { db, user } = await session();
    const target = db.users.find((u) => u.id === id);
    if (!target) throw new ApiError('계정을 찾을 수 없습니다.', 'NOT_FOUND');
    assertCanManage(user, target);
    if ('name' in patch) {
      if (!patch.name.trim()) throw new ApiError('이름을 입력해 주세요.');
      target.name = patch.name.trim();
    }
    if ('phone' in patch) target.phone = formatPhone(patch.phone);
    if ('active' in patch) target.active = !!patch.active;
    if ('teamId' in patch) target.teamId = patch.teamId ? Number(patch.teamId) : null;
    if ('position' in patch) target.position = patch.position || '';
    if ('department' in patch) target.department = DEPARTMENTS.includes(patch.department) ? patch.department : '';
    if (target.role === ROLES.MANAGER) {
      if ('permissions' in patch) target.permissions = sanitizePermissions(user, patch.permissions);
      if ('dataScope' in patch) target.dataScope = patch.dataScope === DATA_SCOPES.OWN ? DATA_SCOPES.OWN : DATA_SCOPES.ALL;
    }
    if (patch.password) {
      validatePassword(patch.password);
      target.passwordHash = await hashPassword(patch.password);
    }
    saveDb(db);
    return publicUser(target);
  },

  // 초대 링크 만들기 (기능 easyLogin): 관리자 → 실장·자재 담당 계정 / 운영자 → 업체 관리자 — 예전 링크는 못 쓰게 됨
  async invite(id) {
    const { db, user } = await session();
    const target = db.users.find((u) => u.id === Number(id));
    if (!target) throw new ApiError('계정을 찾을 수 없습니다.', 'NOT_FOUND');
    assertCanManage(user, target);
    const company = db.companies.find((c) => c.id === target.companyId);
    if (!company || !hasFeature(company, 'easyLogin')) throw new ApiError('초대 링크 기능이 꺼져 있습니다.', 'FORBIDDEN');
    const out = makeInvite(target, user);
    saveDb(db);
    return { ...out, companyCode: company.code, app: appKindOf(company, target, 'user'), name: target.name, loginId: target.loginId };
  },

  // 담당자(작성자) 선택 목록용 — 같은 업체의 관리자/실장 이름
  async staffOptions() {
    const { db, user } = await session();
    return db.users
      .filter((u) => u.companyId === user.companyId && u.role !== ROLES.SUPER)
      .map((u) => ({ id: u.id, name: u.name, role: u.role }));
  },
};

// ============================================================
// 기초코드 (설정 메뉴): 시공기사 / 팀 / 상품 / 아파트
//   GET/POST/PATCH/DELETE /api/{engineers|teams|products|apartments}
//   조회는 업체 내 모든 계정 가능(계약 등록 화면에서 사용), 변경은 settings.manage 권한
// ============================================================

// 기사·팀·상품·아파트 같은 기본 목록 공통 틀 (목록·저장·삭제)
function masterTable(table, { normalize, sort, beforeRemove, present = (r) => r }) {
  return {
    async list({ includeInactive = false } = {}) {
      const { db, user } = await session();
      return clone(
        db[table]
          .filter((r) => r.companyId === user.companyId)
          .filter((r) => includeInactive || (r.active !== false && r.visible !== false))
          .sort(sort || ((a, b) => a.id - b.id)) // 번호순 (등록 순서)
          .map(present),
      );
    },

    async save(data) {
      const { db, user } = await authorize('settings.manage');
      const fields = await normalize(data, db, user);
      let row;
      if (data.id) {
        row = db[table].find((r) => r.id === data.id && r.companyId === user.companyId);
        if (!row) throw new ApiError('항목을 찾을 수 없습니다.', 'NOT_FOUND');
        Object.assign(row, fields, { updatedAt: nowIso() });
      } else {
        row = { id: nextId(db, table), companyId: user.companyId, createdAt: nowIso(), ...fields };
        db[table].push(row);
      }
      saveDb(db);
      return clone(present(row));
    },

    async remove(id) {
      const { db, user } = await authorize('settings.manage');
      const row = db[table].find((r) => r.id === id && r.companyId === user.companyId);
      if (!row) return;
      if (beforeRemove && beforeRemove(db, row) === false) {
        saveDb(db);
        return;
      }
      db[table] = db[table].filter((r) => r !== row);
      saveDb(db);
    },
  };
}

// 예전 기사 데이터는 담당시공이 하나(category)뿐이라, 없으면 그것으로 채움
const categoriesOf = (e) => (Array.isArray(e.categories) ? e.categories : CATEGORIES.filter((c) => c === e.category));

// 꼭 넣어야 하는 칸 검사 (비었으면 오류)
const required = (v, msg) => {
  if (!String(v ?? '').trim()) throw new ApiError(msg);
  return String(v).trim();
};

export const engineers = masterTable('engineers', {
  // 비밀번호 해시는 내려주지 않음
  // 초대 링크 값(invite.token)도 내려주지 않음 — 보낸 때(invitedAt)만 (기능 easyLogin)
  present: ({ passwordHash, invite, ...rest }) => ({ ...rest, categories: categoriesOf(rest), hasPassword: !!passwordHash, ...(invite?.token ? { invitedAt: invite.at } : {}) }),
  normalize: async (d, db, user) => {
    const loginId = (d.loginId || '').trim();
    const existing = d.id ? db.engineers.find((e) => e.id === d.id) : null;
    if (existing?.loginId && loginId !== existing.loginId && user.role !== ROLES.ADMIN) {
      throw new ApiError('기사 아이디는 업체 관리자만 바꿀 수 있습니다.', 'FORBIDDEN');
    }
    if (loginId) {
      if (!/^[a-zA-Z0-9_.-]{3,20}$/.test(loginId)) throw new ApiError('기사 아이디는 영문/숫자 3~20자로 입력해 주세요.');
      if (isLoginIdTaken(db, loginId, { kind: 'engineer', exceptEngineerId: d.id })) throw new ApiError('이미 사용 중인 기사 아이디입니다.');
    }
    let passwordHash = existing?.passwordHash || null;
    if (d.password) {
      validatePassword(d.password);
      passwordHash = await hashPassword(d.password);
    }
    if (!loginId) passwordHash = null; // 아이디가 없으면 기사모바일 로그인 불가
    const teamId = db.teams.some((t) => t.id === Number(d.teamId) && t.companyId === user.companyId && t.kind === '시공팀')
      ? Number(d.teamId)
      : null;
    const coCats = companyCategories(db.companies.find((c) => c.id === user.companyId));
    const categories = Array.isArray(d.categories)
      ? coCats.filter((c) => d.categories.includes(c)) // 업체 구분 순서대로
      : categoriesOf({ category: d.category });
    return {
      name: required(d.name, '기사 이름을 입력해 주세요.'),
      // 담당시공 여러 개 가능. category 는 목록·선택창 표시용 (예: "줄눈·청소")
      categories,
      category: categories.join('·') || '기타',
      phone: required(formatPhone(d.phone), '연락처를 입력해 주세요.'),
      loginId, // '기사모바일' 로그인용
      passwordHash,
      teamId,
      email: d.email || '',
      // 주소: 기사와 시공 현장 사이 거리 확인용 (우편번호 검색으로 입력)
      zipcode: String(d.zipcode || '').trim(),
      address: String(d.address || '').trim(),
      addressDetail: String(d.addressDetail || '').trim(),
      memo: d.memo || '',
      // 기사 프로필 (배정할 때 참고): 거주 지역 · 이동·시공 가능 범위 · 전문 분야 · 장점·유의사항
      region: String(d.region || '').trim().slice(0, 50),
      serviceArea: String(d.serviceArea || '').trim().slice(0, 100),
      specialty: String(d.specialty || '').trim().slice(0, 100),
      strengths: String(d.strengths || '').trim().slice(0, 500),
      active: d.active !== false,
    };
  },
  // 계약에 배정된 적 있는 기사는 기록 보존을 위해 삭제 대신 비활성화
  beforeRemove: (db, row) => {
    const used = db.contracts.some((c) => c.schedules.some((s) => s.engineerId === row.id));
    if (used) {
      row.active = false;
      return false;
    }
    return true;
  },
});

// 기사 초대 링크 만들기 (기능 easyLogin) — 아이디가 없는 기사는 링크에서 아이디도 정함
engineers.invite = async (id) => {
  const { db, user } = await authorize('settings.manage');
  requireFeature(db, user, 'easyLogin');
  const target = db.engineers.find((e) => e.id === Number(id) && e.companyId === user.companyId);
  if (!target) throw new ApiError('기사를 찾을 수 없습니다.', 'NOT_FOUND');
  if (target.active === false) throw new ApiError('사용 중지된 기사입니다. 먼저 사용으로 바꿔 주세요.');
  const company = db.companies.find((c) => c.id === user.companyId);
  const out = makeInvite(target, user);
  saveDb(db);
  return { ...out, companyCode: company.code, app: 'engineer', name: target.name, loginId: target.loginId || '' };
};

const teamTable = masterTable('teams', {
  normalize: (d) => ({
    name: required(d.name, '팀 이름을 입력해 주세요.'),
    kind: d.kind === '시공팀' ? '시공팀' : '부서', // 시공팀은 계약서 '팀배정'에 사용
    description: d.description || '',
    color: /^#[0-9a-f]{6}$/i.test(String(d.color || '')) ? String(d.color).toLowerCase() : '', // 일정 달력 팀 색 (기능 scheduleBoard, 비우면 자동)
  }),
  beforeRemove: (db, row) => {
    const used = db.contracts.some((c) => c.schedules.some((s) => s.assignType === 'team' && s.teamId === row.id));
    if (used) throw new ApiError('계약에 배정된 적이 있는 시공팀은 삭제할 수 없습니다.');
    db.users.forEach((u) => {
      if (u.teamId === row.id) u.teamId = null;
    });
    db.engineers.forEach((e) => {
      if (e.teamId === row.id) e.teamId = null;
    });
    return true;
  },
});

// 팀관리: 기본 목록·저장·삭제 + [목수팀·전선팀·조명팀 넣기] (조명업체 아르떼 — 이미 있는 이름은 건너뜀)
export const teams = {
  ...teamTable,
  async addLightingTeams() {
    const { db, user } = await authorize('settings.manage');
    const have = new Set(db.teams.filter((t) => t.companyId === user.companyId).map((t) => t.name.replace(/\s+/g, '')));
    const added = LIGHTING_TEAMS.filter((t) => !have.has(t.name));
    added.forEach((t) => db.teams.push({ id: nextId(db, 'teams'), companyId: user.companyId, createdAt: nowIso(), name: t.name, kind: '시공팀', description: t.description }));
    saveDb(db);
    return { added: added.map((t) => t.name) };
  },
};

const productTable = masterTable('products', {
  // 상품을 지우면 제품 사진도 함께 (사진 표에 남지 않게)
  beforeRemove: (db, row) => {
    db.paymentReceipts = (db.paymentReceipts || []).filter((r) => !(((r.kind === 'productPhoto' && r.productId === row.id) || (r.kind === 'iconImage' && r.infoType === `p${row.id}`)) && r.companyId === row.companyId));
    const co = db.companies.find((x) => x.id === row.companyId);
    if (co?.drawingInfo?.[`p${row.id}`]) {
      const { [`p${row.id}`]: _gone, ...rest } = co.drawingInfo; // eslint-disable-line no-unused-vars
      co.drawingInfo = rest; // 올린 아이콘 이미지 표시도
    }
  },
  normalize: (d) => ({
    name: required(d.name, '상품명을 입력해 주세요.'),
    kind: d.kind || '패키지',
    category: d.category || '기타',
    detail: d.detail || '',
    freeDetail: d.freeDetail || '', // 무료시공내역
    price: Math.max(0, Number(d.price) || 0),
    contractPrice: Math.max(0, Math.round(Number(d.contractPrice) || 0)),
    drawingIcon: ICON_TYPES.includes(d.drawingIcon) ? d.drawingIcon : '', // 도면 아이콘 종류 (기능 drawingTools, 비우면 직접 고름)
    drawingColor: isHexColor(d.drawingColor) ? String(d.drawingColor).toLowerCase() : '', // 도면 아이콘 색 (예: 세트 상품은 빨강) // 도급가: 기사에게 주는 금액 (기사 정산, 기능 engineerSettle)
    warranty: String(d.warranty || '').trim().slice(0, 30), // 품질보증 A/S 기간 (신화탄성 양식 계약서, 비우면 '')
    spec: String(d.spec || '').trim().slice(0, 500), // 제품 사양 (고객 도면에서 아이콘을 누르면 보임)
    special: !!d.special, // 특이 자재 (실링팬·식탁등 등) — 이 상품이 든 계약은 특이 자재 달력에 (기능 materialCalendar)
    visible: d.visible !== false,
  }),
});

// 상품: 기본 목록·저장·삭제 + 제품 사진 (고객 도면에서 아이콘을 누르면 사진·사양)
//   사진은 사진 표(paymentReceipts)에 kind 'productPhoto', productId 로 (사진 저장소를 켜면 저장소로), 상품에는 hasPhoto 만
export const products = {
  ...productTable,
  // 여러 상품의 도면 아이콘을 한 번에 (기능 productIconBulk) — icon: 종류 | '' (자동) | undefined (그대로), color: '#rrggbb' | '' (기본 색) | undefined → { changed }
  async setIcons(ids, { icon, color } = {}) {
    const { db, user } = await authorize('settings.manage');
    requireFeature(db, user, 'productIconBulk');
    if (icon !== undefined && icon !== '' && !ICON_TYPES.includes(icon)) throw new ApiError('아이콘 종류를 확인해 주세요.');
    if (color !== undefined && color !== '' && !isHexColor(color)) throw new ApiError('색을 확인해 주세요.');
    const want = new Set([].concat(ids || []).map(Number));
    const rows = db.products.filter((p) => p.companyId === user.companyId && want.has(p.id));
    if (!rows.length) throw new ApiError('바꿀 상품을 골라 주세요.');
    rows.forEach((p) => {
      if (icon !== undefined) p.drawingIcon = icon;
      if (color !== undefined) p.drawingColor = String(color).toLowerCase();
      p.updatedAt = nowIso();
    });
    saveDb(db);
    return { changed: rows.length };
  },
  // 상품 사진 보기
  async photo(id) {
    const { db, user } = await session();
    const row = (db.paymentReceipts || []).find((r) => r.kind === 'productPhoto' && r.productId === Number(id) && r.companyId === user.companyId);
    return { image: row?.image || '' };
  },
  // 상품 사진 저장 (빈 값이면 지우기)
  async setPhoto(id, image) {
    const { db, user } = await authorize('settings.manage');
    const p = db.products.find((x) => x.id === Number(id) && x.companyId === user.companyId);
    if (!p) throw new ApiError('상품을 찾을 수 없습니다.', 'NOT_FOUND');
    if (image && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(image)) || image.length > 3 * 1024 * 1024)) {
      throw new ApiError('사진 파일(jpg, png)만, 3MB 이하로 올려 주세요.');
    }
    db.paymentReceipts = (db.paymentReceipts || []).filter((r) => !(r.kind === 'productPhoto' && r.productId === p.id && r.companyId === user.companyId));
    if (image) db.paymentReceipts.push({ id: nextId(db, 'paymentReceipts'), companyId: user.companyId, contractId: 0, paymentId: null, kind: 'productPhoto', productId: p.id, image, createdAt: nowIso() });
    p.hasPhoto = !!image;
    saveDb(db);
    return { hasPhoto: p.hasPhoto };
  },
};

// 우리 업체 아파트 찾기 (없으면 오류)
const findApt = (db, user, id) => {
  const a = db.apartments.find((x) => x.id === Number(id) && x.companyId === user.companyId);
  if (!a) throw new ApiError('아파트를 찾을 수 없습니다.', 'NOT_FOUND');
  return a;
};

const apartmentsBase = masterTable('apartments', {
  // 아파트를 지우면 타입별 기본 도면 그림도 지움
  beforeRemove: (db, row) => {
    if ((row.types || []).length) db.paymentReceipts = (db.paymentReceipts || []).filter((r) => !(r.kind === APT_PLAN_KIND && r.contractId === aptPlanCid(row.id)));
  },
  normalize: (d, db, user) => {
    const row = { sido: String(d.sido || '').trim(), sigungu: String(d.sigungu || '').trim(), name: required(d.name, '아파트명을 입력해 주세요.') };
    const dup = db.apartments.find(
      (a) => a.companyId === user.companyId && a.id !== d.id && a.name.trim() === row.name && (a.sido || '') === row.sido && (a.sigungu || '') === row.sigungu,
    );
    if (dup) throw new ApiError('같은 지역에 같은 이름의 아파트가 이미 등록되어 있습니다.');
    return row;
  },
});

export const apartments = {
  ...apartmentsBase,
  // 아파트 타입·타입별 기본 도면 (기능 aptTypePlans) — 타입 목록 저장 (빠진 타입의 도면은 지움)
  async saveTypes(id, types = []) {
    const { db, user } = await authorize('settings.manage');
    requireFeature(db, user, 'aptTypePlans');
    const apt = findApt(db, user, id);
    const out = saveAptTypes(db, apt, types);
    saveDb(db);
    return out;
  },
  // 아파트 타입에 기본 도면 추가
  async addPlan(id, typeId, data = {}) {
    const { db, user } = await authorize('settings.manage');
    requireFeature(db, user, 'aptTypePlans');
    const p = addAptPlan(db, user, findApt(db, user, id), typeId, data);
    saveDb(db);
    return p;
  },
  // 기본 도면 이름 바꾸기
  async renamePlan(id, typeId, planId, name) {
    const { db, user } = await authorize('settings.manage');
    requireFeature(db, user, 'aptTypePlans');
    const p = renameAptPlan(findApt(db, user, id), typeId, planId, name);
    saveDb(db);
    return p;
  },
  // 기본 도면 지우기
  async removePlan(id, typeId, planId) {
    const { db, user } = await authorize('settings.manage');
    requireFeature(db, user, 'aptTypePlans');
    removeAptPlan(db, findApt(db, user, id), typeId, planId);
    saveDb(db);
    return { ok: true };
  },
  // 기본 도면 그림 (미리보기) — 계약을 볼 수 있는 직원이면
  async planImages(id, typeId, planIds) {
    const { db, user } = await authorize('contract.view');
    requireFeature(db, user, 'aptTypePlans');
    return aptPlanImages(db, findApt(db, user, id), typeId, planIds);
  },
  // 계약에 적힌 현장 이름 중 아파트관리에 없는 것을 한 번에 등록 (지역은 나중에 지정)
  async fromContracts() {
    const { db, user } = await authorize('settings.manage');
    const have = new Set(db.apartments.filter((a) => a.companyId === user.companyId).map((a) => a.name.replace(/\s+/g, '')));
    const names = [...new Set(db.contracts.filter((c) => c.companyId === user.companyId && !c.deletedAt).map((c) => String(c.aptName || '').trim()))]
      .filter((n) => n && !n.startsWith('(') && !have.has(n.replace(/\s+/g, '')))
      .sort((a, b) => a.localeCompare(b, 'ko'));
    names.forEach((name) => {
      db.apartments.push({ id: nextId(db, 'apartments'), companyId: user.companyId, sido: '', sigungu: '', name, createdAt: nowIso() });
    });
    saveDb(db);
    return { created: names.length };
  },

  // 아파트 일괄 등록 (예전 프로그램 아파트 목록: 시도, 시군구, 아파트명) — 업체 관리자만
  //   같은 이름(띄어쓰기 무시)이 이미 있으면: 지역이 비어 있으면 지역만 채우고, 아니면 건너뜀
  async importMany(rows = []) {
    const { db, user } = await authorize('settings.manage');
    if (user.role !== ROLES.ADMIN) throw new ApiError('데이터 가져오기는 업체 관리자만 할 수 있습니다.', 'FORBIDDEN');
    const result = { created: 0, updated: 0, skipped: 0 };
    const key = (n) => String(n || '').replace(/\s+/g, '');
    for (const row of rows.slice(0, 500)) {
      const name = String(row.name || '').trim();
      if (!name) continue;
      const sido = String(row.sido || '').trim();
      const sigungu = String(row.sigungu || '').trim();
      const same = db.apartments.filter((a) => a.companyId === user.companyId && key(a.name) === key(name));
      const blank = same.find((a) => !a.sido && !a.sigungu);
      if (same.some((a) => (a.sido || '') === sido && (a.sigungu || '') === sigungu)) result.skipped += 1;
      else if (blank && (sido || sigungu)) {
        Object.assign(blank, { sido, sigungu, updatedAt: nowIso() });
        result.updated += 1;
      } else if (same.length && !sido && !sigungu) result.skipped += 1;
      else {
        db.apartments.push({ id: nextId(db, 'apartments'), companyId: user.companyId, sido, sigungu, name, createdAt: nowIso() });
        result.created += 1;
      }
    }
    saveDb(db);
    return result;
  },
};

// ============================================================
// 매입·매출 (통계정보 > 매입·매출관리): 쓴 비용(매입: 자재·인건비·박람회비 등)과 계약 밖의 수입(매출)을
//   날짜별로 적어 두고 통계에서 계약 매출과 함께 비교. kind: '매입' | '매출' (예전 자료는 없음 = 매입)
//   조회·등록·수정·삭제 모두 purchase.manage 권한 + 업체 기능 purchases (운영자가 켬)
// ============================================================
function findPurchase(db, user, id) {
  const row = db.purchases.find((r) => r.id === Number(id) && r.companyId === user.companyId);
  if (!row) throw new ApiError('매입 내역을 찾을 수 없습니다.', 'NOT_FOUND');
  return row;
}

export const purchases = {
  // 매입·매출 목록 (기간)
  async list({ from = '', to = '' } = {}) {
    const { db, user } = await authorize('purchase.manage');
    requireFeature(db, user, 'purchases');
    return clone(
      db.purchases
        .filter((r) => r.companyId === user.companyId && (!from || r.date >= from) && (!to || r.date <= to))
        .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id), // 최근 날짜부터
    );
  },

  // stockItemId·stockQty: 재고 품목을 고르면 그 수량만큼 재고에 '입고'도 함께 기록 (재고 권한이 있을 때만)
  async save(d = {}) {
    const { db, user } = await authorize('purchase.manage');
    requireFeature(db, user, 'purchases');
    const date = String(d.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError('날짜를 입력해 주세요.');
    const amount = Math.round(Number(String(d.amount ?? '').replace(/,/g, '')));
    if (!Number.isFinite(amount) || amount <= 0) throw new ApiError('금액을 1원 이상으로 입력해 주세요.');
    const kind = d.kind === '매출' ? '매출' : '매입';
    const fields = {
      kind,
      date,
      category: purchaseCategories(companyOf(db, user)).includes(d.category) ? d.category : '공통',
      vendor: String(d.vendor || '').trim(), // 거래처
      item: required(d.item, '내용(품목)을 입력해 주세요.'),
      amount,
      memo: String(d.memo || '').trim(),
    };
    let row;
    if (d.id) {
      row = findPurchase(db, user, d.id);
      Object.assign(row, fields, { updatedAt: nowIso() });
    } else {
      row = { id: nextId(db, 'purchases'), companyId: user.companyId, ...fields, createdBy: user.id, createdAt: nowIso() };
      db.purchases.push(row);
    }
    // 재고 입고 연결은 매입만 (매출로 바꾸면 연결된 입고도 지움)
    if (can(user, 'stock.manage') && hasFeature(companyOf(db, user), 'stocks')) linkPurchaseStock(db, user, row, kind === '매입' ? d : {});
    else if (kind === '매출' && row.stockItemId) linkPurchaseStock(db, user, row, {});
    saveDb(db);
    return clone(row);
  },

  // 매입·매출 한 건 지우기 (재고에 넣은 것도 빼기)
  async remove(id) {
    const { db, user } = await authorize('purchase.manage');
    requireFeature(db, user, 'purchases');
    const row = findPurchase(db, user, id);
    if (row.stockItemId) unlinkPurchaseStock(db, user, row);
    db.purchases = db.purchases.filter((r) => r !== row);
    saveDb(db);
  },
};

// ============================================================
// 재고 (통계정보 > 재고체크): 페인트·자재 품목별 입고 / 사용 / 실사(실제 남은 수량 확인)
//   품목 한 줄에 입출고 기록(moves)을 함께 저장. 현재고 = 기록을 날짜순으로 계산
//   (입고 +, 사용 −, 실사 = 그 수량으로 맞춤)  /  stock.manage 권한 + 업체 기능 stocks (운영자가 켬)
// ============================================================
export const STOCK_MOVE_TYPES = ['입고', '사용', '실사'];

// 수량 칸 검사 (소수 둘째 자리까지, 0 이상)
const qtyOf = (v, msg) => {
  const n = Math.round(Number(String(v ?? '').replace(/,/g, '')) * 100) / 100; // 소수 둘째 자리까지 (예: 0.5통)
  if (!Number.isFinite(n) || n < 0) throw new ApiError(msg);
  return n;
};

// 재고 수량 계산: 날짜 순으로 입고는 더하고 출고는 빼고, 실사는 그 수로 맞춤
export function stockQty(item) {
  return [...(item.moves || [])]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .reduce((q, m) => (m.type === '실사' ? m.qty : m.type === '입고' ? q + m.qty : q - m.qty), 0);
}

// 화면용 재고 모양 (지금 수량 포함)
const presentStock = (item) => ({ ...item, qty: Math.round(stockQty(item) * 100) / 100 });

// 우리 업체 재고 품목 찾기 (없으면 오류)
function findStock(db, user, id) {
  const item = db.stocks.find((r) => r.id === Number(id) && r.companyId === user.companyId);
  if (!item) throw new ApiError('재고 품목을 찾을 수 없습니다.', 'NOT_FOUND');
  item.moves = item.moves || [];
  return item;
}

// 주문한 자재가 들어옴 (기능 stockOrder): 주문함 수량에서 뺌, 다 들어오면 표시 지움
function arrived(item, qty) {
  if (!item.ordered) return;
  const left = Math.round((item.ordered.qty - qty) * 100) / 100;
  if (left > 0) item.ordered = { ...item.ordered, qty: left };
  else delete item.ordered;
}

// 매입을 재고에서 빼기 (입고 기록 지우기)
function unlinkPurchaseStock(db, user, purchase) {
  const item = db.stocks.find((r) => r.id === purchase.stockItemId && r.companyId === user.companyId);
  if (item) item.moves = (item.moves || []).filter((m) => m.purchaseId !== purchase.id);
}

// 매입을 재고 품목에 입고로 넣기 (다른 품목이었으면 먼저 빼기)
function linkPurchaseStock(db, user, purchase, d) {
  const itemId = Number(d.stockItemId) || null;
  if (purchase.stockItemId) unlinkPurchaseStock(db, user, purchase);
  if (!itemId) {
    delete purchase.stockItemId;
    delete purchase.stockQty;
    return;
  }
  const first = !purchase.stockItemId; // 매입을 고칠 때는 주문 수량을 두 번 빼지 않음
  const item = findStock(db, user, itemId);
  const qty = qtyOf(d.stockQty, '입고 수량을 입력해 주세요.');
  if (!qty) throw new ApiError('입고 수량을 입력해 주세요.');
  if (first) arrived(item, qty);
  item.moves.push({ id: nextId(db, 'stockMoves'), date: purchase.date, type: '입고', qty, memo: `매입: ${purchase.item}`, purchaseId: purchase.id, by: user.id, at: nowIso() });
  item.updatedAt = nowIso();
  Object.assign(purchase, { stockItemId: item.id, stockQty: qty });
}

export const stocks = {
  // 재고 품목 목록
  async list({ includeInactive = false } = {}) {
    const { db, user } = await authorize('stock.manage');
    requireFeature(db, user, 'stocks');
    return clone(
      db.stocks
        .filter((r) => r.companyId === user.companyId && (includeInactive || r.active !== false))
        .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
        .map(presentStock),
    );
  },

  // 재고 품목 등록·수정
  async saveItem(d = {}) {
    const { db, user } = await authorize('stock.manage');
    requireFeature(db, user, 'stocks');
    const fields = {
      name: required(d.name, '품목 이름을 입력해 주세요.'),
      category: purchaseCategories(companyOf(db, user)).includes(d.category) ? d.category : '공통',
      spec: String(d.spec || '').trim(), // 색상·규격 (예: 화이트 18L)
      unit: String(d.unit || '').trim() || '개',
      minQty: qtyOf(d.minQty || 0, '부족 알림 수량을 확인해 주세요.'), // 이 수량 이하면 '부족' 표시
      memo: String(d.memo || '').trim(),
      active: d.active !== false,
    };
    // 연결 상품 (기능 stockShortage): 이 상품들이 시공일 잡힌 계약에 몇 개 들어가는지 세어 재고와 비교
    if (hasFeature(companyOf(db, user), 'stockShortage') && Array.isArray(d.productIds)) {
      const mine = new Set(db.products.filter((p) => p.companyId === user.companyId).map((p) => p.id));
      fields.productIds = [...new Set(d.productIds.map(Number))].filter((x) => mine.has(x)).slice(0, 30);
    }
    // 거래처 (기능 vendorContact): 부족하면 연락할 곳 — 등록된 거래처만, 0 이면 지정 안 함
    if (hasFeature(companyOf(db, user), 'vendorContact') && d.vendorId !== undefined) {
      fields.vendorId = (companyOf(db, user).vendors || []).some((v) => v.id === Number(d.vendorId)) ? Number(d.vendorId) : 0;
    }
    const dup = db.stocks.find((r) => r.companyId === user.companyId && r.id !== Number(d.id) && r.name === fields.name && (r.spec || '') === fields.spec);
    if (dup) throw new ApiError('같은 이름·규격의 품목이 이미 있습니다.');
    let item;
    if (d.id) {
      item = findStock(db, user, d.id);
      Object.assign(item, fields, { updatedAt: nowIso() });
    } else {
      item = { id: nextId(db, 'stocks'), companyId: user.companyId, ...fields, moves: [], createdAt: nowIso() };
      const start = qtyOf(d.startQty || 0, '현재 수량을 확인해 주세요.');
      const startDate = /^\d{4}-\d{2}-\d{2}$/.test(d.startDate || '') ? d.startDate : today(); // 처음 수량을 센 날 (이 날 이후 기록부터 더하고 뺌)
      if (start) item.moves.push({ id: nextId(db, 'stockMoves'), date: startDate, type: '실사', qty: start, memo: '처음 등록', by: user.id, at: nowIso() });
      db.stocks.push(item);
    }
    saveDb(db);
    return clone(presentStock(item));
  },

  // 계약 대비 재고 부족 (기능 stockShortage): 상품을 연결한 재고 품목마다
  //   앞으로 시공할 계약(시공완료·취소 빼고, 오늘 이후 시공일이 잡힌 것)의 그 상품 수량 합계 → 지금 재고보다 많으면 부족
  //   → [{ id, need, short, contracts: [{ id, customerName, date, qty }] }]
  async shortage() {
    const { db, user } = await authorize('stock.manage');
    requireFeature(db, user, 'stocks');
    requireFeature(db, user, 'stockShortage');
    return stockNeeds(db, user);
  },

  // 주문함 표시 (기능 stockOrder): list [{ id, qty }] — 품목의 ordered: { qty, at, by }, 0 이면 표시 지움. 이미 주문한 게 있으면 더함(add)
  async setOrdered(list = [], add = false) {
    const { db, user } = await authorize('stock.manage');
    requireFeature(db, user, 'stocks');
    requireFeature(db, user, 'stockOrder');
    const rows = (Array.isArray(list) ? list : []).slice(0, 300);
    if (!rows.length) throw new ApiError('주문한 품목을 골라 주세요.');
    rows.forEach((x) => {
      const item = findStock(db, user, x?.id);
      const qty = Math.round((qtyOf(x.qty || 0, '주문 수량을 확인해 주세요.') + (add ? item.ordered?.qty || 0 : 0)) * 100) / 100;
      if (qty) item.ordered = { qty, at: nowIso(), by: user.name };
      else delete item.ordered;
      item.updatedAt = nowIso();
    });
    saveDb(db);
    return { ok: true };
  },

  // 자재 거래처 목록 (기능 vendorContact) → [{ id, name, phone }]
  async vendors() {
    const { db, user } = await authorize('stock.manage');
    requireFeature(db, user, 'stocks');
    requireFeature(db, user, 'vendorContact');
    return clone(companyOf(db, user).vendors || []);
  },

  // 자재 거래처 저장 (목록 통째로, 최대 50곳): 빠진 거래처를 쓰던 품목은 '지정 안 함'으로
  async saveVendors(list = []) {
    const { db, user } = await authorize('stock.manage');
    requireFeature(db, user, 'stocks');
    requireFeature(db, user, 'vendorContact');
    const c = companyOf(db, user);
    const before = c.vendors || [];
    let seq = Math.max(Number(c.vendorSeq) || 0, 0, ...before.map((v) => v.id)); // 지운 번호는 다시 쓰지 않음
    const rows = (Array.isArray(list) ? list : [])
      .map((v) => ({ id: Number(v?.id) || 0, name: String(v?.name || '').trim().slice(0, 30), phone: digitsOnly(String(v?.phone || '')) }))
      .filter((v) => v.name || v.phone);
    if (rows.length > 50) throw new ApiError('거래처는 50곳까지 넣을 수 있습니다.');
    if (rows.some((v) => !v.name)) throw new ApiError('거래처 이름을 입력해 주세요.');
    const bad = rows.find((v) => !/^\d{8,12}$/.test(v.phone));
    if (bad) throw new ApiError(`[${bad.name}] 전화번호를 확인해 주세요.`);
    if (new Set(rows.map((v) => v.name)).size !== rows.length) throw new ApiError('같은 이름의 거래처가 있습니다.');
    const used = new Set();
    c.vendors = rows.map((v) => {
      const keep = before.some((b) => b.id === v.id) && !used.has(v.id);
      const id = keep ? v.id : (seq += 1);
      used.add(id);
      return { ...v, id };
    });
    c.vendorSeq = seq;
    db.stocks.forEach((r) => {
      if (r.companyId === user.companyId && r.vendorId && !used.has(r.vendorId)) r.vendorId = 0;
    });
    saveDb(db);
    return clone(c.vendors);
  },

  // 입출고 기록이 있는 품목은 기록 보존을 위해 삭제 대신 '사용 안 함'
  async removeItem(id) {
    const { db, user } = await authorize('stock.manage');
    requireFeature(db, user, 'stocks');
    const item = findStock(db, user, id);
    if (item.moves.length) item.active = false;
    else db.stocks = db.stocks.filter((r) => r !== item);
    saveDb(db);
  },

  // 재고 입고·출고·실사 기록 추가
  async addMove(itemId, d = {}) {
    const { db, user } = await authorize('stock.manage');
    requireFeature(db, user, 'stocks');
    const item = findStock(db, user, itemId);
    const date = String(d.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError('날짜를 입력해 주세요.');
    if (!STOCK_MOVE_TYPES.includes(d.type)) throw new ApiError('입고 / 사용 / 실사 중에서 골라 주세요.');
    const qty = qtyOf(d.qty, '수량을 0 이상으로 입력해 주세요.');
    if (!qty && d.type !== '실사') throw new ApiError('수량을 입력해 주세요.');
    item.moves.push({ id: nextId(db, 'stockMoves'), date, type: d.type, qty, memo: String(d.memo || '').trim(), by: user.id, at: nowIso() });
    if (d.type === '입고') arrived(item, qty);
    item.updatedAt = nowIso();
    saveDb(db);
    return clone(presentStock(item));
  },

  // 매입에서 자동으로 들어간 입고는 매입관리에서 고치거나 지움
  async removeMove(itemId, moveId) {
    const { db, user } = await authorize('stock.manage');
    requireFeature(db, user, 'stocks');
    const item = findStock(db, user, itemId);
    const move = item.moves.find((m) => m.id === Number(moveId));
    if (!move) throw new ApiError('기록을 찾을 수 없습니다.', 'NOT_FOUND');
    if (move.purchaseId) throw new ApiError('매입과 연결된 입고입니다. 매입관리에서 수정·삭제해 주세요.');
    item.moves = item.moves.filter((m) => m !== move);
    item.updatedAt = nowIso();
    saveDb(db);
    return clone(presentStock(item));
  },
};

// ============================================================
// 상담내역 (상단 [상담내역]): 전화번호별 통화 메모 — 계약 전 문의 전화도 적어 두고 번호로 찾기
//   조회·작성·수정·삭제 모두 calllog.manage 권한 (관리자는 항상)
//   검색: 숫자는 전화번호 어느 자리든 (가운데 4자리·뒷자리), 글자는 이름·메모에서
// ============================================================
function findCallLog(db, user, id) {
  const row = db.callLogs.find((r) => r.id === Number(id) && r.companyId === user.companyId);
  if (!row) throw new ApiError('상담내역을 찾을 수 없습니다.', 'NOT_FOUND');
  return row;
}

export const callLogs = {
  // 상담내역 목록 (이름·전화·내용 검색)
  async list({ q = '' } = {}) {
    const { db, user } = await authorize('calllog.manage');
    requireFeature(db, user, 'callLog');
    const text = String(q || '').trim();
    const digits = digitsOnly(text);
    const words = text.replace(/[\d\s-]+/g, ' ').trim().toLowerCase();
    const names = new Map(db.users.filter((u) => u.companyId === user.companyId).map((u) => [u.id, u.name]));
    return db.callLogs
      .filter((r) => r.companyId === user.companyId)
      .filter((r) => !digits || digitsOnly(r.phone).includes(digits))
      .filter((r) => !words || `${r.name || ''} ${r.memo || ''}`.toLowerCase().includes(words))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.id - a.id) // 최근 것부터
      .slice(0, 500)
      .map((r) => ({ ...clone(r), writerName: names.get(r.createdBy) || '' }));
  },

  // 상담내역 저장 (새로 / 고치기)
  async save(d = {}) {
    const { db, user } = await authorize('calllog.manage');
    requireFeature(db, user, 'callLog');
    const phone = formatPhone(d.phone || '');
    if (digitsOnly(phone).length < 9) throw new ApiError('전화번호를 끝까지 입력해 주세요.');
    const fields = {
      phone,
      name: String(d.name || '').trim().slice(0, 50),
      memo: required(String(d.memo || '').slice(0, 3000), '통화 내용(메모)을 입력해 주세요.'),
    };
    let row;
    if (d.id) {
      row = findCallLog(db, user, d.id);
      Object.assign(row, fields, { updatedAt: nowIso(), updatedBy: user.id });
    } else {
      row = { id: nextId(db, 'callLogs'), companyId: user.companyId, ...fields, createdBy: user.id, createdAt: nowIso() };
      db.callLogs.push(row);
    }
    saveDb(db);
    return clone(row);
  },

  // 상담내역 지우기
  async remove(id) {
    const { db, user } = await authorize('calllog.manage');
    requireFeature(db, user, 'callLog');
    const row = findCallLog(db, user, id);
    db.callLogs = db.callLogs.filter((r) => r !== row);
    saveDb(db);
  },
};

// ============================================================
// 계약자(고객)   GET/POST/PATCH/DELETE /api/customers
// ============================================================

export const customers = {
  // 계약자 목록 (이름·전화 검색)
  async list(query = '') {
    const { db, user } = await authorize('customer.view');
    const q = query.trim();
    const qDigits = digitsOnly(q);
    const visibleIds = new Set(readableContracts(db, user).map((c) => c.customerId));
    // 계약자별 계약 수 + 가장 최근 계약 (주소·연락처②가 비어 있는 예전 계약자는 최근 계약의 현장·연락처로 채워 보여 줌)
    const byCustomer = new Map();
    db.contracts.forEach((x) => {
      if (x.companyId !== user.companyId || x.deletedAt) return;
      const e = byCustomer.get(x.customerId) || { count: 0, last: null };
      e.count += 1;
      if (!e.last || x.id > e.last.id) e.last = x;
      byCustomer.set(x.customerId, e);
    });
    const siteOf = (x) => (x?.aptName ? [x.aptName, x.dong && `${x.dong}동`, x.ho && `${x.ho}호`].filter(Boolean).join(' ') : '');
    return db.customers
      .filter((c) => c.companyId === user.companyId)
      // 본인 건만 보는 실장은 본인 계약에 연결된 계약자만
      .filter((c) => !isOwnScopeOnly(user) || visibleIds.has(c.id) || c.createdBy === user.id)
      .filter(
        (c) =>
          !q ||
          c.name.includes(q) ||
          (qDigits && (digitsOnly(c.phone1).includes(qDigits) || digitsOnly(c.phone2).includes(qDigits))),
      )
      .sort((a, b) => b.id - a.id)
      .map((c) => {
        const e = byCustomer.get(c.id);
        return {
          ...clone(c),
          address1: c.address1 || siteOf(e?.last),
          phone2: c.phone2 || (e?.last?.customerPhone2 && digitsOnly(e.last.customerPhone2) !== digitsOnly(c.phone1) ? e.last.customerPhone2 : ''),
          contractCount: e?.count || 0,
        };
      });
  },

  // 전화번호로 계약자 찾기 (10자리 이상일 때)
  async findByPhone(phone) {
    const { db, user } = await authorize('customer.view');
    const d = digitsOnly(phone);
    if (d.length < 10) return [];
    return clone(
      db.customers.filter(
        (c) => c.companyId === user.companyId && (digitsOnly(c.phone1) === d || digitsOnly(c.phone2) === d),
      ),
    );
  },

  // 계약자 저장 (새로 / 고치기)
  async save(data) {
    const { db, user } = await authorize('customer.edit');
    if (!data.name?.trim()) throw new ApiError('이름을 입력해 주세요.');
    if (digitsOnly(data.phone1).length < 10) throw new ApiError('연락처①을 올바르게 입력해 주세요.');
    const fields = {
      userType: data.userType || '개인',
      name: data.name.trim(),
      phone1: formatPhone(data.phone1),
      phone2: data.phone2 ? formatPhone(data.phone2) : '',
      email: data.email || '',
      zipcode: data.zipcode || '',
      address1: data.address1 || '',
      address2: data.address2 || '',
    };
    let target;
    if (data.id) {
      target = db.customers.find((c) => c.id === data.id && c.companyId === user.companyId);
      if (!target) throw new ApiError('계약자를 찾을 수 없습니다.', 'NOT_FOUND');
      Object.assign(target, fields);
      // 계약서에 복사된 이름/연락처도 함께 갱신
      db.contracts
        .filter((c) => c.customerId === target.id)
        .forEach((c) => {
          c.customerName = target.name;
          c.customerPhone = target.phone1;
        });
    } else {
      target = { id: nextId(db, 'customers'), companyId: user.companyId, createdBy: user.id, createdAt: nowIso(), ...fields };
      db.customers.push(target);
    }
    saveDb(db);
    return clone(target);
  },

  // 계약자 지우기 (계약이 남아 있으면 안 됨)
  async remove(id) {
    const { db, user } = await authorize('customer.edit');
    const linked = db.contracts.filter((c) => c.customerId === id && !c.deletedAt).length;
    if (linked) throw new ApiError(`이 계약자로 등록된 계약이 ${linked}건 있어 삭제할 수 없습니다.`);
    db.customers = db.customers.filter((c) => !(c.id === id && c.companyId === user.companyId));
    saveDb(db);
  },
};

