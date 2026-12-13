// ============================================================
// 전체 자료 내려받기 (설정 > 전체 자료 내려받기, 기능 dataExport) — 업체 관리자가 직접 백업
//   계약·고객·직원·기사·팀·상품·아파트·상담내역·매입·재고·휴무를 표마다 나눠서 내려줌 (화면이 엑셀 + 전체 자료 파일로 묶음)
//   한 번에 너무 크지 않게 나눠 받음 (서버 응답 한도 약 4.5MB): part(표, 시작 위치)
//   빼는 것: 비밀번호·서명 그림·고객 링크 값·알림톡 키 등 비밀값, 사진(사진은 설정 > 시공 사진 정리로)
//   관리자만 (실장·기사 불가)
// ============================================================
import { ApiError, requireFeature, session } from './core.js';
import { numberOf } from './numbering.js';
import { ROLES } from '../auth/permissions.js';

export const BACKUP_TABLES = ['company', 'contracts', 'customers', 'users', 'engineers', 'teams', 'products', 'apartments', 'callLogs', 'purchases', 'stocks', 'engineerOffs'];
const PART_SIZE = { contracts: 200 }; // 계약은 변경이력이 길어 조금씩
const DEFAULT_PART = 1000;
const SECRET_KEY = /^(password|passwordHash|pin|pinHash)$|secret|apikey|api_key|senderkey|token|signature/i;

// 비밀값 빼기 (모든 깊이)
function scrub(v) {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v)
        .filter(([k]) => !SECRET_KEY.test(k))
        .map(([k, x]) => [k, typeof x === 'string' && x.startsWith('data:image') ? '[그림 생략]' : scrub(x)]),
    );
  }
  return v;
}

// 업체 관리자만
async function admin() {
  const { db, user } = await session();
  if (user.role !== ROLES.ADMIN) throw new ApiError('업체 관리자만 전체 자료를 내려받을 수 있습니다.', 'FORBIDDEN');
  requireFeature(db, user, 'dataExport');
  return { db, user };
}

// 표 하나에서 우리 업체 자료만 꺼내기 (계약은 계약번호를 붙이고, 회사 자료 파일은 개수만)
function rowsOf(db, user, table) {
  const mine = (list) => (list || []).filter((r) => r.companyId === user.companyId);
  if (table === 'company') return db.companies.filter((c) => c.id === user.companyId).map(({ files, ...c }) => ({ ...c, fileCount: (files || []).length })); // eslint-disable-line no-unused-vars
  if (table === 'contracts') return mine(db.contracts).sort((a, b) => a.id - b.id).map((c) => ({ no: numberOf(db, c), ...c }));
  return mine(db[table]).sort((a, b) => (a.id || 0) - (b.id || 0));
}

export const backup = {
  // 표마다 몇 건인지 (내려받기 전에 보여 주고, 나눠 받을 횟수 계산)
  async info() {
    const { db, user } = await admin();
    const company = db.companies.find((c) => c.id === user.companyId);
    return {
      companyName: company?.name || '',
      tables: BACKUP_TABLES.map((t) => ({ table: t, count: rowsOf(db, user, t).length, partSize: PART_SIZE[t] || DEFAULT_PART })),
    };
  },

  // 표 하나의 일부 (offset 부터 partSize 건)
  async part(table, offset = 0) {
    const { db, user } = await admin();
    if (!BACKUP_TABLES.includes(table)) throw new ApiError('알 수 없는 자료입니다.');
    const size = PART_SIZE[table] || DEFAULT_PART;
    const all = rowsOf(db, user, table);
    const from = Math.max(0, Math.floor(Number(offset) || 0));
    return { table, offset: from, total: all.length, rows: scrub(all.slice(from, from + size)) };
  },
};
