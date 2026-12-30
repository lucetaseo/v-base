// ============================================================
// 수정 로그 — 누가 언제 무엇을 바꿨는지 (설정 > 수정로그, 업체 관리자)
//   서버가 저장할 때 바뀐 행(이전/이후)을 넘겨주면 사람이 읽을 수 있는 기록 한 줄로 만듦
//   최근 AUDIT_KEEP_DAYS 일만 보관
// ============================================================

export const AUDIT_KEEP_DAYS = 14;

// 수정로그에 남기지 않는 호출 — 시연 데이터, 고객 서명, 상품 등록·수정·삭제·가져오기, 아파트 가져오기
//   서버는 이 호출을 기록하지 않고, 목록에서도 예전에 남은 같은 기록을 숨김
const NO_AUDIT = new Set([
  'contracts.sampleAdd',
  'contracts.sampleClear',
  'esign.sign',
  'imports.products',
  'apartments.importMany',
  'apartments.fromContracts',
  'contracts.repairCustomerLinks', // 계약자 연결 자동 정리 (사람이 한 수정이 아님)
  'companyFiles.confirm', // 올리기 완료 표시 (올리기는 add 로 기록됨)
]);
const NO_AUDIT_SERVICES = new Set(['products']);
// 수정로그에 남기지 않는 요청인지
export const skipAudit = (name) => NO_AUDIT.has(name) || NO_AUDIT_SERVICES.has(String(name || '').split('.')[0]);

// 요청 이름 → 작업 이름 (없으면 '저장')
const ACTIONS = {
  'contracts.create': '계약 등록',
  'fairs.save': '박람회 일정 저장',
  'fairs.remove': '박람회 일정 삭제',
  'contracts.update': '계약 수정',
  'contracts.moveToTrash': '휴지통으로 이동',
  'contracts.setAs': 'AS관리 이동',
  'contracts.restore': '휴지통에서 복구',
  'contracts.purge': '계약 완전 삭제',
  'contracts.addPayment': '입금 등록',
  'contracts.updatePayment': '입금 수정',
  'contracts.removePayment': '입금 삭제',
  'contracts.paymentPhotos': '영수증 사진',
  'contracts.setPaperPhotos': '실물 계약서 사진',
  'contracts.setDiscount': '할인 적용',
  'contracts.requestSign': '서명 요청',
  'contracts.addNote': '상담내역 등록',
  'contracts.updateSchedule': '시공일정·기사 배정',
  'todayBoard.saveText': '시공 전날 안내 글 수정',
  'stocks.setOrdered': '자재 주문함 표시',
  'companies.saveWarranty': 'AS 보증기간 저장',
  'stocks.saveVendors': '자재 거래처 저장',
  'engineerApp.confirmWork': '시공 확인 서명 (기사 휴대폰)',
  'customerApp.confirmWork': '시공 확인 서명 (고객 페이지)',
  'contracts.clearWorkConfirm': '시공 확인 서명 지움',
  'esign.sign': '고객 전자서명',
  'engineerOffs.set': '휴무 등록',
  'engineerOffs.remove': '휴무 삭제',
  'engineerApp.report': '시공 완료 보고',
  'engineerApp.setMyOff': '기사 휴무 등록',
  'engineerApp.cancelMyOff': '기사 휴무 취소',
  'users.create': '사용자 등록',
  'users.update': '사용자 수정',
  'auth.changePassword': '비밀번호 변경',
  'customers.save': '계약자 저장',
  'customers.remove': '계약자 삭제',
  'companies.create': '업체 등록',
  'companies.update': '업체 수정',
  'companies.saveContractTerms': '계약조건 저장',
  'notifications.saveAlimtalkSettings': '알림톡 설정 저장',
  'engineers.save': '기사 저장',
  'engineers.remove': '기사 삭제',
  'teams.addLightingTeams': '목수팀·전선팀·조명팀 넣기',
  'teams.save': '팀 저장',
  'teams.remove': '팀 삭제',
  'products.save': '상품 저장',
  'products.setIcons': '상품 도면 아이콘 한 번에 바꾸기',
  'products.remove': '상품 삭제',
  'apartments.save': '아파트 저장',
  'apartments.remove': '아파트 삭제',
  'purchases.save': '매입·매출 저장',
  'purchases.remove': '매입·매출 삭제',
  'stocks.saveItem': '재고 품목 저장',
  'stocks.removeItem': '재고 품목 삭제',
  'stocks.addMove': '재고 입고·사용·실사',
  'stocks.removeMove': '재고 기록 삭제',
  'callLogs.save': '상담내역 저장',
  'callLogs.remove': '상담내역 삭제',
  'apartments.importMany': '아파트 가져오기',
  'scheduleSettings.save': '일정관리설정 저장',
  'imports.engineers': '기사 가져오기',
  'imports.contracts': '계약 가져오기',
  'imports.users': '직원 계정 가져오기',
  'imports.products': '상품 가져오기',
  'notifications.send': '알림톡 발송',
  'auditLogs.undo': '되돌리기',
  'contracts.addAsPhotos': 'AS 사진 추가',
  'contracts.addStepPhotos': '시공 사진 추가',
  'contracts.updateStepPhoto': '시공 사진 메모',
  'contracts.setReview': '계약 점검(검수)',
  'contracts.saveDrawing': '도면 저장',
  'contracts.removeDrawing': '도면 삭제',
  'engineerApp.updateStepPhoto': '시공 사진 메모 (기사)',
  'photoArchive.purge': '시공 사진 정리 (내려받은 뒤 지움)',
  'contracts.removeStepPhoto': '시공 사진 삭제',
  'engineerApp.addStepPhotos': '시공 사진 추가 (기사)',
  'engineerApp.removeStepPhoto': '시공 사진 삭제 (기사)',
  'contracts.bulkFix': '데이터 일괄 정리',
  'engineerApp.setAsVisit': 'AS 방문일 등록',
  'engineerApp.transferAs': 'AS 담당 기사 변경',
  'engineerApp.reportAs': 'AS 기사 보고',
  'contracts.undoBulkDone': '일괄 시공완료 되돌림',
  'companyFiles.add': '회사 자료 올리기',
  'companyFiles.confirm': '회사 자료 올리기 완료',
  'companyFiles.remove': '회사 자료 삭제',
};

// 표별 대상 이름
const TABLES = {
  contracts: (r) => `계약 ${r.customerName || ''}${r.category ? ` (${r.category})` : ''}`,
  customers: (r) => `계약자 ${r.name || r.customerName || ''}`,
  users: (r) => `사용자 ${r.name || ''}${r.loginId ? `(${r.loginId})` : ''}`,
  engineers: (r) => `기사 ${r.name || ''}`,
  engineerOffs: (r, ref) => `휴무 ${ref.engineer(r.engineerId)} ${r.date || ''}`.replace(/\s+/g, ' '),
  teams: (r) => `팀 ${r.name || ''}`,
  products: (r) => `상품 ${r.name || ''}`,
  apartments: (r) => `아파트 ${r.name || ''}`,
  companies: (r) => `업체 설정 ${r.name || ''}`,
  callLogs: (r) => `상담내역 ${r.phone || ''}`.trim(),
  stocks: (r) => `재고 ${r.name || ''}${r.spec ? ` (${r.spec})` : ''}`,
  purchases: (r) => `${r.kind === '매출' ? '매출' : '매입'} ${r.date || ''} ${r.item || ''}`.trim(),
  notifications: (r) => `알림톡 ${r.template || ''} → ${r.receiverName || ''}`,
  paymentReceipts: (r) => (r.kind === 'aptPlan' ? '아파트 타입 기본 도면' : r.kind === 'contractPaper' ? '실물 계약서 사진' : r.kind === 'asPhoto' ? 'AS 사진' : r.kind === 'workConfirm' ? '시공 확인 서명' : r.kind === 'signSnapshot' ? '서명 당시 계약서' : '입금 영수증 사진'),
};

// 항목 이름 (없는 항목은 영문 이름 그대로)
const FIELDS = {
  customerName: '고객명',
  customerPhone: '연락처①',
  customerPhone2: '연락처②',
  brand: '브랜드',
  category: '구분',
  workType: '시공종류',
  aptName: '아파트',
  dong: '동',
  ho: '호',
  aptType: '타입',
  address: '주소',
  contractDate: '계약일',
  moveInDate: '입주예정일',
  ownerId: '계약담당',
  status: '시공상태',
  approval: '계약승인',
  schedules: '시공일정·배정',
  payments: '입금',
  discount: '할인',
  discountReason: '할인사유',
  lineItems: '시공 품목',
  items: '시공내용',
  amount: '금액',
  memo: '메모',
  notes: '상담내역',
  customerNote: '고객 참고사항',
  happyCallMemo: '해피콜',
  engineerNote: '기사 메모',
  esign: '전자서명',
  deletedAt: '삭제(휴지통)',
  asAt: 'AS관리',
  asInfo: 'AS 접수',
  asLogs: 'AS 이력',
  taxInvoice: '세금계산서',
  cashReceipt: '현금영수증',
  receptionType: '접수형태',
  name: '이름',
  phone: '연락처',
  loginId: '아이디',
  passwordHash: '비밀번호',
  role: '역할',
  permissions: '권한',
  dataScope: '볼 수 있는 범위',
  department: '부서',
  position: '직급',
  teamId: '팀',
  active: '사용 여부',
  categories: '담당시공',
  date: '날짜',
  period: '휴무 시간',
  reason: '사유',
  price: '가격',
  brands: '브랜드 목록',
  contractTerms: '계약조건',
  alimtalk: '알림톡 설정',
  periodStart: '이용 시작일',
  periodEnd: '이용 종료일',
};

// 기록하지 않는 항목 (자동으로 바뀌는 값)
const SKIP = new Set(['updatedAt', 'createdAt', 'lastLoginAt', 'loginFailCount', 'lockedUntil', 'history', 'contractSeq', 'customerToken', 'customerTokenAt', 'version', 'customerId', 'lineDone', 'settles', 'settlePrices', 'customerVisits', 'dayBefore', 'engSeen', 'invite']);
// 값은 숨기고 '변경'만 — 비밀번호·서명 등, 그리고 고객 개인정보(연락처·주소)·자유 메모는 기록에 다시 남기지 않음
const HIDE_VALUE = new Set([
  'passwordHash',
  'signature',
  'photos',
  'image',
  'thumb',
  'esign',
  'alimtalk',
  'customerPhone',
  'customerPhone2',
  'phone',
  'email',
  'address',
  'addressDetail',
  'zipcode',
  'dong',
  'ho',
  'memo',
  'notes',
  'customerNote',
  'happyCallMemo',
  'engineerNote',
]);

// 값을 로그에 보일 짧은 글자로
const short = (v) => {
  if (v === undefined || v === null || v === '') return '(없음)';
  if (typeof v === 'boolean') return v ? '예' : '아니오';
  const s = String(v);
  return s.length > 30 ? `${s.slice(0, 30)}…` : s;
};
// 글자·숫자처럼 단순한 값인지
const isPlain = (v) => v === null || v === undefined || ['string', 'number', 'boolean'].includes(typeof v);

// 바뀐 항목들: [{ field, label, from?, to? }]
function diffFields(before, after) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  const out = [];
  keys.forEach((k) => {
    if (SKIP.has(k)) return;
    const a = before?.[k];
    const b = after?.[k];
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    const label = FIELDS[k] || k;
    if (!HIDE_VALUE.has(k) && isPlain(a) && isPlain(b)) out.push({ label, from: short(a), to: short(b) });
    else out.push({ label });
  });
  return out;
}

// changes: [{ table, before(이전 행 또는 JSON 문자열 | null), after(행 | null) }]
// actor: { id, name, role } — 반환: 기록 한 줄 또는 null(남길 게 없음)
// db: 이름 찾기용 (기사 이름 등, 없어도 됨)
export function buildAuditEntry({ action, actor, changes, db }) {
  const ref = { engineer: (id) => db?.engineers?.find((e) => e.id === id)?.name || '' };
  const items = [];
  for (const ch of changes || []) {
    const describe = TABLES[ch.table];
    if (!describe) continue;
    const before = typeof ch.before === 'string' ? JSON.parse(ch.before) : ch.before;
    const after = ch.after;
    const row = after || before || {};
    if (!before) {
      items.push({ type: '추가', target: describe(row, ref) });
      continue;
    }
    if (!after) {
      items.push({ type: '삭제', target: describe(row, ref) });
      continue;
    }
    const fields = diffFields(before, after);
    if (fields.length) items.push({ type: '수정', target: describe(row, ref), fields: fields.slice(0, 20) });
  }
  if (!items.length) return null;
  return { action: ACTIONS[action] || '저장', call: action, actor, items: items.slice(0, 50) };
}

// 기록 한 줄 → 화면용 글 (검색에도 사용)
export function auditText(entry) {
  return (entry.items || [])
    .map((it) => {
      const f = (it.fields || []).map((x) => (x.from !== undefined ? `${x.label}: ${x.from} → ${x.to}` : `${x.label} 변경`)).join(', ');
      return `[${it.type}] ${it.target}${f ? ` — ${f}` : ''}`;
    })
    .join('\n');
}

// ---------------- 되돌리기 (업체 관리자, 수정로그 화면) ----------------
// 저장할 때 바뀐 행의 이전·이후 전체를 기록에 함께 보관 → [되돌리기]로 이전 상태로 돌려놓음
//   되돌릴 수 없는 작업: 업체 설정(운영자)·로그인·고객 서명·알림톡 발송(이미 보낸 문자)·완전 삭제
const NO_UNDO = new Set(['companies.create', 'companies.update', 'companies.saveContractTerms', 'contracts.purge']);
const NO_UNDO_SERVICES = new Set(['auth', 'esign', 'customerApp', 'notifications']);
const NO_UNDO_TABLES = new Set(['notifications']); // 보낸 알림톡 기록은 그대로 둠
const UNDO_MAX_ROWS = 200;
const UNDO_MAX_BYTES = 500000; // 이보다 크면(대량 가져오기 등) 보관하지 않음 → 되돌리기 없음
// 되돌리기를 할 수 있는 요청인지
export const canUndoCall = (name) => !NO_UNDO.has(name) && !NO_UNDO_SERVICES.has(String(name || '').split('.')[0]);

// changes(persistChanges 결과) → [{ table, id, before, after }] 또는 null(되돌릴 수 없음)
export function undoSnapshot(name, changes) {
  if (!canUndoCall(name)) return null;
  const list = (changes || [])
    .filter((ch) => !NO_UNDO_TABLES.has(ch.table))
    .map((ch) => {
      const before = typeof ch.before === 'string' ? JSON.parse(ch.before) : ch.before || null;
      const after = ch.after || null;
      return { table: ch.table, id: (after || before)?.id, before, after };
    })
    .filter((x) => x.id !== undefined && x.id !== null);
  if (!list.length || list.length > UNDO_MAX_ROWS) return null;
  if (JSON.stringify(list).length > UNDO_MAX_BYTES) return null;
  return list;
}

// 되돌릴 때 지금 값을 그대로 두는 항목 (자동으로 바뀌는 값·비밀번호·변경이력)
export const UNDO_KEEP = ['updatedAt', 'history', 'contractSeq', 'lastLoginAt', 'loginFailCount', 'lockedUntil', 'version', 'passwordHash'];
// 비교용: 그 뒤에 다른 사람이 또 바꿨는지 (자동 항목은 빼고 비교)
export function undoComparable(row) {
  if (!row) return 'null';
  const copy = { ...row };
  UNDO_KEEP.forEach((k) => delete copy[k]);
  if (copy.esign && typeof copy.esign === 'object') {
    const { signature, ...esign } = copy.esign; // eslint-disable-line no-unused-vars
    copy.esign = esign;
  }
  return stableJson(copy);
}
// 항목 순서와 상관없이 같은 내용이면 같은 글자 (DB 가 항목 순서를 바꿔 저장해도 비교되게)
function stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}
