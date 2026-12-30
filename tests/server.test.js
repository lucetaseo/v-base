// ============================================================
// 서버 자동 시험 (GitHub Actions 에서 매번 실행)
//
// 실제 PostgreSQL 에 서버 요청 처리(handleRpc)를 그대로 실행해
// 권한 검사·휴무 규칙·전자서명·동시 등록을 확인합니다.
//
// ⚠ 시험 전에 데이터베이스의 표를 모두 지웁니다.
//    그래서 DATABASE_URL 이 아닌 TEST_DATABASE_URL 만 사용하고,
//    Supabase 주소는 거부합니다 (실서비스 DB 보호).
//
// 로컬 실행: TEST_DATABASE_URL=postgresql://... npm test
// ============================================================

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { hasFeature } from '../frontend/src/constants.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL 환경변수가 필요합니다 (시험 전용 DB).');
if (/supabase/i.test(url)) throw new Error('실서비스(Supabase) DB 에서는 시험을 실행할 수 없습니다.');

process.env.DATABASE_URL = url;
process.env.SESSION_SECRET ||= 'test-session-secret-0123456789abcdef-0123456789';
process.env.INIT_SUPER_LOGIN = 'super';
process.env.INIT_SUPER_PASSWORD = 'super-test-1234';
process.env.INIT_DEMO_DATA = 'true';
process.env.FILE_STORE_FAKE = '1'; // 회사 자료: 파일 저장소 대신 가짜 주소
process.env.OCR_FAKE = '1'; // 계약서 스캔: AI 대신 정해진 가짜 값
process.env.VB_VERIFY_FAST = '1'; // 빠른 불러오기: 매 요청마다 전체로 읽은 결과와 같은지 비교 (다르면 실패)

const { handleRpc } = await import('../server/handler.js');
const { closePool } = await import('../server/pg.js');
const { healthReport } = await import('../server/health.js');

// 로그인 쿠키를 기억하는 시험용 사용자
function client(headers = {}) {
  let cookie = '';
  const call = async (service, method, ...args) => {
    const out = await handleRpc({ body: { service, method, args }, headers: { cookie, host: 'test.local', ...headers } });
    const setCookie = out.headers['Set-Cookie'];
    if (setCookie) cookie = setCookie.split(';')[0];
    call.lastCookie = setCookie || call.lastCookie;
    return { status: out.status, ...JSON.parse(out.body) };
  };
  call.ok = async (...a) => {
    const r = await call(...a);
    assert.equal(r.status, 200, `${a[0]}.${a[1]} 실패: ${r.error?.message}`);
    return r.result;
  };
  return call;
}

before(async () => {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query(`DROP TABLE IF EXISTS meta, companies, users, engineers, engineer_offs, teams, products,
    apartments, customers, contracts, notifications, contract_signatures, payment_receipts, call_logs, purchases, stocks, drive_links CASCADE`);
  await c.end();
});

after(closePool);

const admin = client();
const manager = client();
const base = { brand: '더좋은집', customerName: '시험고객', customerPhone: '010-4444-5555', aptName: '시험아파트', contractDate: '2026-09-27' };

test('첫 요청 시 표 자동 생성 + 운영자·샘플 계정', async () => {
  const sup = client();
  assert.equal((await sup('auth', 'login', 'super', 'super1234')).status, 400, '샘플 super 비밀번호는 환경변수 값으로 대체');
  const me = await sup.ok('auth', 'login', 'super', 'super-test-1234');
  assert.equal(me.user.role, 'SUPER');
  const [company] = await sup.ok('companies', 'list');
  assert.equal(company.contractCount, 48);
  assert.equal((await sup('contracts', 'list', {})).status, 403, '운영자는 업체 계약 조회 불가');
});

test('로그인: 쿠키 보안 속성, 비밀번호 해시 비노출', async () => {
  const secure = client({ 'x-forwarded-proto': 'https' });
  const me = await secure.ok('auth', 'login', 'admin', 'admin1234');
  assert.match(secure.lastCookie, /HttpOnly/);
  assert.match(secure.lastCookie, /SameSite=Lax/);
  assert.match(secure.lastCookie, /Secure/);
  assert.ok(!JSON.stringify(me).includes('passwordHash'));
  assert.match(secure.lastCookie, /Max-Age=43200/, '휴대폰·태블릿(기본): 12시간 유지');
  // PC: 기간 없는 쿠키 → 브라우저를 모두 닫으면 로그인이 풀림 (서명 안의 12시간 만료는 그대로)
  const pc = client({ 'x-forwarded-proto': 'https', 'x-vb-device': 'pc' });
  await pc.ok('auth', 'login', 'admin', 'admin1234');
  assert.ok(!/Max-Age|Expires/.test(pc.lastCookie), pc.lastCookie);
  assert.equal((await pc.ok('auth', 'me')).user.loginId, 'admin');
  await pc.ok('auth', 'logout');
  assert.match(pc.lastCookie, /Max-Age=0/, 'PC 로그아웃은 쿠키 지움');
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  await manager.ok('auth', 'login', 'manager', 'manager1234');
});

test('비로그인·허용 외 호출 차단', async () => {
  const anon = client();
  assert.equal((await anon('contracts', 'list', {})).status, 401);
  assert.equal((await admin('auth', 'resetDemoData')).status, 400);
  assert.equal((await admin('contracts', '__proto__')).status, 400);
  assert.equal((await admin('nope', 'list')).status, 400);
});

test('실장 권한(본인 계약만): 전체 계약을 보되 다른 사람 계약은 금액 가림·보기만, 통계는 본인 것만, 삭제 불가, 등록하면 바로 승인', async () => {
  assert.equal((await manager.ok('auth', 'me')).user.dataScope, 'own', '샘플 실장은 본인 계약만 설정');
  const all = await admin.ok('contracts', 'list', {});
  const seen = await manager.ok('contracts', 'list', {});
  assert.equal(seen.length, all.length, '실장도 전체 계약이 보임');
  const me = (await manager.ok('auth', 'me')).user;
  const mine = seen.filter((c) => !c.readOnly);
  const others = seen.filter((c) => c.readOnly);
  assert.ok(mine.length > 0 && others.length > 0);
  assert.ok(mine.every((c) => typeof c.totalAmount === 'number' && !c.amountHidden), '본인 계약은 금액 보임');
  assert.ok(others.every((c) => c.amountHidden && c.totalAmount === null && c.payments.length === 0), '다른 사람 계약은 금액·입금 가림');
  assert.ok((await manager.ok('auth', 'me')).user.permissions.every((p) => p !== 'sales.total'), '회사 매출 합계는 체크한 실장만');
  // 다른 사람 계약: 상세·계약서는 보이고(금액 없이), 수정·입금·영수증은 막힘
  const other = others[0];
  const got = await manager.ok('contracts', 'get', other.id);
  assert.ok(got.readOnly && got.amountHidden && got.totalAmount === null);
  const group = await manager.ok('contracts', 'group', other.id);
  assert.ok(group.contracts.every((c) => c.amountHidden || c.ownerId === me.id));
  assert.ok((await manager.ok('contracts', 'signBundle', other.id)).contracts.every((c) => c.amountHidden || c.ownerId === me.id), '계약서도 금액 가림');
  const upd = await manager('contracts', 'update', other.id, { memo: '남의 계약 수정' });
  assert.equal(upd.status, 403, '다른 사람 계약 수정 불가');
  assert.match(upd.error.message, /보기만/);
  assert.equal((await manager('contracts', 'addPayment', other.id, { date: '2026-10-01', kind: '잔금', method: '현금', amount: 1000 })).status, 403);
  assert.equal((await manager('contracts', 'moveToTrash', [mine[0].id])).status, 403);
  const created = await manager.ok('contracts', 'create', { ...base, customerName: '실장고객' });
  assert.equal(created.approval, '승인', '계약승인은 고르지 않고 모두 승인');
  assert.ok(!created.readOnly, '본인이 등록한 계약은 수정 가능');
});

test('동시 계약 등록 10건: 번호 중복 없음', async () => {
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) => admin('contracts', 'create', { ...base, customerName: `동시${i}` })),
  );
  assert.ok(results.every((r) => r.status === 200));
  assert.equal(new Set(results.map((r) => r.result.no)).size, 10);
});

test('계약 수정 시 변경이력 기록, 고객명은 변경 불가', async () => {
  const c = await admin.ok('contracts', 'create', base);
  const updated = await admin.ok('contracts', 'update', c.id, { ...c, customerName: '바꾼이름', status: '배정' });
  assert.equal(updated.customerName, '시험고객');
  const full = await admin.ok('contracts', 'get', c.id);
  const last = full.history.at(-1);
  assert.equal(last.action, '계약 수정');
  assert.ok(last.changes.some((ch) => ch.label === '시공상태' && ch.to === '배정'));
});

test('휴무: 종일/반일 휴무 시간대 배정 차단, 반대 시간대는 허용', async () => {
  const offs = await admin.ok('engineerOffs', 'list', {});
  const dayOff = offs.find((o) => o.period === 'DAY');
  let r = await admin('contracts', 'create', { ...base, schedules: [{ date: dayOff.date, time: '14:00', engineerId: dayOff.engineerId }] });
  assert.equal(r.status, 400);
  assert.match(r.error.message, /종일 휴무/);

  const amOff = offs.find((o) => o.period === 'AM');
  r = await admin('contracts', 'create', { ...base, schedules: [{ date: amOff.date, time: '', engineerId: amOff.engineerId }] });
  assert.equal(r.status, 400, '시간 미정은 반일 휴무와 겹침');
  r = await admin('contracts', 'create', { ...base, schedules: [{ date: amOff.date, time: '09:00', engineerId: amOff.engineerId }] });
  assert.equal(r.status, 400, '오전 휴무에 09:00 배정 불가');
  await admin.ok('contracts', 'create', { ...base, schedules: [{ date: amOff.date, time: '14:00', engineerId: amOff.engineerId }] });
});

test('휴무: 배정된 시간대에는 휴무 등록 불가', async () => {
  const c = await admin.ok('contracts', 'create', { ...base, schedules: [{ date: '2027-01-05', time: '10:00', engineerId: 4 }] });
  assert.ok(c);
  let r = await admin('engineerOffs', 'set', { engineerId: 4, date: '2027-01-05', period: 'AM', reason: '시험' });
  assert.equal(r.status, 400);
  await admin.ok('engineerOffs', 'set', { engineerId: 4, date: '2027-01-05', period: 'PM', reason: '시험' });
});

test('팀배정: 팀원 전원 휴무일 때만 차단', async () => {
  const teams = await admin.ok('teams', 'list');
  const smile = teams.find((t) => t.name === '스마일팀');
  const members = (await admin.ok('engineers', 'list')).filter((e) => e.teamId === smile.id);
  assert.equal(members.length, 2);
  const date = '2027-02-10';
  const team = (time) => ({ ...base, schedules: [{ date, time, assignType: 'team', teamId: smile.id }] });

  await admin.ok('engineerOffs', 'set', { engineerId: members[0].id, date, period: 'AM', reason: '시험' });
  const c = await admin.ok('contracts', 'create', team('09:00')); // 1명만 휴무 → 가능
  let r = await admin('engineerOffs', 'set', { engineerId: members[1].id, date, period: 'AM', reason: '시험' });
  assert.equal(r.status, 400, '팀 일정이 있는 시간대에 마지막 팀원 휴무 불가');

  await admin.ok('contracts', 'moveToTrash', [c.id]);
  await admin.ok('engineerOffs', 'set', { engineerId: members[1].id, date, period: 'AM', reason: '시험' });
  r = await admin('contracts', 'create', team('09:00'));
  assert.equal(r.status, 400, '전원 오전 휴무 → 오전 팀 배정 불가');
  await admin.ok('contracts', 'create', team('14:00'));
});

test('기사모바일: 계약 목록 차단, 본인 일정 보고 → 계약서에 반영', async () => {
  const eng = client();
  const me = await eng.ok('auth', 'login', 'gong', 'gong1234');
  assert.equal(me.user.role, 'ENGINEER');
  assert.equal((await eng('contracts', 'list', {})).status, 403);
  const [s] = await eng.ok('engineerApp', 'mySchedules', { from: '2000-01-01', to: '2100-12-31' });
  await eng.ok('engineerApp', 'report', { contractId: s.contractId, stepIndex: s.stepIndex, mobileStatus: '시공완료', memo: '완료' });
  const c = await admin.ok('contracts', 'get', s.contractId);
  assert.equal(c.schedules[s.stepIndex].mobileStatus, '시공완료');
});

test('전자서명: 링크 조회(내부정보 제외) → 서명 → 이미지는 별도 저장', async () => {
  const [target] = await admin.ok('contracts', 'list', { esignStatus: '미발송' });
  const { token, url: link } = await admin.ok('contracts', 'requestSign', target.id);
  assert.match(link, /^http:\/\/test\.local\/sign\/[\w-]+$/);
  const anon = client({ 'x-forwarded-for': '203.0.113.7' });
  const view = await anon.ok('esign', 'getByToken', token);
  assert.equal(view.contract.history, undefined);
  assert.equal(view.contract.memo, undefined);
  const img = `data:image/png;base64,${'A'.repeat(5000)}`;
  await anon.ok('esign', 'sign', token, { signerName: '고객', signature: img, agreed: true });

  const signed = await admin.ok('contracts', 'get', target.id);
  assert.equal(signed.esign.status, '서명완료');
  assert.equal(signed.esign.signature, img);
  assert.equal(signed.esign.ip, '203.0.113.7');
  const list = await admin.ok('contracts', 'list', {});
  assert.ok(list.every((c) => !c.esign?.signature), '목록에는 서명 이미지 없음');
});

test('로그인 여러 번 실패해도 잠기지 않음, 로그아웃 후 차단', async () => {
  const bad = client();
  for (let i = 0; i < 6; i++) assert.equal((await bad('auth', 'login', 'manager', 'wrong')).status, 400);
  assert.equal((await bad.ok('auth', 'login', 'manager', 'manager1234')).user.loginId, 'manager', '틀린 뒤에도 바로 로그인');

  await admin.ok('auth', 'logout');
  assert.equal((await admin('contracts', 'list', {})).status, 401);
});

test('계약번호: 계약일 순서로 부여, 예전 날짜 계약은 그 위치에 들어감, 목록은 번호순', async () => {
  await admin.ok('auth', 'login', 'admin', 'admin1234'); // 앞 시험에서 로그아웃했으므로 다시 로그인
  const before = await admin.ok('contracts', 'list', {});
  const total = before.length;
  assert.equal(before[0].no, total, '최신 계약 번호 = 전체 건수');
  assert.ok(before.every((c, i) => i === 0 || before[i - 1].no > c.no), '번호 내림차순 정렬');

  const oldest = await admin.ok('contracts', 'create', { ...base, customerName: '오래된계약', contractDate: '2000-01-01' });
  assert.equal(oldest.no, 1, '가장 오래된 계약일 → 1번');
  const after = await admin.ok('contracts', 'list', {});
  assert.equal(after[0].no, total + 1);
  assert.equal(new Set(after.map((c) => c.no)).size, after.length, '번호 중복 없음');

  await admin.ok('contracts', 'moveToTrash', [oldest.id]);
  const trash = await admin.ok('contracts', 'list', { trash: true });
  assert.equal(trash.find((c) => c.id === oldest.id).no, null, '휴지통 계약은 번호 없음');
  assert.equal((await admin.ok('contracts', 'list', {}))[0].no, total);
});

test('계약 상세: 같은 계약자·현장 시공 묶음, 입금/환불/수정/삭제, 상담내역', async () => {
  const site = { ...base, customerName: '묶음고객', customerPhone: '010-7070-8080', aptName: '묶음아파트', dong: '101', ho: '202', totalAmount: 500000 };
  const a = await admin.ok('contracts', 'create', { ...site, category: '줄눈' });
  const b = await admin.ok('contracts', 'create', { ...site, category: '청소', totalAmount: 300000 });
  await admin.ok('contracts', 'create', { ...site, ho: '999', category: '탄성' }); // 다른 호수 → 다른 묶음

  const g = await admin.ok('contracts', 'group', a.id);
  assert.deepEqual(g.contracts.map((c) => c.id).sort(), [a.id, b.id].sort());
  assert.equal(g.otherContracts.length, 1, '같은 계약자의 다른 현장');

  let c = await admin.ok('contracts', 'addPayment', a.id, { kind: '계약금', method: '카드', amount: 100000, cardLast4: '1234-5678-9012-3456' });
  assert.equal(c.payments[0].cardLast4, '3456', '카드번호는 끝 4자리만 저장');
  c = await admin.ok('contracts', 'addPayment', a.id, { kind: '환불', method: '계좌이체', amount: 20000 });
  const { calcAmounts } = await import('../frontend/src/utils/contract.js');
  let amt = calcAmounts(c);
  assert.equal(amt.paid, 100000);
  assert.equal(amt.refund, 20000);
  assert.equal(amt.balance, 500000 - (100000 - 20000));

  c = await admin.ok('contracts', 'updatePayment', a.id, c.payments[0].id, { ...c.payments[0], amount: 150000 });
  assert.equal(calcAmounts(c).paid, 150000);
  c = await admin.ok('contracts', 'removePayment', a.id, c.payments[1].id);
  assert.equal(calcAmounts(c).refund, 0);
  assert.ok(c.history.some((h) => h.action === '입금 수정'));

  assert.ok([403, 404].includes((await manager('contracts', 'addPayment', a.id, { amount: 1000 })).status), '본인 계약이 아닌 실장은 입금 등록 불가');

  await admin.ok('contracts', 'addNote', b.id, '고객 통화: 오전 선호');
  const g2 = await admin.ok('contracts', 'group', a.id);
  assert.equal(g2.notes[0].text, '고객 통화: 오전 선호');
  assert.equal(g2.notes[0].category, '청소');
});

test('기사관리: 담당시공 여러 개, 주소(우편번호·상세), 예전 기사 데이터 호환', async () => {
  const list = await admin.ok('engineers', 'list', { includeInactive: true });
  assert.ok(list.every((e) => Array.isArray(e.categories)), '예전 기사도 categories 로 내려줌');
  const saved = await admin.ok('engineers', 'save', {
    name: '황선근',
    phone: '01044492514',
    categories: ['청소', '줄눈', '없는품목'],
    zipcode: '06133',
    address: '서울특별시 강남구 테헤란로 123',
    addressDetail: '101호',
  });
  assert.deepEqual(saved.categories, ['줄눈', '청소']);
  assert.equal(saved.category, '줄눈·청소');
  assert.equal(saved.phone, '010-4449-2514');
  assert.equal(saved.zipcode, '06133');
  assert.equal(saved.addressDetail, '101호');
  await admin.ok('engineerOffs', 'set', { engineerId: saved.id, date: '2027-02-10', period: 'DAY', reason: '개인' });
  const offs = await admin.ok('engineerOffs', 'list', { engineerId: saved.id, from: '2027-02-01', to: '2027-02-28' });
  assert.equal(offs.length, 1);
});

test('기사 아이디 변경: 업체 관리자만, 바꾼 아이디로 로그인(비밀번호 그대로), 실장은 불가', async () => {
  const e = await admin.ok('engineers', 'save', { name: '아이디변경기사', phone: '010-5151-6262', loginId: 'oldengid', password: 'eng5151' });
  const moved = await admin.ok('engineers', 'save', { ...e, loginId: 'newengid' });
  assert.equal(moved.loginId, 'newengid');
  assert.equal(moved.hasPassword, true, '비밀번호 유지');
  assert.equal((await client()('auth', 'login', 'oldengid', 'eng5151')).status, 400, '예전 아이디는 안 됨');
  assert.equal((await client().ok('auth', 'login', 'newengid', 'eng5151')).user.role, 'ENGINEER');
  await admin.ok('engineers', 'save', { name: '중복확인기사', phone: '010-5151-7373', loginId: 'dupengid', password: 'dup5151' });
  assert.equal((await admin('engineers', 'save', { ...moved, loginId: 'dupengid' })).status, 400, '다른 기사와 같은 아이디는 불가');

  await admin.ok('users', 'create', { loginId: 'engsetmgr', password: 'engset1234', name: '기사관리실장', permissions: ['settings.manage'] });
  const mgr = client();
  await mgr.ok('auth', 'login', 'engsetmgr', 'engset1234');
  assert.equal((await mgr('engineers', 'save', { ...moved, loginId: 'mgrchanged' })).status, 403, '실장은 아이디 변경 불가');
  assert.equal((await mgr.ok('engineers', 'save', { ...moved, memo: '실장 메모' })).loginId, 'newengid', '다른 항목은 수정 가능');
});

test('로그인 주소로 구분: 기사 아이디와 직원 아이디가 같아도 됨 (/m 은 기사, 일반 화면은 직원 우선)', async () => {
  await admin.ok('users', 'create', { loginId: 'twin0955', password: 'staff0955', name: '겸직직원' });
  const e = await admin.ok('engineers', 'save', { name: '겸직기사', phone: '010-0955-0955', loginId: 'twin0955', password: 'eng0955' });
  assert.equal(e.loginId, 'twin0955', '직원과 같은 아이디로 기사 등록 가능');
  assert.equal((await admin('users', 'create', { loginId: 'twin0955', password: 'x12345', name: '중복직원' })).status, 400, '직원끼리는 중복 불가');

  const staff = client();
  assert.equal((await staff.ok('auth', 'login', 'twin0955', 'staff0955', '', 'staff')).user.role, 'MANAGER', '일반 화면 → 직원');
  const eng = client();
  assert.equal((await eng.ok('auth', 'login', 'twin0955', 'eng0955', '', 'engineer')).user.role, 'ENGINEER', '/m → 기사');
  assert.equal((await client()('auth', 'login', 'twin0955', 'eng0955', '', 'staff')).status, 400, '일반 화면에서는 직원 비밀번호');
  assert.equal((await client()('auth', 'login', 'twin0955', 'staff0955', '', 'engineer')).status, 400, '/m 에서는 기사 비밀번호');
  // 직원 계정이 없는 기사 아이디는 일반 화면에서도 기사로 (예전처럼)
  await admin.ok('engineers', 'save', { name: '기사만', phone: '010-0956-0956', loginId: 'onlyeng', password: 'only0956' });
  assert.equal((await client().ok('auth', 'login', 'onlyeng', 'only0956', '', 'staff')).user.role, 'ENGINEER');
  // /t(상담실장)는 직원 계정만 — 기사 아이디로는 안 됨
  assert.equal((await client().ok('auth', 'login', 'twin0955', 'staff0955', '', 'manager')).user.role, 'MANAGER', '/t → 직원');
  assert.equal((await client()('auth', 'login', 'onlyeng', 'only0956', '', 'manager')).status, 400, '/t 에서는 기사 로그인 불가');
  // /m 에서는 직원 계정으로 로그인 불가
  assert.equal((await client()('auth', 'login', 'admin', 'admin1234', '', 'engineer')).status, 400);
});

test('한 브라우저에서 따로 로그인: 일반 화면 · 상담실장(/t) · 기사모바일(/m) 탭이 서로의 로그인을 바꾸지 않음', async () => {
  await admin.ok('engineers', 'save', { name: '탭기사', phone: '010-0957-0957', loginId: 'tabeng', password: 'tab0957' });
  let cookie = '';
  const tab = (app) => async (service, method, ...args) => {
    const out = await handleRpc({ body: { service, method, args }, headers: { cookie, host: 'test.local', ...(app ? { 'x-vb-app': app } : {}) } });
    const set = out.headers['Set-Cookie'];
    if (set) cookie = set.split(';')[0].replace(/^uffice_session=$/, '');
    return { status: out.status, ...JSON.parse(out.body) };
  };
  const general = tab('');
  const consult = tab('manager');
  const mobile = tab('engineer');
  assert.equal((await general('auth', 'login', 'admin', 'admin1234', '', 'staff')).result.user.role, 'ADMIN');
  assert.equal((await mobile('auth', 'me')).status, 401, '기사 탭은 따로 로그인해야 함');
  assert.equal((await consult('auth', 'me')).status, 401, '상담실장 탭도 따로');
  assert.equal((await mobile('auth', 'login', 'tabeng', 'tab0957', '', 'engineer')).result.user.role, 'ENGINEER');
  assert.equal((await consult('auth', 'login', 'manager', 'manager1234', '', 'manager')).result.user.role, 'MANAGER');
  assert.equal((await general('auth', 'me')).result.user.role, 'ADMIN', '일반 탭은 그대로 관리자');
  assert.equal((await mobile('auth', 'me')).result.user.role, 'ENGINEER');
  assert.equal((await consult('auth', 'me')).result.user.role, 'MANAGER');
  // 기사 탭 로그아웃 → 다른 탭은 그대로
  await mobile('auth', 'logout');
  assert.equal((await mobile('auth', 'me')).status, 401);
  assert.equal((await general('auth', 'me')).result.user.role, 'ADMIN');
  assert.equal((await consult('auth', 'me')).result.user.role, 'MANAGER');
  // 일반 탭 로그아웃 → 상담실장 탭은 그대로
  await general('auth', 'logout');
  assert.equal((await general('auth', 'me')).status, 401);
  assert.equal((await consult('auth', 'me')).result.user.role, 'MANAGER');
  // 예전 쿠키(칸 나누기 전 기사 로그인): 기사 탭에서도 그대로 로그인 상태 (다시 로그인 안 해도 됨)
  cookie = '';
  await general('auth', 'login', 'tabeng', 'tab0957', '', 'engineer'); // 머리글 없이 = 예전 방식으로 맨 위에 기사 로그인
  assert.equal((await mobile('auth', 'me')).result.user.role, 'ENGINEER', '예전 기사 로그인은 기사 탭에서 유지');
  await general('auth', 'login', 'admin', 'admin1234', '', 'staff');
  assert.equal((await mobile('auth', 'me')).result.user.role, 'ENGINEER', '일반 탭에서 로그인해도 기사 로그인은 그대로');
});

test('수정로그: 누가 무엇을 바꿨는지 기록, 관리자만 조회, 로그인은 기록 안 함, 2주 지난 기록은 지움', async () => {
  const { getPool } = await import('../server/pg.js');
  const companyId = (await admin.ok('auth', 'me')).user.companyId;
  const who = `로그고객${Date.now() % 100000}`; // 시험 DB 에 남은 예전 기록과 섞이지 않게
  const c = await admin.ok('contracts', 'create', { ...base, customerName: who, customerPhone: '010-1212-3434' });
  const full = await admin.ok('contracts', 'get', c.id);
  await admin.ok('contracts', 'update', c.id, { ...full, customerPhone: '010-1212-9999', memo: '로그 확인', contractDate: '2026-09-28' });
  await client().ok('auth', 'login', 'admin', 'admin1234');

  const { rows } = await admin.ok('auditLogs', 'list', { q: who });
  const edit = rows.find((r) => r.action === '계약 수정');
  assert.ok(edit, '계약 수정 기록');
  assert.equal(edit.actor.loginId, 'admin');
  const item = edit.items.find((i) => i.target.startsWith(`계약 ${who}`) && i.fields);
  assert.ok(item.fields.some((f) => f.label === '계약일' && f.from === '2026-09-27' && f.to === '2026-09-28'), '업무 값은 이전 → 이후');
  const phone = item.fields.find((f) => f.label === '연락처①');
  assert.ok(phone && phone.from === undefined && phone.to === undefined, '연락처는 변경만, 값은 남기지 않음');
  assert.ok(!JSON.stringify(rows).includes('010-1212-9999'), '기록 어디에도 새 연락처 값 없음');
  assert.ok(item.fields.some((f) => f.label === '메모' && f.from === undefined));
  assert.ok(rows.some((r) => r.action === '계약 등록'));
  const all = (await admin.ok('auditLogs', 'list', {})).rows;
  assert.ok(!all.some((r) => r.call === 'auth.login'), '로그인은 기록 안 함');

  await admin.ok('users', 'create', { loginId: 'logviewmgr', password: 'logview1234', name: '로그실장' });
  const mgr = client();
  await mgr.ok('auth', 'login', 'logviewmgr', 'logview1234');
  assert.equal((await mgr('auditLogs', 'list', {})).status, 403, '실장은 조회 불가');

  // 2주 지난 기록은 다음 저장 때 지워짐
  await getPool().query(`INSERT INTO audit_logs (company_id, created_at, data) VALUES ($1, now() - interval '15 days', '{"action":"옛기록","items":[]}'::jsonb)`, [companyId]);
  await admin.ok('contracts', 'update', c.id, { ...(await admin.ok('contracts', 'get', c.id)), memo: '로그 확인2' });
  const { rows: left } = await getPool().query(`SELECT count(*)::int AS n FROM audit_logs WHERE company_id = $1 AND data->>'action' = '옛기록'`, [companyId]);
  assert.equal(left[0].n, 0);
});

test('실물 계약서 사진: 추가·보기·삭제, 최대 10장, 계약 수정·입금 변경에도 유지, 기사는 못 봄', async () => {
  const img = 'data:image/jpeg;base64,' + Buffer.from('paper-contract').toString('base64');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '종이계약', customerPhone: '010-5656-7878' });
  let v = await admin.ok('contracts', 'setPaperPhotos', c.id, { add: [img, img] });
  assert.equal(v.paperPhotoCount, 2);
  const list = await admin.ok('contracts', 'paperPhotos', c.id);
  assert.equal(list.length, 2);
  assert.equal(list[0].image, img);

  // 계약 수정(입금 줄 바뀜)에도 실물 계약서 사진은 그대로
  const full = await admin.ok('contracts', 'get', c.id);
  await admin.ok('contracts', 'update', c.id, { ...full, payments: [{ kind: '계약금', method: '현금', amount: 10000, date: '2026-10-01' }] });
  await admin.ok('contracts', 'update', c.id, { ...(await admin.ok('contracts', 'get', c.id)), payments: [] });
  assert.equal((await admin.ok('contracts', 'paperPhotos', c.id)).length, 2, '입금 정리 때 지워지지 않음');
  assert.equal((await admin.ok('contracts', 'get', c.id)).paperPhotoCount, 2);

  v = await admin.ok('contracts', 'setPaperPhotos', c.id, { remove: [list[0].id] });
  assert.equal(v.paperPhotoCount, 1);
  const tooMany = await admin('contracts', 'setPaperPhotos', c.id, { add: Array(10).fill(img) });
  assert.equal(tooMany.status, 400, '최대 10장');
  assert.equal((await admin('contracts', 'setPaperPhotos', c.id, { add: ['not-an-image'] })).status, 400);
  assert.ok((await admin.ok('contracts', 'get', c.id)).history.some((h) => h.action === '실물 계약서 사진'));

  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  assert.notEqual((await eng('contracts', 'paperPhotos', c.id)).status, 200, '기사는 사무실용 기능으로는 못 봄');
  assert.equal((await eng('engineerApp', 'paperPhotos', c.id)).status, 403, '배정 안 된 계약은 못 봄');
  // 기사에게 배정하면 기사모바일에서 보기 가능
  const gongId = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong').id;
  const cur = await admin.ok('contracts', 'get', c.id);
  await admin.ok('contracts', 'update', c.id, { ...cur, schedules: [{ date: '2027-04-12', time: '09:00', assignType: 'engineer', engineerId: gongId }] });
  const mine = await eng.ok('engineerApp', 'contract', c.id);
  assert.equal(mine.contracts.find((x) => x.id === c.id).paperPhotoCount, 1);
  const seen = await eng.ok('engineerApp', 'paperPhotos', c.id);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].image, img);
});

test('서버 연결 점검(/api/rpc GET): 비밀값은 숨기고 설정·DB 상태만 표시', async () => {
  const r = await healthReport();
  assert.equal(r.DB연결, '정상');
  assert.match(r.계정, /운영자 1개/);
  assert.equal(r.설정값.DATABASE_URL, '있음');
  assert.ok(!JSON.stringify(r).includes(process.env.SESSION_SECRET));
  assert.ok(!JSON.stringify(r).includes(process.env.INIT_SUPER_PASSWORD));
});

test('업체 주소 코드: 로그인 화면 조회, 그 업체 계정만 로그인, 코드 중복·형식 검사', async () => {
  const anon = client();
  const pub = await anon.ok('companies', 'publicInfo', 'thegood');
  assert.equal(pub.name, '더좋은집');
  assert.match(pub.periodEnd, /^\d{4}-\d{2}-\d{2}$/, '로그인 화면에 이용기간(끝나는 날) 표시');
  assert.deepEqual(Object.keys(pub).sort(), ['code', 'easyLogin', 'linkOnly', 'name', 'periodEnd', 'periodStart'], '로그인 전에는 이름·이용기간·고객 링크로만·쉬운 로그인 여부만');
  assert.equal(await anon.ok('companies', 'publicInfo', 'nope'), null);

  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const other = await sup.ok('companies', 'create', {
    company: { code: 'Other-Co', name: '다른업체', periodStart: '2026-01-01', periodEnd: '2027-12-31' },
    admin: { loginId: 'otheradmin', password: 'other1234', name: '다른관리자' },
  });
  assert.equal(other.code, 'other-co', '소문자로 저장');
  assert.equal((await sup('companies', 'create', {
    company: { code: 'thegood', name: '중복', periodStart: '2026-01-01', periodEnd: '2027-12-31' },
    admin: { loginId: 'dup1', password: 'dup12345', name: '중복' },
  })).status, 400, '이미 쓰는 코드');
  assert.equal((await sup('companies', 'update', other.id, { code: 'admin' })).status, 400, '예약어');
  assert.equal((await sup('companies', 'update', other.id, { code: '한글' })).status, 400, '형식');

  const a = client();
  assert.equal((await a('auth', 'login', 'admin', 'admin1234', 'other-co')).status, 400, '다른 업체 주소에서는 로그인 불가');
  assert.equal((await a('auth', 'login', 'admin', 'admin1234', 'nope')).status, 400, '없는 업체 주소');
  const me = await a.ok('auth', 'login', 'admin', 'admin1234', 'thegood');
  assert.equal(me.company.code, 'thegood');
  const e = client();
  assert.equal((await e('auth', 'login', 'gong', 'gong1234', 'other-co')).status, 400, '기사도 자기 업체 주소에서만');
  await e.ok('auth', 'login', 'gong', 'gong1234', 'thegood');
  await a.ok('auth', 'login', 'otheradmin', 'other1234', 'other-co');

  // 한 브라우저에서 두 업체 주소에 각각 로그인: 서로의 로그인을 바꾸지 않음 (x-vb-co 로 업체 칸을 나눔)
  {
    let cookie = '';
    const as = (co) => async (service, method, ...args) => {
      const out = await handleRpc({ body: { service, method, args }, headers: { cookie, host: 'test.local', 'x-vb-co': co } });
      const sc = out.headers['Set-Cookie'];
      if (sc) cookie = sc.split(';')[0];
      return { status: out.status, ...JSON.parse(out.body) };
    };
    const good = as('thegood');
    const oth = as('other-co');
    assert.equal((await good('auth', 'login', 'admin', 'admin1234', 'thegood')).status, 200);
    assert.equal((await oth('auth', 'me')).status, 401, '다른 업체 주소에서는 아직 로그인 전');
    assert.equal((await oth('auth', 'login', 'otheradmin', 'other1234', 'other-co')).status, 200);
    assert.equal((await good('auth', 'me')).result.user.loginId, 'admin', '첫 업체 로그인은 그대로');
    assert.equal((await oth('auth', 'me')).result.user.loginId, 'otheradmin');
    await oth('auth', 'logout');
    assert.equal((await oth('auth', 'me')).status, 401);
    assert.equal((await good('auth', 'me')).result.user.loginId, 'admin', '다른 업체 로그아웃은 영향 없음');
    // 예전 쿠키(업체 칸 없음)는 그 업체 화면에서 그대로 로그인 유지, 다른 업체 화면에서는 그 업체 계정이 아니면 로그인 안 된 것으로
    const legacy = client();
    await legacy.ok('auth', 'login', 'admin', 'admin1234');
    const legacyCookie = legacy.lastCookie.split(';')[0];
    const same = await handleRpc({ body: { service: 'auth', method: 'me', args: [] }, headers: { cookie: legacyCookie, host: 'test.local', 'x-vb-co': 'thegood' } });
    assert.equal(same.status, 200, '배포 전 로그인은 그 업체 화면에서 그대로');
    const peek = await handleRpc({ body: { service: 'auth', method: 'me', args: [] }, headers: { cookie: legacyCookie, host: 'test.local', 'x-vb-co': 'other-co' } });
    assert.equal(peek.status, 401, '다른 업체 계정 쿠키로는 그 업체 화면을 못 씀');
    assert.ok(!peek.headers['Set-Cookie'], '원래 업체 로그인은 지우지 않음');
  }
});

test('데이터 가져오기: 기사 목록 + 예전 계약 파일(중복 없이, 기사 자동 연결)', async () => {
  const { parseLegacyHtml, mapLegacyRow } = await import('../frontend/src/utils/legacyImport.js');
  const row = (no, brand, cat, name, site, date1, who1, status) => `<tr>
    <td>${no}</td><td>${brand}</td><td>${cat}</td><td>박람</td><td>시공</td><td>${status}</td><td>2026-05-01</td>
    <td>${name}(승인)</td><td>010-1111-2222</td><td>${site}</td><td>84A</td>
    <!--<td>욕실2개 + 현관</td><td>주방 벽타일</td>--><!--<td>후기 조건</td><td>실리콘 서비스</td>-->
    <td>1,000,000</td><td>할인금액 : 100,000</td><td>상품권 : 0</td><td>900,000</td><td>300,000</td><td>600,000</td>
    <td>① : ${date1}</td><td>② : </td><td>${status}</td><td>① : ${who1}</td><td>② : </td><td>현관 먼저</td><!--<td>잔금 메모</td>--><td></td><td></td><td></td></tr>`;
  const html = `<table><thead><tr><td>번호</td></tr></thead><tbody>
    ${row(9001, '더좋은집', '줄눈', '추가)가져오기고객', '시험아파트101-1001호', '2026-06-01(9:00)', '줄)가져온기사', '미정')}
    ${row(9002, '신화홈케어', '청소', '가져오기고객2', '-', '(무관)', '', '취소')}
  </tbody></table>`;
  const rows = parseLegacyHtml(html).map(mapLegacyRow);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].customerName, '가져오기고객');
  assert.deepEqual([rows[0].aptName, rows[0].dong, rows[0].ho], ['시험아파트', '101', '1001']);
  assert.equal(rows[0].schedules[0].time, '09:00');
  assert.match(rows[0].items, /욕실2개/);

  const eng = await admin.ok('imports', 'engineers', [{ name: '청)이관기사', loginId: 'importeng', phone: '010-3333-4444' }]);
  assert.equal(eng.created, 1);
  const r1 = await admin.ok('imports', 'contracts', rows);
  assert.equal(r1.created, 2, JSON.stringify(r1.errors));
  assert.deepEqual(r1.newEngineers, ['줄)가져온기사']);
  assert.deepEqual(r1.newBrands, ['신화홈케어']);
  const r2 = await admin.ok('imports', 'contracts', rows);
  assert.equal(r2.created, 0);
  assert.equal(r2.skipped, 2, '같은 예전 번호는 건너뜀');

  const list = await admin.ok('contracts', 'list', { keyword: '가져오기고객' });
  const c = (list.items || list).find((x) => x.customerName === '가져오기고객');
  assert.ok(c.schedules[0].engineerId, '시공담당 기사 연결');
  assert.equal((await manager('imports', 'contracts', rows)).status, 403, '실장은 가져오기 불가');
});

test('트래픽 절약: 가벼운 요청은 필요한 표만 읽고, 다른 데이터는 지우지 않음', async () => {
  const before = (await admin.ok('contracts', 'list', {})).length;
  const me = await admin.ok('auth', 'me');
  assert.equal(me.company.code, 'thegood');
  assert.ok((await admin.ok('teams', 'list')).length > 0, '팀 목록은 팀 표만 읽어도 나옴');
  assert.ok((await admin.ok('engineers', 'list')).length > 0);
  await admin.ok('auth', 'changePassword', 'admin1234', 'admin1234');
  const after = (await admin.ok('contracts', 'list', {})).length;
  assert.ok(before > 0);
  assert.equal(after, before, '가벼운 요청 뒤에도 계약 데이터 그대로');
});

test('할인 적용: 금액·상품권·사유 저장, 변경이력, 총액 초과 차단, 실장(금액권한 없음) 사유 숨김', async () => {
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '할인고객', customerPhone: '010-7777-1212', totalAmount: 1000000 });
  const d = await admin.ok('contracts', 'setDiscount', c.id, { discount: 100000, voucher: 50000, discountReason: '잔금 현금 할인' });
  assert.equal(d.discount, 100000);
  assert.equal(d.voucher, 50000);
  assert.equal(d.discountReason, '잔금 현금 할인');
  assert.equal(d.history.at(-1).action, '할인 적용');
  assert.equal((await admin('contracts', 'setDiscount', c.id, { discount: 2000000 })).status, 400, '총액보다 큰 할인 차단');
  const m = await manager('contracts', 'get', c.id);
  if (m.status === 200) assert.equal(m.result.discountReason, null, '금액 권한 없으면 사유도 숨김');
});

test('입금 영수증 사진: 첨부·보기·교체·삭제, 계약 목록에는 사진 없이 표시만', async () => {
  const img = 'data:image/jpeg;base64,' + Buffer.from('fake-jpeg-bytes').toString('base64');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '영수증고객', customerPhone: '010-7777-3434', totalAmount: 500000 });
  let v = await admin.ok('contracts', 'addPayment', c.id, { date: '2026-09-29', kind: '잔금', method: '카드', amount: 200000, receiptImage: img });
  const p = v.payments.at(-1);
  assert.equal(p.hasReceipt, true);
  assert.equal(p.receiptImage, undefined, '계약 데이터에는 사진을 넣지 않음');
  assert.equal((await admin.ok('contracts', 'receipt', c.id, p.id)).image, img);
  const list = await admin.ok('contracts', 'list', { keyword: '영수증고객' });
  assert.ok(!JSON.stringify(list).includes('fake'), '목록 응답에 사진 없음');
  v = await admin.ok('contracts', 'updatePayment', c.id, p.id, { ...p, amount: 210000 });
  assert.equal(v.payments.at(-1).hasReceipt, true, '사진 그대로 두고 금액만 수정');
  assert.equal((await admin('contracts', 'addPayment', c.id, { amount: 1000, receiptImage: 'data:text/html;base64,AAAA' })).status, 400, '사진 파일만 허용');
  v = await admin.ok('contracts', 'updatePayment', c.id, p.id, { ...p, receiptImage: null });
  assert.equal(v.payments.at(-1).hasReceipt, false);
  assert.equal((await admin('contracts', 'receipt', c.id, p.id)).status, 404);
});

test('계약 목록은 가볍게: 긴 글·변경이력 없이 보내고, 금액·일정은 그대로 / 상세·수정에는 전체', async () => {
  const c = await admin.ok('contracts', 'create', {
    ...base,
    customerName: '목록고객',
    customerPhone: '010-7777-5656',
    totalAmount: 800000,
    memo: '내부 메모 긴 글',
    engineerNote: '현관 비밀번호',
  });
  await admin.ok('contracts', 'addPayment', c.id, { date: '2026-09-30', kind: '계약금', method: '계좌이체', amount: 100000, memo: '입금자 홍길동' });
  const row = (await admin.ok('contracts', 'list', {})).find((x) => x.id === c.id);
  assert.ok(row, '목록에 나옴');
  for (const k of ['history', 'memo', 'engineerNote', 'happyCallMemo']) assert.equal(row[k], undefined, `목록에는 ${k} 없음`);
  assert.equal(row.totalAmount, 800000);
  assert.deepEqual(row.payments, [{ amount: 100000, method: '계좌이체', kind: '계약금' }], '입금은 금액·방법·항목만');
  assert.equal(row.esign.status, c.esign.status);
  assert.equal(row.no, c.no);
  const stats = (await admin.ok('reports', 'contracts', {})).find((x) => x.id === c.id);
  assert.equal(stats?.memo, undefined, '통계도 가볍게');
  const full = await admin.ok('contracts', 'get', c.id);
  assert.equal(full.memo, '내부 메모 긴 글', '상세에는 전체');
  assert.equal(full.engineerNote, '현관 비밀번호');
  assert.ok(full.history.length >= 2);
  // 목록 조회 뒤에도 저장된 데이터는 그대로 (가볍게 읽은 것이 저장되지 않음)
  await admin.ok('contracts', 'update', c.id, { ...full, happyCallMemo: '해피콜 완료' });
  const again = await admin.ok('contracts', 'get', c.id);
  assert.equal(again.memo, '내부 메모 긴 글');
  assert.equal(again.happyCallMemo, '해피콜 완료');
});

test('회사 매출 합계: 권한 없는 실장은 통계에 금액이 없고, 관리자가 허락하면 보임', async () => {
  const boss = client();
  await boss.ok('auth', 'login', 'admin', 'admin1234');
  await boss.ok('users', 'create', {
    role: 'MANAGER',
    loginId: 'salesmgr',
    password: 'sales1234',
    name: '상담실장',
    permissions: ['contract.view', 'contract.amount', 'stats.view'],
    dataScope: 'all',
  });
  const mgr = client();
  await mgr.ok('auth', 'login', 'salesmgr', 'sales1234');
  const rows = await mgr.ok('reports', 'contracts', {});
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.totalAmount === null && r.payments.length === 0), '통계 데이터에 금액 없음');
  const list = await mgr.ok('contracts', 'list', {});
  assert.ok(list.some((r) => r.totalAmount > 0), '계약별 금액(금액 권한)은 그대로 보임');
  const u = (await boss.ok('users', 'list')).find((x) => x.loginId === 'salesmgr');
  await boss.ok('users', 'update', u.id, { permissions: [...u.permissions, 'sales.total'] });
  await mgr.ok('auth', 'login', 'salesmgr', 'sales1234');
  assert.ok((await mgr.ok('reports', 'contracts', {})).some((r) => r.totalAmount > 0), '허락 후에는 통계 금액 보임');
});

test('입금 영수증 사진 여러 장: 추가·일부 삭제·최대 5장, 계약 수정 뒤에도 사진 수 유지', async () => {
  const img = (n) => 'data:image/jpeg;base64,' + Buffer.from(`fake-jpeg-${n}`).toString('base64');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '여러장고객', customerPhone: '010-7777-9090', totalAmount: 900000 });
  let v = await admin.ok('contracts', 'addPayment', c.id, { date: '2026-10-01', kind: '계약금', method: '카드', amount: 300000, receiptImages: [img(1), img(2)] });
  let p = v.payments.at(-1);
  assert.equal(p.receiptCount, 2);
  let r = await admin.ok('contracts', 'receipt', c.id, p.id);
  assert.deepEqual(r.images.map((x) => x.image), [img(1), img(2)]);
  v = await admin.ok('contracts', 'updatePayment', c.id, p.id, { ...p, receiptImages: [img(3)], removeReceiptIds: [r.images[0].id] });
  p = v.payments.at(-1);
  assert.equal(p.receiptCount, 2, '1장 지우고 1장 추가');
  r = await admin.ok('contracts', 'receipt', c.id, p.id);
  assert.deepEqual(r.images.map((x) => x.image), [img(2), img(3)]);
  const tooMany = await admin('contracts', 'updatePayment', c.id, p.id, { ...p, receiptImages: [img(4), img(5), img(6), img(7)] });
  assert.equal(tooMany.status, 400, '5장 넘으면 거절');
  const full = await admin.ok('contracts', 'get', c.id);
  const fp = full.payments.find((x) => x.id === p.id);
  const after = await admin.ok('contracts', 'update', c.id, { ...full, payments: full.payments.map((x) => (x.id === p.id ? { ...x, receiptCount: 0, hasReceipt: false } : x)) });
  assert.equal(after.payments.find((x) => x.id === fp.id).receiptCount, 2, '화면 값과 관계없이 실제 사진 수 유지');
  assert.equal((await admin.ok('contracts', 'receipt', c.id, p.id)).images.length, 2);
});

test('계약 수정 화면 입금 줄 사진: paymentPhotos 로 추가·삭제, 변경이력 기록', async () => {
  const img = (n) => 'data:image/jpeg;base64,' + Buffer.from(`pay-photo-${n}`).toString('base64');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '줄사진고객', customerPhone: '010-7777-8080', totalAmount: 500000, payments: [{ date: '2026-10-01', kind: '계약금', method: '카드', amount: 100000 }] });
  const pid = c.payments[0].id;
  let v = await admin.ok('contracts', 'paymentPhotos', c.id, pid, { add: [img(1), img(2)] });
  assert.equal(v.payments[0].receiptCount, 2);
  assert.equal(v.history.at(-1).action, '영수증 사진 변경');
  const r = await admin.ok('contracts', 'receipt', c.id, pid);
  v = await admin.ok('contracts', 'paymentPhotos', c.id, pid, { remove: [r.images[0].id] });
  assert.equal(v.payments[0].receiptCount, 1);
  assert.equal((await manager('contracts', 'paymentPhotos', c.id, pid, { add: [img(3)] })).status >= 400, true, '권한 없는 실장 차단');
});

test('고객 참고사항: 저장·이력, 서명 링크(고객)에는 보이고 내부 메모는 숨김, 서명 후 고쳐도 다시 서명 안 받음', async () => {
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '참고고객', customerPhone: '010-7777-4545', memo: '내부 메모', customerNote: '시공 후 24시간 물 사용 금지' });
  assert.equal(c.customerNote, '시공 후 24시간 물 사용 금지');
  const { url } = await admin.ok('contracts', 'requestSign', c.id);
  const token = url.split('/sign/')[1];
  const anon = client();
  const view = await anon.ok('esign', 'getByToken', token);
  assert.equal(view.contract.customerNote, '시공 후 24시간 물 사용 금지', '고객 화면에 보임');
  assert.equal(view.contract.memo, undefined, '내부 메모는 숨김');
  await anon.ok('esign', 'sign', token, { signerName: '참고고객', signature: 'data:image/png;base64,AAAA', agreed: true });
  const full = await admin.ok('contracts', 'get', c.id);
  const u = await admin.ok('contracts', 'update', c.id, { ...full, customerNote: '바뀐 안내', totalAmount: (full.totalAmount || 0) + 10000 });
  assert.equal(u.esign.status, '서명완료', '서명 뒤 고쳐도 서명완료 그대로');
  assert.equal((await anon.ok('esign', 'getByToken', token)).contract.customerNote, '바뀐 안내', '보낸 서명 링크도 그대로 열림 (고친 내용으로)');
  assert.ok(u.history.at(-1).changes.some((ch) => ch.label === '고객 참고사항'));
  const row = (await admin.ok('contracts', 'list', {})).find((x) => x.id === c.id);
  assert.equal(row.customerNote, undefined, '목록에는 안 보냄');
});

test('서명 링크가 계속 열림: 다시 요청 전 예전 링크, 고객확인페이지 값으로 /e 열기, 서명 링크 값으로 고객확인페이지 열기, 예전에 풀린 서명 되돌리기', async () => {
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '링크고객', customerPhone: '010-7878-1212', category: '나노코팅' });
  const first = (await admin.ok('contracts', 'requestSign', c.id)).url.split('/sign/')[1];
  const second = (await admin.ok('contracts', 'requestSign', c.id)).url.split('/sign/')[1];
  assert.notEqual(first, second);
  const anon = client();
  assert.equal((await anon.ok('esign', 'getByToken', first)).contract.id, c.id, '다시 요청하기 전에 보낸 링크도 열림');
  const { token: custToken } = await admin.ok('contracts', 'customerLink', c.id);
  assert.equal((await anon.ok('esign', 'getByToken', custToken)).contract.id, c.id, '계약완료 알림톡 값(고객확인페이지)으로 /e 열어도 계약서');
  await anon.ok('esign', 'sign', first, { signerName: '링크고객', signature: 'data:image/png;base64,QkJC', agreed: true });
  assert.equal((await admin.ok('contracts', 'get', c.id)).esign.status, '서명완료', '예전 링크로 서명해도 됨');
  const phone = client();
  assert.ok((await phone.ok('customerApp', 'linkLogin', second)).contracts.some((x) => x.id === c.id), '서명 링크 값으로 고객확인페이지 열기');
  assert.equal((await client()('esign', 'getByToken', 'no-such-token')).status, 404);
  // 알림톡: 화면이 링크 값(#{ecode})을 비운 채 보내도 서버가 채움 → /e/?q= 빈 링크로 나가지 않음
  await admin.ok('notifications', 'send', { contractId: c.id, template: '계약완료', templateKey: '계약완료', variables: { 고객명: '링크고객', ecode: '' }, buttons: [{ name: '내 계약 확인', url: 'https://veritybase.vercel.app/thegood/c/?q=' }], target: '고객', brand: '더좋은집', receiverName: '링크고객', receiverPhone: '010-7878-1212', message: 'x' });
  await admin.ok('notifications', 'send', { contractId: c.id, template: '서명요청', templateKey: '서명요청', variables: { 고객명: '링크고객', ecode: 'wrong-value' }, buttons: [], target: '고객', brand: '더좋은집', receiverName: '링크고객', receiverPhone: '010-7878-1212', message: 'x' });
  const logs = await admin.ok('notifications', 'history', c.id);
  const [doneLog, signLog] = logs.slice(-2);
  assert.equal(doneLog.variables.ecode, custToken, '계약완료: 비어 있으면 고객확인페이지 값');
  assert.ok(doneLog.buttons[0].url.endsWith(`?q=${custToken}`), '기록된 버튼 주소에도 값');
  assert.equal(signLog.variables.ecode, second, '서명요청: 이 계약 것이 아닌 값이면 지금 서명 링크 값');
  for (const v of [doneLog.variables.ecode, signLog.variables.ecode]) assert.equal((await client().ok('esign', 'getByToken', v)).contract.id, c.id, '보낸 값으로 /e 열림');

  // 예전 규칙으로 서명이 풀린 계약 → 서명완료로 되돌림 (한 번만)
  const d = await admin.ok('contracts', 'create', { ...base, customerName: '풀린고객', customerPhone: '010-7878-3434', category: '나노코팅' });
  const tk = (await admin.ok('contracts', 'requestSign', d.id)).url.split('/sign/')[1];
  await anon.ok('esign', 'sign', tk, { signerName: '풀린고객', signature: 'data:image/png;base64,Q0ND', agreed: true });
  const pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  await pgc.query(`UPDATE contracts SET data = jsonb_set(data, '{esign}', (data->'esign') || '{"status":"미발송","token":null}'::jsonb || jsonb_build_object('previousSignedAt', data->'esign'->'signedAt')) WHERE id = $1`, [d.id]);
  await pgc.query(`UPDATE companies SET data = data - 'signRestored'`);
  await pgc.end();
  assert.equal((await admin.ok('contracts', 'get', d.id)).esign.status, '미발송');
  const r = await admin.ok('contracts', 'repairCustomerLinks');
  assert.ok(r.restored >= 1);
  const back = await admin.ok('contracts', 'get', d.id);
  assert.equal(back.esign.status, '서명완료', '서명완료로 되돌림');
  assert.ok(back.esign.token && back.esign.signature, '링크 값·서명 이미지 있음');
  assert.equal((await admin.ok('contracts', 'repairCustomerLinks')).restored, 0, '두 번째는 할 일 없음');
});

test('목록 변경 확인(listCached): 그대로면 목록 없이 응답, 수정·입금·휴지통·권한이 바뀌면 새 목록', async () => {
  const first = await admin.ok('contracts', 'listCached', {}, '');
  assert.ok(first.rows.length > 0 && first.version);
  const same = await admin.ok('contracts', 'listCached', {}, first.version);
  assert.equal(same.unchanged, true, '바뀐 게 없으면 목록 안 보냄');
  assert.equal(same.rows, undefined);
  const c = first.rows[0];
  const full = await admin.ok('contracts', 'get', c.id);
  await admin.ok('contracts', 'update', c.id, { ...full, memo: `${full.memo || ''} 변경확인` });
  const afterEdit = await admin.ok('contracts', 'listCached', {}, first.version);
  assert.ok(afterEdit.rows, '수정 후에는 새 목록');
  await admin.ok('contracts', 'moveToTrash', [c.id]);
  const afterTrash = await admin.ok('contracts', 'listCached', {}, afterEdit.version);
  assert.ok(afterTrash.rows && !afterTrash.rows.some((r) => r.id === c.id), '휴지통 이동 반영');
  await admin.ok('contracts', 'restore', [c.id]);
  const other = await admin.ok('contracts', 'listCached', { brand: '더좋은집' }, afterTrash.version);
  assert.ok(other.rows, '검색 조건이 다르면 새 목록');
  const mine = await manager.ok('contracts', 'listCached', {}, first.version);
  assert.ok(mine.rows, '다른 계정은 같은 확인표를 써도 새 목록');

  // 빠른 확인(계약 요약만 읽기)과 전체 읽기가 같은 확인표를 만들어야 함
  const base1 = await admin.ok('contracts', 'listCached', {}, '');
  assert.equal((await admin.ok('contracts', 'listCached', {}, base1.version)).unchanged, true, '전체 → 빠른 확인 일치');
  const mine2 = await manager.ok('contracts', 'listCached', {}, '');
  assert.equal((await manager.ok('contracts', 'listCached', {}, mine2.version)).unchanged, true, '본인 건만 보는 실장도 일치');
  // 입금 등록도 변경으로 잡힘
  const target = base1.rows.find((r) => !r.deletedAt);
  await admin.ok('contracts', 'addPayment', target.id, { date: '2026-10-01', kind: '잔금', method: '현금', amount: 1000 });
  const afterPay = await admin.ok('contracts', 'listCached', {}, base1.version);
  assert.ok(afterPay.rows, '입금 후 새 목록');
  assert.equal((await admin.ok('contracts', 'listCached', {}, afterPay.version)).unchanged, true);
  // 실장도 전체 계약을 보므로 다른 사람이 등록한 계약도 목록에 새로 나타남
  const mineNow = await manager.ok('contracts', 'listCached', {}, '');
  await admin.ok('contracts', 'create', { ...base, customerName: '남의계약', customerPhone: '010-8282-9393' });
  const mineAfter = await manager.ok('contracts', 'listCached', {}, mineNow.version);
  assert.ok(mineAfter.rows && mineAfter.rows.some((r) => r.customerName === '남의계약' && r.readOnly), '다른 사람 계약도 (보기만) 나타남');
});

test('줄눈·청소 한 장 계약서: 같은 고객(이름+전화)·같은 브랜드끼리 한 링크로 서명, 코팅·다른 브랜드·이미 서명한 건은 따로', async () => {
  const site = { ...base, customerName: '한장고객', customerPhone: '010-6060-1212', aptName: '한장아파트', dong: '102', ho: '303' };
  const a = await admin.ok('contracts', 'create', { ...site, category: '줄눈', totalAmount: 500000, customerNote: '줄눈 안내' });
  const b = await admin.ok('contracts', 'create', { ...site, category: '청소', totalAmount: 300000, customerNote: '청소 안내' });
  const otherSite = await admin.ok('contracts', 'create', { ...site, ho: '404', category: '청소' }); // 같은 고객이어도 다른 호수 → 따로
  const other = await admin.ok('contracts', 'create', { ...site, customerPhone: '010-6060-9999', category: '청소' }); // 전화번호 다르면 따로
  const coat = await admin.ok('contracts', 'create', { ...site, category: '나노코팅' }); // 코팅은 같은 현장이어도 따로
  const otherBrand = await admin.ok('contracts', 'create', { ...site, brand: '더스타트', category: '청소' }); // 브랜드가 다르면 따로

  const before = await admin.ok('contracts', 'signBundle', b.id);
  assert.deepEqual(before.contracts.map((c) => c.id), [a.id, b.id], '서명 전: 같은 고객(이름+전화)·같은 현장의 줄눈·청소 함께');
  assert.deepEqual((await admin.ok('contracts', 'signBundle', otherSite.id)).contracts.map((c) => c.id), [otherSite.id], '다른 현장은 계약서 따로');
  assert.equal(before.token, null, '아직 링크 없음');

  const { token, count } = await admin.ok('contracts', 'requestSign', a.id);
  assert.equal(count, 2);
  const anon = client();
  const view = await anon.ok('esign', 'getByToken', token);
  assert.deepEqual(view.contracts.map((c) => c.category), ['줄눈', '청소']);
  assert.deepEqual(view.contracts.map((c) => c.customerNote || ''), ['줄눈 안내', '청소 안내']);
  assert.ok(view.contracts.every((c) => c.memo === undefined && c.history === undefined));
  assert.equal((await admin.ok('contracts', 'signBundle', b.id)).token, token, '청소 쪽에서 봐도 같은 링크');

  const img = 'data:image/png;base64,QUJD';
  await anon.ok('esign', 'sign', token, { signerName: '한장고객', signature: img, agreed: true });
  for (const id of [a.id, b.id]) {
    const c = await admin.ok('contracts', 'get', id);
    assert.equal(c.esign.status, '서명완료');
    assert.equal(c.esign.signature, img, '두 계약 모두 서명 이미지 저장');
  }
  assert.equal((await admin.ok('contracts', 'get', other.id)).esign.status, '미발송', '전화번호가 다른 고객은 그대로');
  assert.equal((await admin.ok('contracts', 'get', coat.id)).esign.status, '미발송', '코팅은 따로');
  assert.equal((await admin.ok('contracts', 'get', otherBrand.id)).esign.status, '미발송', '다른 브랜드는 따로');
  assert.deepEqual((await admin.ok('contracts', 'signBundle', coat.id)).contracts.map((c) => c.id), [coat.id], '코팅 계약서는 한 장 따로');
  const again = await anon.ok('esign', 'getByToken', token);
  assert.ok(again.contracts.every((c) => c.esign.status === '서명완료' && c.esign.signature === img), '서명 후 다시 열면 둘 다 서명 표시');
  const r = await anon('esign', 'sign', token, { signerName: '한장고객', signature: img, agreed: true });
  assert.notEqual(r.status, 200, '두 번 서명 불가');

  // 서명 후 청소를 하나 더 추가 → 새 요청에는 서명 안 된 것만
  const c3 = await admin.ok('contracts', 'create', { ...site, category: '청소' });
  const later = await admin.ok('contracts', 'signBundle', c3.id);
  assert.deepEqual(later.contracts.map((c) => c.id), [c3.id], '이미 서명한 줄눈·청소는 다시 서명하지 않음');
  const signedView = await admin.ok('contracts', 'signBundle', a.id);
  assert.deepEqual(signedView.contracts.map((c) => c.id), [a.id, b.id], '서명한 계약서는 함께 서명한 묶음으로 보임');
  assert.equal((await admin.ok('contracts', 'get', otherSite.id)).esign.status, '미발송', '다른 현장은 서명 안 됨 (따로 받음)');
  assert.ok(signedView.contracts.every((c) => c.esign.signature === img));
  // 계약 번호가 잘못 오면 서버 오류(500)가 아니라 '찾을 수 없음' 안내
  for (const bad of ['abc', null, '']) {
    const r = await admin('contracts', 'signBundle', bad);
    assert.equal(r.status, 404, `번호 ${JSON.stringify(bad)}`);
  }
});

test('계약 조건: 서명할 때 조건을 계약에 함께 보관 (나중에 조건을 바꿔도 서명한 계약서는 그대로)', async () => {
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '약관고객', customerPhone: '010-3434-5656', category: '나노코팅' });
  const { token } = await admin.ok('contracts', 'requestSign', c.id);
  await client().ok('esign', 'sign', token, { signerName: '약관고객', signature: 'data:image/png;base64,QQ==', agreed: true });
  const signed = await admin.ok('contracts', 'get', c.id);
  assert.ok(Array.isArray(signed.esign.terms) && signed.esign.terms.length > 0, '서명 당시 조건 저장');
});

test('계약조건 (운영자 화면): 업체·브랜드별 저장, 구분에 맞는 조건만 서명 보관, 운영자만, 비우면 기본으로', async () => {
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const myCompanyId = (await admin.ok('auth', 'me')).user.companyId;
  const st = await sup.ok('companies', 'termsSettings');
  const mine = st.companies.find((x) => x.id === myCompanyId);
  assert.ok(mine && mine.brands.includes(base.brand), '업체 브랜드 목록');
  assert.ok(mine.terms[base.brand].length > 0, '입력 전에도 지금 쓰는 조건이 보임');

  const terms = ['중요 조항: 갑과 을은 성실히 이행한다.', '[줄눈]\n*줄눈 AS 1년', '[청소]\n*청소 당일 검수'];
  await sup.ok('companies', 'saveContractTerms', { companyId: myCompanyId, brand: base.brand, terms });
  assert.equal((await admin('companies', 'saveContractTerms', { companyId: myCompanyId, brand: base.brand, terms })).status, 403, '업체 관리자는 불가');
  assert.equal((await admin('companies', 'termsSettings')).status, 403);
  assert.equal((await sup('companies', 'saveContractTerms', { companyId: myCompanyId, brand: '없는브랜드', terms })).status, 400);

  // 줄눈 계약: 중요 조항 + [줄눈]만 서명 때 보관, 서명 화면에도 이 브랜드 조건 전달
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '조건고객', customerPhone: '010-4545-6767', category: '줄눈' });
  const { token } = await admin.ok('contracts', 'requestSign', c.id);
  const view = await client().ok('esign', 'getByToken', token);
  assert.deepEqual(view.company.contractTerms[base.brand], terms);
  await client().ok('esign', 'sign', token, { signerName: '조건고객', signature: 'data:image/png;base64,QQ==', agreed: true });
  assert.deepEqual((await admin.ok('contracts', 'get', c.id)).esign.terms, [terms[0], terms[1]]);

  // 나노코팅처럼 맞는 구분이 없으면 중요 조항만
  const n = await admin.ok('contracts', 'create', { ...base, customerName: '코팅고객', customerPhone: '010-4545-8989', category: '나노코팅' });
  const t2 = (await admin.ok('contracts', 'requestSign', n.id)).token;
  await client().ok('esign', 'sign', t2, { signerName: '코팅고객', signature: 'data:image/png;base64,QQ==', agreed: true });
  assert.deepEqual((await admin.ok('contracts', 'get', n.id)).esign.terms, [terms[0]]);

  // 비우면 기본 조건으로, 서명한 계약서는 그대로
  await sup.ok('companies', 'saveContractTerms', { companyId: myCompanyId, brand: base.brand, terms: [] });
  const after = await sup.ok('companies', 'termsSettings');
  assert.equal(after.companies.find((x) => x.id === myCompanyId).saved[base.brand], false);
  assert.deepEqual((await admin.ok('contracts', 'get', c.id)).esign.terms, [terms[0], terms[1]]);
});

test('직원 계정 일괄 등록: 실장은 기본 권한, 시공팀은 기사모바일 계정, 중복·형식 오류는 건너뜀', async () => {
  const rows = [
    { name: '가져온실장', loginId: '0638', password: '0709', department: '상담팀', position: '실장' },
    { name: '가져온기사', loginId: 'impeng', password: '5874', department: '시공팀', position: '' },
    { name: '중복', loginId: 'admin', password: '1234', department: '본사', position: '' },
    { name: '짧은비번', loginId: 'shortpw', password: '12', department: '', position: '' },
    { name: '청)이관기사', loginId: 'importeng2', password: '1234', department: '시공팀', position: '', phone: '010-0000-0000' },
  ];
  await admin.ok('users', 'create', { loginId: 'impmgr', password: 'impmgr1234', name: '가져오기확인' });
  const mgr = client();
  await mgr.ok('auth', 'login', 'impmgr', 'impmgr1234');
  assert.equal((await mgr('imports', 'users', rows)).status, 403, '관리자만');
  const r = await admin.ok('imports', 'users', rows);
  assert.equal(r.created, 1);
  assert.equal(r.engineers, 2);
  const moved = (await admin.ok('engineers', 'list', { includeInactive: true })).filter((e) => e.name === '청)이관기사');
  assert.equal(moved.length, 1, "머리글('청)')이 붙은 이름도 같은 기사로 찾아 새로 만들지 않음");
  assert.equal(moved[0].loginId, 'importeng2');
  const s3 = client();
  assert.equal((await s3.ok('auth', 'login', 'importeng2', '1234', '', 'engineer')).user.role, 'ENGINEER');
  assert.equal(r.skipped, 1);
  assert.equal(r.errors.length, 1);
  const u = (await admin.ok('users', 'list')).find((x) => x.loginId === '0638');
  assert.equal(u.role, 'MANAGER');
  assert.equal(u.department, '상담팀');
  assert.ok(u.permissions.includes('contract.view') && !u.permissions.includes('contract.amount'), '기본 권한');
  const s1 = client();
  assert.equal((await s1.ok('auth', 'login', '0638', '0709')).user.name, '가져온실장');
  const s2 = client();
  assert.equal((await s2.ok('auth', 'login', 'impeng', '5874')).user.role, 'ENGINEER');
  // 다시 올려도 중복 안 됨
  const again = await admin.ok('imports', 'users', rows.slice(0, 1));
  assert.equal(again.created, 0);
  assert.equal(again.skipped, 1);
  // 비밀번호만 바꾸기: 실장은 바뀌고, 관리자 계정(admin)은 그대로
  const reset = await admin.ok('imports', 'users', [{ ...rows[0], password: '1234' }, { ...rows[2], password: '1234' }], { resetPassword: true });
  assert.equal(reset.updated, 1);
  assert.equal(reset.skipped, 1);
  assert.equal((await client().ok('auth', 'login', '0638', '1234')).user.name, '가져온실장');
  assert.equal((await client()('auth', 'login', 'admin', '1234')).status, 400, '관리자 비밀번호는 안 바뀜');
});

test('상품 일괄 등록: 붙여넣은 목록을 상품으로, 빈 품목은 짐작, 노출 N 은 비활성, 다시 올려도 중복 없음', async () => {
  const tag = Date.now() % 100000;
  const rows = [
    { name: `가져온패키지${tag}`, kind: '패키지', category: '줄눈', detail: '욕실 2곳 바닥', visible: true },
    { name: `가져온코팅${tag}`, kind: '추가시공품목', category: '', detail: '샤워부스 유리 코팅', visible: false },
    { name: `이상한구분${tag}`, kind: '없는구분', category: '없는품목', detail: '', visible: 'Y' },
  ];
  const mgr = client();
  await mgr.ok('auth', 'login', 'impmgr', 'impmgr1234');
  assert.equal((await mgr('imports', 'products', rows)).status, 403, '관리자만');
  const r = await admin.ok('imports', 'products', rows);
  assert.equal(r.created, 3);
  const list = (await admin.ok('products', 'list', { includeInactive: true })).filter((p) => p.name.endsWith(String(tag)));
  const by = (n) => list.find((p) => p.name.startsWith(n));
  assert.equal(by('가져온패키지').category, '줄눈');
  assert.equal(by('가져온패키지').price, 0);
  assert.equal(by('가져온코팅').category, '나노코팅', '빈 품목은 이름·내용으로 짐작');
  assert.equal(by('가져온코팅').visible, false);
  assert.equal(by('이상한구분').kind, '패키지');
  assert.equal(by('이상한구분').category, '줄눈');
  const visible = await admin.ok('products', 'list');
  assert.ok(!visible.some((p) => p.name === `가져온코팅${tag}`), '노출 N 은 계약서 상품목록에 안 보임');
  const again = await admin.ok('imports', 'products', rows);
  assert.equal(again.created, 0);
  assert.equal(again.skipped, 3);
});

test('아파트 일괄 등록: 새 아파트 등록, 지역 빈 아파트는 지역만 채움, 같은 이름(띄어쓰기 무시)은 건너뜀', async () => {
  const tag = Date.now() % 100000;
  await admin.ok('apartments', 'save', { sido: '', sigungu: '', name: `지역없는단지${tag}` });
  const rows = [
    { sido: '경기도', sigungu: '성남시 수정구', name: `새단지${tag}` },
    { sido: '강원특별자치도', sigungu: '강릉시', name: `지역없는 단지${tag}` },
    { sido: '경기도', sigungu: '성남시 수정구', name: `새 단지${tag}` },
  ];
  const mgr = client();
  await mgr.ok('auth', 'login', 'impmgr', 'impmgr1234');
  assert.equal((await mgr('apartments', 'importMany', rows)).status, 403, '관리자만');
  const r = await admin.ok('apartments', 'importMany', rows);
  assert.deepEqual(r, { created: 1, updated: 1, skipped: 1 });
  const list = (await admin.ok('apartments', 'list')).filter((a) => a.name.endsWith(String(tag)));
  assert.equal(list.length, 2);
  const filled = list.find((a) => a.name.startsWith('지역없는'));
  assert.deepEqual([filled.sido, filled.sigungu], ['강원특별자치도', '강릉시']);
  assert.deepEqual(await admin.ok('apartments', 'importMany', rows), { created: 0, updated: 0, skipped: 3 }, '다시 올려도 중복 없음');
});

test('시연 샘플 계약: 운영자만, 가짜 번호(010-0000)·변경이력 없음·수정로그 없음, 샘플만 지움', async () => {
  const sup = client();
  await sup.ok('auth', 'login', 'super', process.env.INIT_SUPER_PASSWORD);
  const companyId = (await admin.ok('auth', 'me')).company.id;
  assert.equal((await admin('contracts', 'sampleAdd', companyId, 5)).status, 403, '업체 관리자는 불가');
  const mine = await admin.ok('contracts', 'create', { ...base, customerName: '진짜계약', customerPhone: '010-8282-1212' });
  const logsBefore = (await admin.ok('auditLogs', 'list', {})).rows.length;
  const r = await sup.ok('contracts', 'sampleAdd', companyId, 5);
  assert.equal(r.created, 5);
  const list = await admin.ok('contracts', 'list', {});
  const samples = list.filter((c) => /^010-0000-/.test(c.customerPhone));
  assert.ok(samples.length >= 5, '010-0000 번호');
  const one = await admin.ok('contracts', 'get', samples[0].id);
  assert.equal(one.history.length, 0, '변경이력 없음');
  assert.equal((await admin.ok('auditLogs', 'list', {})).rows.length, logsBefore, '수정로그 없음');
  const cleared = await sup.ok('contracts', 'sampleClear', companyId);
  assert.ok(cleared.removed >= 5);
  const after = await admin.ok('contracts', 'list', {});
  assert.ok(!after.some((c) => /^010-0000-/.test(c.customerPhone)), '샘플은 모두 지움');
  assert.ok(after.some((c) => c.id === mine.id), '직접 등록한 계약은 그대로');
});

test('AS관리: 보낸 계약은 AS관리에만, AS 완료해도 AS관리에 남고 재발하면 회차가 쌓임, 변경이력 남김', async () => {
  const c = await admin.ok('contracts', 'create', { ...base, customerName: 'AS고객', customerPhone: '010-5656-7878' });
  assert.equal((await admin('contracts', 'setAs', [c.id], true, { request: '' })).status, 400, 'AS 요청 내용 필수');
  await admin.ok('contracts', 'setAs', [c.id], true, { date: '2026-10-20', request: '욕실 줄눈 들뜸' });
  assert.ok(!(await admin.ok('contracts', 'list', {})).some((x) => x.id === c.id), '계약관리 목록에서 빠짐');
  const info = (await admin.ok('contracts', 'list', { as: true })).find((x) => x.id === c.id).asInfo;
  assert.deepEqual([info.date, info.request], ['2026-10-20', '욕실 줄눈 들뜸'], 'AS 접수 내용');
  assert.ok((await admin.ok('contracts', 'list', { as: true })).some((x) => x.id === c.id), 'AS관리 목록에 있음');
  const got = await admin.ok('contracts', 'get', c.id);
  assert.ok(got.asAt, 'AS 표시');
  assert.equal(got.history.at(-1).action, 'AS관리로 이동');
  // AS 완료: AS관리에 그대로 두고 완료 표시만
  await admin.ok('contracts', 'setAs', [c.id], false);
  assert.ok(!(await admin.ok('contracts', 'list', {})).some((x) => x.id === c.id), 'AS 완료해도 계약관리로 안 돌아감');
  const done = (await admin.ok('contracts', 'list', { as: true })).find((x) => x.id === c.id);
  assert.ok(done, 'AS관리에 그대로');
  assert.equal(done.asInfo, null, '처리 중 회차 없음 = 완료');
  assert.ok(done.asLogs[0].doneAt, '1회차에 완료일');
  // 재발: 다시 AS 접수 → 2회차, 처리 중 추가 접수 → 3회차
  await admin.ok('contracts', 'setAs', [c.id], true, { request: '같은 곳 재발' });
  await admin.ok('contracts', 'setAs', [c.id], true, { request: '현관도 추가' });
  const again = await admin.ok('contracts', 'get', c.id);
  assert.equal(again.asLogs.length, 3, 'AS 회차가 쌓임');
  assert.equal(again.asInfo.request, '현관도 추가');
  assert.deepEqual(again.asLogs.map((l) => !!l.doneAt), [true, false, false]);
});

test('AS 사진: 접수하면서 사진 첨부(한 건·여러 건), 회차별로 보기, 입금을 바꿔도 사진은 그대로', async () => {
  const img = (n) => 'data:image/jpeg;base64,' + Buffer.from(`as-photo-${n}`).toString('base64');
  const one = await admin.ok('contracts', 'create', { ...base, customerName: 'AS사진고객', customerPhone: '010-7171-2323', payments: [{ date: '2026-10-01', kind: '계약금', method: '계좌이체', amount: 10000 }] });
  const two = await admin.ok('contracts', 'create', { ...base, customerName: 'AS사진고객2', customerPhone: '010-7171-2424' });
  assert.equal((await admin('contracts', 'setAs', [one.id], true, { request: '들뜸', photos: [1, 2, 3, 4, 5, 6].map(img) })).status, 400, '최대 5장');
  assert.equal((await admin('contracts', 'setAs', [one.id], true, { request: '들뜸', photos: ['not-an-image'] })).status, 400, '사진만');
  await admin.ok('contracts', 'setAs', [one.id], true, { request: '욕실 들뜸', photos: [img(1), img(2)] });
  await admin.ok('contracts', 'setAs', [one.id], true, { request: '현관 추가' }); // 2회차는 사진 없이
  await admin.ok('contracts', 'setAs', [one.id, two.id], true, { request: '함께 접수', photos: [img(3)] }); // 여러 건 한꺼번에
  const got = await admin.ok('contracts', 'get', one.id);
  assert.deepEqual(got.asLogs.map((l) => l.photoCount || 0), [2, 0, 1], '회차마다 사진 장수');
  assert.deepEqual((await admin.ok('contracts', 'asPhotos', one.id, 0)).map((r) => r.image), [img(1), img(2)], '1회차 사진');
  assert.equal((await admin.ok('contracts', 'asPhotos', one.id, 1)).length, 0);
  assert.deepEqual((await admin.ok('contracts', 'asPhotos', two.id, 0)).map((r) => r.image), [img(3)], '여러 건 접수 → 각 계약에 사진');
  assert.ok(!JSON.stringify(await admin.ok('contracts', 'list', { as: true })).includes(img(1)), '목록에는 사진을 싣지 않음');
  // 입금을 지워도(영수증 정리) AS 사진은 남음
  await admin.ok('contracts', 'removePayment', one.id, got.payments[0].id);
  assert.equal((await admin.ok('contracts', 'asPhotos', one.id)).length, 3, '입금 정리와 무관');
});

test('동명이인: 이름이 같아도 전화번호가 다르면 다른 계약자·다른 계약서, 전화번호 없으면 현장까지 같아야 같은 계약자', async () => {
  const p = { ...base, brand: '더좋은집', category: '줄눈' };
  const a = await admin.ok('contracts', 'create', { ...p, customerName: '동명이', customerPhone: '010-8181-0001', aptName: '가아파트', dong: '1', ho: '1' });
  const b = await admin.ok('contracts', 'create', { ...p, customerName: '동명이', customerPhone: '010-8181-0002', aptName: '나아파트', dong: '2', ho: '2' });
  assert.notEqual(a.customerId, b.customerId, '번호 다른 동명이인 = 다른 계약자');
  // 가족이 같은 번호를 써도 이름이 다르면 다른 계약자
  const fam = await admin.ok('contracts', 'create', { ...p, customerName: '가족이', customerPhone: '010-8181-0001', aptName: '가아파트', dong: '1', ho: '1' });
  assert.notEqual(fam.customerId, a.customerId, '같은 번호·다른 이름 = 다른 계약자');
  // 같은 사람(이름+번호)은 같은 계약자
  const a2 = await admin.ok('contracts', 'create', { ...p, category: '청소', customerName: '동 명이', customerPhone: '01081810001', aptName: '가아파트', dong: '1', ho: '1' });
  assert.equal(a2.customerId, a.customerId, '띄어쓰기·하이픈 차이는 같은 사람');
  assert.deepEqual((await admin.ok('contracts', 'signBundle', a.id)).contracts.map((c) => c.id), [a.id, a2.id], '본인 줄눈·청소는 한 장');
  assert.deepEqual((await admin.ok('contracts', 'signBundle', b.id)).contracts.map((c) => c.id), [b.id], '동명이인 계약은 섞이지 않음');
  const g = await admin.ok('contracts', 'group', a.id);
  assert.equal(g.customer.name, '동명이');
  assert.ok(!g.otherContracts.some((c) => c.id === b.id || c.id === fam.id), '다른 사람 계약이 계약자 탭에 안 나옴');
  // 같은 사람이 나중에 또 계약: 같은 계약자로 쌓이고, 계약서는 그날 계약한 것끼리만 한 장
  const later = await admin.ok('contracts', 'create', { ...p, contractDate: '2026-12-20', customerName: '동명이', customerPhone: '010-8181-0001', aptName: '마아파트', dong: '5', ho: '5' });
  assert.equal(later.customerId, a.customerId, '재계약 = 같은 계약자');
  assert.deepEqual((await admin.ok('contracts', 'signBundle', later.id)).contracts.map((c) => c.id), [later.id], '다른 날 계약은 따로 서명');
  assert.ok((await admin.ok('contracts', 'group', a.id)).otherContracts.some((c) => c.id === later.id), '계약자 탭에 같은 사람의 다른 계약');
});

test('계약자 연결 바로잡기: 예전에 번호만으로 잘못 묶인 계약을 이름+번호로 다시 연결 (한 번만)', async () => {
  const x = await admin.ok('contracts', 'create', { ...base, customerName: '연결갑', customerPhone: '010-9292-0001' });
  const y = await admin.ok('contracts', 'create', { ...base, customerName: '연결을', customerPhone: '010-9292-0001' });
  // 예전 방식으로 잘못 묶인 상태를 만듦 (을의 계약이 갑의 계약자에 연결)
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query(`UPDATE contracts SET data = jsonb_set(data, '{customerId}', to_jsonb($1::bigint)) WHERE id = $2`, [x.customerId, y.id]);
  await c.query(`UPDATE companies SET data = data - 'customerLinksFixed'`);
  await c.end();
  assert.equal((await admin.ok('contracts', 'get', y.id)).customerId, x.customerId);
  const r = await admin.ok('contracts', 'repairCustomerLinks');
  assert.ok(r.fixed >= 1);
  const fixed = await admin.ok('contracts', 'get', y.id);
  assert.notEqual(fixed.customerId, x.customerId, '을의 계약은 을의 계약자로');
  assert.equal((await admin.ok('contracts', 'group', y.id)).customer.name, '연결을');
  assert.equal((await admin.ok('contracts', 'repairCustomerLinks')).fixed, 0, '두 번째는 할 일 없음');
});

test('박람회 일정: 이름·장소, 관리자는 바로·실장은 권한 받아야 등록·전체 보기, 권한 없으면 본인 것만, 기사는 본인 것만, 여러 날, 수정·삭제', async () => {
  const me = (await manager.ok('auth', 'me')).user;
  const adminMe = (await admin.ok('auth', 'me')).user;
  const eng = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong');
  const gong = client(); await gong.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  assert.equal((await admin('fairs', 'save', { date: '2026-12-05', name: '', place: '', staffIds: [me.id] })).status, 400, '이름 필수');
  assert.equal((await admin('fairs', 'save', { date: '2026-12-05', name: '지제역 필해링턴', staffIds: [], engineerIds: [] })).status, 400, '가는 사람 필수');
  assert.equal((await admin('fairs', 'save', { date: '2026-12-05', endDate: '2026-12-01', name: 'x', staffIds: [me.id] })).status, 400, '끝나는 날짜가 앞이면 안 됨');
  // 관리자만 가는 박람회 / 실장+기사가 가는 박람회
  const onlyAdmin = await admin.ok('fairs', 'save', { date: '2026-12-05', name: '관리자 박람회', place: '서울', staffIds: [adminMe.id] });
  const f = await admin.ok('fairs', 'save', { date: '2026-12-05', endDate: '2026-12-07', name: '지제역 필해링턴', place: '수원', staffIds: [me.id, 999999], engineerIds: [eng.id, 999999] });
  assert.equal(f.label, '지제역 필해링턴 (수원)');
  assert.deepEqual(f.staff.map((x) => x.name), [me.name], '없는 사람은 빠짐');
  assert.deepEqual(f.engineers.map((x) => x.name), [eng.name]);
  // 실장: 본인이 포함된 것만 (관리자 박람회는 안 보임), 여러 날 박람회는 기간이 겹치면
  const seen = await manager.ok('fairs', 'list', { from: '2026-12-06', to: '2026-12-06' });
  assert.deepEqual(seen.map((x) => x.id), [f.id], '본인 것만');
  assert.equal((await manager.ok('fairs', 'list', { from: '2026-12-05', to: '2026-12-05' })).some((x) => x.id === onlyAdmin.id), false, '남의 박람회는 안 보임');
  assert.equal((await manager.ok('fairs', 'list', { from: '2026-12-08', to: '2026-12-31' })).some((x) => x.id === f.id), false);
  assert.equal((await admin.ok('fairs', 'list', { from: '2026-12-05', to: '2026-12-05' })).length, 2, '관리자는 전부');
  // 기사: 기사모바일에서 본인이 포함된 것만
  const mineEng = await gong.ok('engineerApp', 'myFairs', { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(mineEng.map((x) => x.label), ['지제역 필해링턴 (수원)']);
  // 실장은 권한이 없으면 등록·수정·삭제 불가 → 관리자가 사용자관리에서 권한 주면 가능
  assert.ok(!(await manager.ok('auth', 'me')).user.permissions.includes('fair.manage'), '실장 기본 권한에는 없음');
  assert.equal((await manager('fairs', 'save', { date: '2026-12-10', name: '실장 등록', staffIds: [me.id] })).status, 403);
  assert.equal((await manager('fairs', 'remove', f.id)).status, 403);
  const u = (await admin.ok('users', 'list')).find((x) => x.id === me.id);
  await admin.ok('users', 'update', u.id, { permissions: [...u.permissions, 'fair.manage'] });
  assert.equal((await manager.ok('fairs', 'list', { from: '2026-12-05', to: '2026-12-05' })).length, 2, '박람회 권한을 받은 실장은 전체 박람회를 봄');
  const mine = await manager.ok('fairs', 'save', { date: '2026-12-10', name: '실장 등록', staffIds: [me.id] });
  await manager.ok('fairs', 'save', { id: mine.id, date: '2026-12-11', name: '실장 등록 (바뀜)', place: '평택', staffIds: [me.id] });
  assert.equal((await manager.ok('fairs', 'list', { from: '2026-12-11', to: '2026-12-11' })).find((x) => x.id === mine.id).label, '실장 등록 (바뀜) (평택)');
  // 예전 화면(장소 한 칸)으로 보내도 이름으로 저장
  const old = await admin.ok('fairs', 'save', { date: '2026-12-20', place: '예전 방식', staffIds: [adminMe.id] });
  assert.equal(old.name, '예전 방식');
  for (const x of [mine.id]) await manager.ok('fairs', 'remove', x);
  for (const x of [f.id, onlyAdmin.id, old.id]) await admin.ok('fairs', 'remove', x);
  assert.equal((await admin.ok('fairs', 'list', { from: '2026-12-01', to: '2026-12-31' })).length, 0, '삭제됨');
  await admin.ok('users', 'update', u.id, { permissions: u.permissions }); // 다른 시험에 영향 없게 되돌림
});

test('상품 줄: 상품명 없이 금액만 있는 줄은 저장을 막고(금액이 사라지지 않게), 완전히 빈 줄은 무시', async () => {
  const bad = await admin('contracts', 'create', { ...base, customerName: '빈줄고객', customerPhone: '010-9191-8282', lineItems: [{ name: '', qty: 1, unitPrice: 300000 }] });
  assert.equal(bad.status, 400);
  assert.match(bad.error.message, /상품명/);
  const ok = await admin.ok('contracts', 'create', { ...base, customerName: '빈줄고객', customerPhone: '010-9191-8282', lineItems: [{ name: '줄눈', qty: 1, unitPrice: 300000 }, { name: '', qty: 1, unitPrice: 0 }] });
  assert.equal(ok.lineItems.length, 1);
  assert.equal(ok.totalAmount, 300000);
});

test('기사모바일 계약 상세: 본인 배정 계약만, 단가·내부 메모·이력은 숨김', async () => {
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234');
  const [s] = await eng.ok('engineerApp', 'mySchedules', { from: '2000-01-01', to: '2100-12-31' });
  const full = await admin.ok('contracts', 'get', s.contractId);
  await admin.ok('contracts', 'update', s.contractId, { ...full, memo: '내부 메모', customerNote: '고객 안내', engineerNote: '기사 전달', lineItems: [{ name: '욕실', qty: 2, unitPrice: 300000 }] });
  const g = await eng.ok('engineerApp', 'contract', s.contractId);
  assert.equal(g.selectedId, s.contractId);
  const d = g.contracts.find((x) => x.id === s.contractId);
  assert.ok(g.contracts.every((x) => x.schedules.some((y) => y.mine)), '같은 현장이라도 내 배정 계약만');
  assert.equal(typeof d.amounts.balance, 'number', '잔금 요약만');
  assert.equal(d.customerNote, '고객 안내');
  assert.equal(d.engineerNote, '기사 전달');
  assert.deepEqual(d.lineItems, [{ name: '욕실', detail: '', qty: 2 }], '단가 없음');
  assert.equal(d.memo, undefined);
  assert.equal(d.history, undefined);
  assert.equal(d.payments, undefined);
  assert.ok(d.schedules.some((x) => x.mine && x.stepIndex === s.stepIndex));

  const other = await admin.ok('contracts', 'create', { ...base, customerName: '남의계약', customerPhone: '010-2323-4545' });
  assert.equal((await eng('engineerApp', 'contract', other.id)).status, 403, '배정 안 된 계약은 차단');
});

test('통계 시공기사별: 시공일 기준 기사마다 배정·완료·구분별 완료, 취소 제외', async () => {
  const engs = await admin.ok('engineers', 'list');
  const en = engs[0];
  const sch = (date, extra = {}) => ({ date, ampm: 'AM', assignType: 'engineer', engineerId: String(en.id), ...extra });
  const mk = (category, schedules, extra = {}) =>
    admin.ok('contracts', 'create', { ...base, customerName: `기사통계${category}`, customerPhone: '010-8181-0000', category, schedules, ...extra });
  const from = '2031-03-01', to = '2031-03-31';
  const a = await mk('줄눈', [sch('2031-03-05'), sch('2031-03-20')], { totalAmount: 1000000, discount: 100000, payments: [{ date: '2031-02-01', kind: '계약금', method: '계좌이체', amount: 200000 }] }); // 같은 기사 1·2차
  await mk('청소', [sch('2031-03-06')]);
  const x = await mk('줄눈', [sch('2031-03-07')]);
  await admin.ok('contracts', 'update', a.id, { ...(await admin.ok('contracts', 'get', a.id)), status: '시공완료', completedDate: '2031-03-05' });
  await admin.ok('contracts', 'update', x.id, { ...(await admin.ok('contracts', 'get', x.id)), status: '취소', canceledDate: '2031-03-01', cancelReason: '고객 취소' });

  const rows = await admin.ok('reports', 'engineers', { from, to });
  const r = rows.find((y) => y.name === en.name);
  assert.equal(r.assigned, 3, '기간 안 회차만, 취소 제외');
  assert.equal(r.done, 2);
  assert.deepEqual(r.byCategory, { 줄눈: 2 });
  assert.equal(r.jobs.length, 3);
  assert.deepEqual(r.doneAmounts, { total: 1000000, discount: 100000, deposit: 200000, paid: 200000, balance: 700000 }, '같은 계약 두 회차여도 금액은 한 번');
  assert.equal(r.jobs.filter((j) => j.money).length, 2, '두 번째 회차는 금액 없음');
  const boss = client();
  await boss.ok('auth', 'login', 'admin', 'admin1234');
  await boss.ok('users', 'create', { role: 'MANAGER', loginId: 'engstatmgr', password: 'engstat1234', name: '통계실장', permissions: ['contract.view', 'contract.amount', 'stats.view'], dataScope: 'all' });
  const mgr = client();
  await mgr.ok('auth', 'login', 'engstatmgr', 'engstat1234');
  const m = (await mgr.ok('reports', 'engineers', { from, to })).find((y) => y.name === en.name);
  assert.equal(m.done, 2);
  assert.ok(m.amounts === undefined && m.jobs.every((j) => j.money === undefined), '매출 합계 권한 없는 실장은 금액 없음');
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234');
  assert.equal((await eng('reports', 'engineers', { from, to })).status, 403, '기사 계정은 통계 불가');
});

test('통계 시공기사별: 1차·2차 담당이 다른 계약은 금액을 공동 줄에 한 번만 (기사 합 + 공동 = 전체)', async () => {
  const [e1, e2] = await admin.ok('engineers', 'list');
  const sch = (date, en) => ({ date, ampm: 'AM', assignType: 'engineer', engineerId: String(en.id) });
  const from = '2032-05-01', to = '2032-05-31';
  const mk = (schedules, totalAmount) => admin.ok('contracts', 'create', { ...base, customerName: '공동시공', customerPhone: '010-9191-0000', category: '줄눈', schedules, totalAmount });
  await mk([sch('2032-05-03', e1)], 500000); // e1 단독
  const both = await mk([sch('2032-05-04', e1), sch('2032-05-10', e2)], 900000); // e1·e2 공동

  const rows = await admin.ok('reports', 'engineers', { from, to });
  const r1 = rows.find((r) => r.name === e1.name);
  const r2 = rows.find((r) => r.name === e2.name);
  const shared = rows.find((r) => r.shared);
  assert.equal(r1.assigned, 2, '건수는 각 기사에 그대로');
  assert.equal(r2.assigned, 1);
  assert.equal(r1.amounts.total, 500000, 'e1 은 단독 계약 금액만');
  assert.equal(r2.amounts.total, 0);
  assert.equal(shared.amounts.total, 900000, '공동 계약은 공동 줄에 한 번');
  assert.deepEqual(shared.jobs.map((j) => j.contractId), [both.id]);
  assert.deepEqual(shared.jobs[0].engineers.sort(), [e1.name, e2.name].sort());
  const sum = rows.reduce((t, r) => t + r.amounts.total, 0);
  assert.equal(sum, 1400000, '기사별 + 공동 = 전체 (중복 없음)');
  assert.ok(r1.jobs.find((j) => j.contractId === both.id).sharedWith, '기사 목록에는 공동 표시');
});

test('알림톡 발송 기록: 비즈고 연결 전에는 기록만(MOCK), 템플릿 빈칸만 저장', async () => {
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '알림고객', customerPhone: '010-5656-7878' });
  const log = await admin.ok('notifications', 'send', {
    contractId: c.id, template: '서명요청', templateKey: '서명요청',
    variables: { 고객명: '알림고객', ecode: 'abc', 엉뚱한값: 'x' }, buttons: [{ name: '계약서 확인·서명', url: 'https://veritybase.vercel.app/e/?q=abc' }],
    target: '고객', brand: '더좋은집', receiverName: '알림고객', receiverPhone: '010-5656-7878', message: '알림고객님, 계약 내용을 확인하시고 서명해 주세요.',
  });
  assert.deepEqual(Object.keys(log.variables), ['고객명', 'ecode'], '템플릿에 있는 빈칸만');
  const { token: ct } = await admin.ok('contracts', 'customerLink', c.id);
  assert.equal(log.variables.ecode, ct, '이 계약 것이 아닌 링크 값(abc)은 서버가 진짜 값으로 바꿈 (서명 요청 전이면 고객확인페이지 값)');
  assert.equal(log.result, 'MOCK', '키 없으면 기록만');
});

test('고객모바일: 이름+휴대폰 로그인, 알림톡 링크로 바로 로그인, 내 계약만·내부 정보 숨김, 직원 로그인과 따로', async () => {
  const site = { ...base, customerName: '모바일 고객', customerPhone: '010-4242-1111', customerPhone2: '010-4242-2222', memo: '내부 메모', customerNote: '고객 안내' };
  const a = await admin.ok('contracts', 'create', { ...site, category: '줄눈', totalAmount: 800000, payments: [{ date: '2026-09-27', kind: '계약금', method: '계좌이체', amount: 100000 }] });
  await admin.ok('contracts', 'create', { ...site, category: '청소', totalAmount: 300000 });
  await admin.ok('contracts', 'create', { ...site, customerName: '다른 고객', category: '줄눈' }); // 같은 번호·다른 이름 → 제외

  const cust = client();
  assert.equal((await cust('customerApp', 'me')).status, 401, '로그인 전');
  assert.notEqual((await cust('customerApp', 'login', 'thegood', '모바일 고객', '010-0000-0000')).status, 200, '번호 틀리면 실패');
  const me = await cust.ok('customerApp', 'login', 'THEGOOD', '모바일고객', '01042422222'); // 띄어쓰기·하이픈·연락처② 무관
  assert.deepEqual(me.contracts.map((c) => c.category).sort(), ['줄눈', '청소']);
  const j = me.contracts.find((c) => c.category === '줄눈');
  assert.equal(j.amounts.balance, 700000);
  assert.equal(j.amounts.deposit, 100000);
  assert.equal(j.customerNote, '고객 안내');
  assert.equal(j.memo, undefined, '내부 메모 없음');
  assert.equal(j.payments, undefined, '입금 상세 없음');

  // 직원: 알림톡용 링크 → 다른 기기에서 누르면 바로 로그인
  const { token, url } = await admin.ok('contracts', 'customerLink', a.id);
  assert.match(url, /\/thegood\/c\/[\w-]+$/);
  assert.equal((await admin.ok('contracts', 'customerLink', a.id)).token, token, '같은 링크 유지');
  const phone = client();
  const viaLink = await phone.ok('customerApp', 'linkLogin', token);
  assert.equal(viaLink.contracts.length, 2);
  assert.notEqual((await client()('customerApp', 'linkLogin', 'wrong-token')).status, 200);

  // 직원이 같은 브라우저에서 고객 링크를 열어도 직원 로그인 유지
  await admin.ok('customerApp', 'linkLogin', token);
  assert.equal((await admin.ok('auth', 'me')).user.loginId, 'admin');
  await admin.ok('customerApp', 'logout');
  assert.equal((await admin.ok('auth', 'me')).user.loginId, 'admin', '고객 로그아웃해도 직원은 그대로');
  assert.equal((await phone('auth', 'me')).status, 401, '고객 로그인으로 직원 화면 불가');
  assert.equal((await phone.ok('customerApp', 'me')).contracts.length, 2, '직원 확인 실패 후에도 고객 로그인 유지');
});

test('비즈고 알림톡: 키는 Authorization 헤더로, 템플릿 자동 치환 형식, 발신프로필 자동 조회·직접 입력, 운영자만', async () => {
  const http = await import('node:http');
  const seen = [];
  const mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
      res.setHeader('content-type', 'application/json');
      if (req.headers.authorization !== 'test-key') return res.end(JSON.stringify({ common: { authCode: 'A101', authResult: 'invalid key' } }));
      if (req.url.startsWith('/api/comm/v1/account/kakao/sender/profiles')) {
        return res.end(JSON.stringify({ common: { authCode: 'A000' }, data: { code: 'A000', data: { channels: [{ senderKey: 'SK123', channelName: '더 좋은집', channelId: '@thegood7777', status: 'A' }] } } }));
      }
      if (req.url.startsWith('/api/comm/v1/report/inquiry/')) {
        return res.end(JSON.stringify({ common: { authCode: 'A000' }, data: { code: 'A000', data: { report: [{ msgKey: 'MK1', serviceType: 'ALIMTALK', reportCode: '30007', reportText: 'invalid sender key', reportTime: '2026-10-12T13:30:05+09:00' }] } } }));
      }
      res.end(JSON.stringify({ common: { authCode: 'A000' }, data: { code: 'A000', data: { msgKeys: ['MK1'] } } }));
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  process.env.BIZGO_BASE_URL = `http://127.0.0.1:${mock.address().port}`;
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const myCompanyId = (await admin.ok('auth', 'me')).user.companyId;
  try {
    delete process.env.BIZGO_API_KEY;
    assert.equal((await sup.ok('notifications', 'gatewayStatus')).configured, false, '키 없음');

    process.env.BIZGO_API_KEY = 'test-key';
    const st = await sup.ok('notifications', 'gatewayStatus');
    assert.ok(st.companies.some((c) => c.id === myCompanyId), '업체 목록 포함');
    assert.equal(st.configured, true);
    assert.deepEqual(st.senders.map((s) => s.channelId), ['@thegood7777']);
    assert.equal(st.senders[0].senderKey, 'SK123');

    const r = await sup.ok('notifications', 'testSend', { to: '010-2222-3333', templateCode: 'togisa_start01', replaceWords: { 시공일: '2026-10-20' }, channel: '@thegood7777' });
    assert.equal(r.msgKey, 'MK1');
    const sent = seen.find((x) => x.url === '/api/comm/v1/send/omni');
    assert.equal(sent.auth, 'test-key', '접두어 없이 키만');
    assert.deepEqual(sent.body.destinations, [{ to: '01022223333', replaceWords: { 시공일: '2026-10-20' } }]);
    assert.deepEqual(sent.body.messageFlow, [{ alimtalk: { senderKey: 'SK123', templateCode: 'togisa_start01', sendType: 'template' } }]);

    process.env.BIZGO_API_KEY = 'wrong';
    const bad = await sup('notifications', 'testSend', { to: '01022223333', templateCode: 'x' });
    assert.notEqual(bad.status, 200);
    assert.match(bad.error.message, /A101/);

    // 계약 화면 알림톡: 브랜드별 템플릿 코드가 있어야 실제 발송
    process.env.BIZGO_API_KEY = 'test-key';
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '실발송', customerPhone: '010-7777-1212' });
    const msg = { contractId: c.id, template: '계약완료', templateKey: '계약완료', variables: { 고객명: '실발송', ecode: 'CT' }, target: '고객', brand: '더좋은집', receiverName: '실발송', receiverPhone: '010-7777-1212', message: 'x' };
    const noCode = await admin('notifications', 'send', msg);
    assert.equal(noCode.status, 400);
    assert.match(noCode.error.message, /템플릿 코드가 없습니다/);
    await sup.ok('notifications', 'saveAlimtalkSettings', { companyId: myCompanyId, brands: { 더좋은집: { channel: '@thegood7777', codes: { 계약완료: 'contract_good10' } } } });
    const sentLog = await admin.ok('notifications', 'send', msg);
    assert.equal(sentLog.result, 'SENT');
    assert.equal(sentLog.templateCode, 'contract_good10');
    const last = seen.filter((x) => x.url === '/api/comm/v1/send/omni').at(-1);
    assert.deepEqual(last.body.messageFlow[0].alimtalk, { senderKey: 'SK123', templateCode: 'contract_good10', sendType: 'template' });
    const { token: realCt } = await admin.ok('contracts', 'customerLink', c.id);
    assert.deepEqual(last.body.destinations[0].replaceWords, { 고객명: '실발송', ecode: realCt }, '링크 값은 서버가 이 계약의 진짜 값으로');
    assert.equal((await sup.ok('notifications', 'gatewayStatus')).companies.find((x) => x.id === myCompanyId).brands.더좋은집.codes.계약완료, 'contract_good10');

    // 발신프로필 키를 직접 넣으면 목록 조회 없이 그 키로
    const before = seen.length;
    const direct = 'a'.repeat(20) + '0123456789abcdef0123';
    await sup.ok('notifications', 'testSend', { to: '01022223333', templateCode: 't1', replaceWords: {}, senderKey: direct });
    assert.equal(seen.slice(before).filter((x) => x.url.includes('sender/profiles')).length, 0);
    assert.equal(seen.at(-1).body.messageFlow[0].alimtalk.senderKey, direct);

    // 템플릿 코드를 발신프로필 키 칸에 잘못 넣으면 보내기 전에 거절
    const sentCount = seen.length;
    const wrongKey = await sup('notifications', 'testSend', { to: '01022223333', templateCode: 'togisa_start01', replaceWords: {}, senderKey: 'togisa_start01' });
    assert.equal(wrongKey.status, 400);
    assert.match(wrongKey.error.message, /발신프로필 키 형식/);
    assert.equal(seen.length, sentCount, '비즈고에 보내지 않음');
    assert.equal((await sup('notifications', 'saveAlimtalkSettings', { companyId: myCompanyId, brands: { 더좋은집: { senderKey: 'togisa_start01' } } })).status, 400);

    // 도착 결과 조회: 리포트 코드 10000 아니면 실패
    const rep = await sup.ok('notifications', 'testResult', 'MK1');
    assert.equal(rep[0].reportCode, '30007');
    assert.equal(rep[0].ok, false);
    assert.equal(seen.at(-1).url, '/api/comm/v1/report/inquiry/MK1');
    assert.equal((await admin('notifications', 'testResult', 'MK1')).status, 403);

    assert.equal((await admin('notifications', 'gatewayStatus')).status, 403, '업체 관리자는 불가');
    assert.equal((await admin('notifications', 'testSend', { to: '01022223333', templateCode: 'x' })).status, 403);
    assert.equal((await admin('notifications', 'saveAlimtalkSettings', { companyId: myCompanyId, brands: {} })).status, 403);

    const mgr = client();
    await mgr.ok('auth', 'login', 'engstatmgr', 'engstat1234');
    assert.equal((await mgr('notifications', 'gatewayStatus')).status, 403, '실장은 불가');
    assert.equal((await mgr('notifications', 'saveAlimtalkSettings', { companyId: myCompanyId, brands: {} })).status, 403);
  } finally {
    delete process.env.BIZGO_API_KEY;
    delete process.env.BIZGO_BASE_URL;
    mock.close();
  }
});

test('알림톡: 따로 권한 없이 계약을 볼 수 있는 직원이면 모든 알림톡 발송, 기사는 불가', async () => {
  await admin.ok('users', 'create', { loginId: 'talkmgr', password: 'talkmgr1234', name: '알림톡실장', permissions: ['contract.view'], dataScope: 'all' });
  const mgr = client();
  await mgr.ok('auth', 'login', 'talkmgr', 'talkmgr1234');
  const [c] = await admin.ok('contracts', 'list', {});
  const msg = { contractId: c.id, brand: '더좋은집', receiverName: '고객', receiverPhone: '010-1234-5678', message: '안내', target: '고객' };
  assert.equal((await mgr.ok('notifications', 'send', { ...msg, template: '서명요청', templateKey: '서명요청' })).templateKey, '서명요청');
  assert.equal((await mgr.ok('notifications', 'send', { ...msg, template: '계약완료', templateKey: '계약완료' })).templateKey, '계약완료');
  assert.equal((await mgr.ok('notifications', 'send', { ...msg, template: '기사배정', templateKey: '기사배정_고객' })).templateKey, '기사배정_고객');
  assert.ok((await mgr.ok('notifications', 'history', c.id)).length >= 3);
  await admin.ok('engineers', 'save', { name: '알림톡기사', phone: '010-5252-6363', loginId: 'talkeng', password: 'talkeng1234' });
  const eng = client();
  await eng.ok('auth', 'login', 'talkeng', 'talkeng1234');
  assert.equal((await eng('notifications', 'send', { ...msg, template: '계약완료', templateKey: '계약완료' })).status, 403, '기사는 불가');
});

test('현장 서명: 계약 등록 권한만 있어도 서명 요청(등록 직후 그 자리에서), 묶음 계약 번호를 돌려줌', async () => {
  await admin.ok('users', 'create', { loginId: 'onsitemgr', password: 'onsite1234', name: '현장서명실장', permissions: ['contract.view', 'contract.create'], dataScope: 'all' });
  const mgr = client();
  await mgr.ok('auth', 'login', 'onsitemgr', 'onsite1234');
  const base = { brand: '더좋은집', customerName: '현장서명고객', customerPhone: '010-8282-9393', aptName: '현장서명아파트', dong: '1', ho: '101', contractDate: '2026-11-03', workType: '시공', receptionType: '박람회' };
  const a = await mgr.ok('contracts', 'create', { ...base, category: '줄눈' });
  const b = await mgr.ok('contracts', 'create', { ...base, category: '청소' });
  const r = await mgr.ok('contracts', 'requestSign', a.id);
  assert.deepEqual([...r.ids].sort((x, y) => x - y), [a.id, b.id].sort((x, y) => x - y), '줄눈·청소는 한 장으로');
  await admin.ok('users', 'create', { loginId: 'viewonlymgr', password: 'viewonly1234', name: '조회만실장', permissions: ['contract.view'], dataScope: 'all' });
  const v = client();
  await v.ok('auth', 'login', 'viewonlymgr', 'viewonly1234');
  assert.equal((await v('contracts', 'requestSign', a.id)).status, 403, '조회만 가능하면 서명 요청 불가');
});

test('계약 등록 → 계약자관리 자동 등록 (이름·연락처①②·주소=현장), 같은 번호면 기존 계약자에 연결하고 빈 칸만 채움', async () => {
  const base = { brand: '더좋은집', contractDate: '2026-11-03', workType: '시공', receptionType: '박람회', category: '줄눈' };
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '자동계약자', customerPhone: '010-6161-7272', customerPhone2: '010-6161-8383', aptName: '자동힐스', dong: '101', ho: '1203' });
  let [cust] = await admin.ok('customers', 'list', '010-6161-7272');
  assert.equal(cust.id, c.customerId);
  assert.equal(cust.name, '자동계약자');
  assert.equal(cust.phone2, '010-6161-8383');
  assert.equal(cust.address1, '자동힐스 101동 1203호');
  assert.equal(cust.contractCount, 1);
  await admin.ok('contracts', 'create', { ...base, category: '청소', customerName: '자동계약자', customerPhone: '010-6161-7272', aptName: '자동힐스', dong: '101', ho: '1203' });
  const all = await admin.ok('customers', 'list', '010-6161-7272');
  assert.equal(all.length, 1, '같은 번호는 계약자 하나');
  assert.equal(all[0].contractCount, 2);
});

test('수정로그 제외: 고객 서명, 상품 등록·수정·삭제, 아파트 가져오기', async () => {
  const tag = `${Date.now() % 1000000}`; // 시험 DB 에 남은 예전 기록과 섞이지 않게
  const logs = async (q) => (await admin.ok('auditLogs', 'list', { q })).rows;
  const p = await admin.ok('products', 'save', { name: `로그제외상품${tag}`, kind: '패키지', category: '줄눈', price: 100000 });
  await admin.ok('products', 'save', { ...p, price: 120000 });
  await admin.ok('products', 'remove', p.id);
  assert.equal((await logs(`로그제외상품${tag}`)).length, 0, '상품은 안 남음');
  await admin.ok('apartments', 'importMany', [{ name: `로그제외아파트${tag}`, sido: '서울특별시', sigungu: '강남구' }]);
  assert.equal((await logs(`로그제외아파트${tag}`)).length, 0, '아파트 가져오기는 안 남음');
  const who = `로그서명${tag}`;
  const c = await admin.ok('contracts', 'create', { brand: '더좋은집', customerName: who, customerPhone: '010-4747-5858', aptName: '로그아파트', contractDate: '2026-11-03', workType: '시공', receptionType: '박람회', category: '줄눈' });
  const { token } = await admin.ok('contracts', 'requestSign', c.id);
  await client().ok('esign', 'sign', token, { signerName: who, signature: `data:image/png;base64,${'A'.repeat(200)}`, agreed: true });
  const rows = await logs(who);
  assert.ok(rows.some((r) => r.call === 'contracts.create'), '계약 등록은 남음');
  assert.ok(!rows.some((r) => r.call === 'esign.sign'), '고객 서명은 안 남음');
});

test('수정로그: 예전에 남은 고객 서명·상품·아파트 가져오기 기록도 목록에서 숨김', async () => {
  const { getPool } = await import('../server/pg.js');
  const companyId = (await admin.ok('auth', 'me')).user.companyId;
  const tag = `예전기록${Date.now() % 1000000}`;
  for (const call of ['esign.sign', 'products.save', 'products.remove', 'imports.products', 'apartments.importMany', 'contracts.update']) {
    await getPool().query(`INSERT INTO audit_logs (company_id, data) VALUES ($1, $2::jsonb)`, [companyId, JSON.stringify({ action: `${tag} ${call}`, call, actor: { name: '시험' }, items: [] })]);
  }
  const { rows } = await admin.ok('auditLogs', 'list', { q: tag });
  assert.deepEqual(rows.map((r) => r.call), ['contracts.update'], '계약 수정만 보임');
});

test('기사 시공 기록: 시공완료 때 범위(완료·미시공)·자재 → 누가·언제와 함께 저장, 사무실 수정에도 유지, 다른 상태면 지움', async () => {
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234');
  const engId = (await eng.ok('auth', 'me')).user.engineerId;
  const c = await admin.ok('contracts', 'create', {
    ...base,
    customerName: '범위고객',
    customerPhone: '010-3434-5656',
    category: '줄눈',
    lineItems: [{ name: '진아리채2', detail: '진아리채2 : 욕실2곳 바닥(빅라이언)+현관s.v(폴리) + 욕조벽ㄷ자(폴리)', qty: 1, unitPrice: 500000 }],
    items: '베란다 줄눈',
    schedules: [{ date: '2026-12-15', time: '10:00', assignType: 'engineer', engineerId: engId }],
  });
  const mine = (await eng.ok('engineerApp', 'mySchedules', { from: '2026-12-15', to: '2026-12-15' })).find((x) => x.contractId === c.id);
  assert.deepEqual(mine.scope, [
    { group: '진아리채2', parts: ['욕실2곳 바닥(빅라이언)', '현관s.v(폴리)', '욕조벽ㄷ자(폴리)'] },
    { group: '추가 시공내용', parts: ['베란다 줄눈'] },
  ], "상세품목을 '+'로 나누고 '상품명 :' 머리는 뺌");
  await eng.ok('engineerApp', 'report', {
    contractId: c.id,
    stepIndex: 0,
    mobileStatus: '시공완료',
    memo: '',
    items: [
      { text: '욕실2곳 바닥(빅라이언)', done: true, material: '빅라이언 화이트', worker: '' },
      { text: '현관s.v(폴리)', done: true, material: '크린파파 위너스', color: '101', worker: '김민수 팀장' },
      { text: '욕조벽ㄷ자(폴리)', done: false },
      { text: '베란다 줄눈', done: true },
    ],
    material: '빅라이언 화이트',
    helpers: '김민수 팀장',
    note: '욕조벽은 절반만, 나머지 다음 방문',
  });
  let got = await admin.ok('contracts', 'get', c.id);
  const rec = got.schedules[0].workRecord;
  assert.deepEqual(rec.undone, ['욕조벽ㄷ자(폴리)']);
  assert.equal(rec.material, '빅라이언 화이트');
  assert.equal(rec.note, '욕조벽은 절반만, 나머지 다음 방문', '직접 적은 시공 내용');
  assert.equal(rec.helpers, '김민수 팀장', '함께한 사람');
  assert.deepEqual(rec.items[1], { text: '현관s.v(폴리)', done: true, material: '크린파파 위너스', color: '101', worker: '김민수 팀장' }, '항목별 자재·번호·작업자');
  assert.ok(got.history.some((h) => h.changes?.some((x) => x.label === '완료' && x.to.includes('크린파파 위너스 101번'))), '변경이력: 자재 101번');
  assert.deepEqual(rec.done, ['욕실2곳 바닥(빅라이언)', '현관s.v(폴리)', '베란다 줄눈']);
  assert.ok(rec.by && rec.at, '누가·언제');
  assert.ok(got.history.some((h) => h.changes?.some((x) => x.label === '미시공')), '변경이력에도 남음');
  await admin.ok('contracts', 'update', c.id, { ...got, memo: '사무실 수정' });
  got = await admin.ok('contracts', 'get', c.id);
  assert.equal(got.schedules[0].workRecord?.material, '빅라이언 화이트', '사무실이 계약을 고쳐도 유지');
  await eng.ok('engineerApp', 'report', { contractId: c.id, stepIndex: 0, mobileStatus: '시공연기요청', memo: '' });
  got = await admin.ok('contracts', 'get', c.id);
  assert.equal(got.schedules[0].workRecord, undefined, '시공완료가 아니면 지움');
});

test('일정관리설정: 시공 자재 목록 저장 (빈 줄·중복 제거), 기사 화면에서도 보임', async () => {
  const cur = await admin.ok('scheduleSettings', 'get');
  assert.ok(Array.isArray(cur.materials) && cur.materials.length > 0, '기본 자재 목록');
  const saved = await admin.ok('scheduleSettings', 'save', { ...cur, materials: ['크린파파 위너스', '', '빅라이언', '빅라이언 ', '케라폭시'] });
  assert.deepEqual(saved.materials, ['크린파파 위너스', '빅라이언', '케라폭시']);
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234');
  assert.deepEqual((await eng.ok('auth', 'me')).company.scheduleSettings.materials, ['크린파파 위너스', '빅라이언', '케라폭시']);
  await admin.ok('scheduleSettings', 'save', cur);
});

test('로그인 주소별 첫 화면 이름 (링크 미리보기·홈 화면): /업체, /t, /m, /c', async () => {
  const { pageMeta, injectMeta, manifestFor, validCode } = await import('../server/page.js');
  const html = '<html><head><title>VerityBase - 계약관리</title><link rel="manifest" href="/manifest.webmanifest" /><meta name="apple-mobile-web-app-title" content="VerityBase" /></head><body></body></html>';
  const m = pageMeta('thegood', 'm', '더좋은집');
  assert.equal(m.title, '기사모바일 · 더좋은집 VerityBase');
  assert.equal(m.short, '더좋은집 기사');
  assert.equal(pageMeta('thegood', 't', '더좋은집').short, '더좋은집 상담');
  assert.equal(pageMeta('thegood', '', '더좋은집').title, '일반화면 · 더좋은집 VerityBase');
  assert.equal(pageMeta('thegood', 'c', '더좋은집').title, '내 계약 확인 · 더좋은집');
  const out = injectMeta(html, m);
  assert.match(out, /<title>기사모바일 · 더좋은집 VerityBase<\/title>/);
  assert.match(out, /apple-mobile-web-app-title" content="더좋은집 기사"/);
  assert.match(out, /og:title" content="기사모바일 · 더좋은집 VerityBase"/);
  assert.match(out, /rel="manifest" href="\/api\/page\?manifest=1&amp;code=thegood&amp;kind=m"/);
  assert.deepEqual([manifestFor(m).short_name, manifestFor(m).start_url], ['더좋은집 기사', '/thegood/m']);
  // 앱 설치: 기본은 앱처럼(standalone), ?web=1 은 브라우저처럼 — 서로 다른 앱(id)
  assert.equal(manifestFor(m).display, 'standalone');
  assert.match(out, /apple-mobile-web-app-capable" content="yes"/);
  const w = pageMeta('thegood', 'm', '더좋은집', true);
  assert.deepEqual([manifestFor(w).display, manifestFor(w).start_url, manifestFor(w).id], ['browser', '/thegood/m?web=1', '/thegood/m?web=1']);
  assert.match(injectMeta(html, w), /kind=m&amp;web=1"/);
  assert.ok(!injectMeta(html, w).includes('apple-mobile-web-app-capable'), '브라우저처럼 주소는 아이폰도 브라우저로');
  assert.ok(manifestFor(m).icons.some((i) => i.sizes === '192x192') && manifestFor(m).icons.some((i) => i.sizes === '512x512'), 'PC 설치에 필요한 아이콘 크기');
  // 일반·상담실장·기사모바일은 서로 다른 앱: id·이름·아이콘이 모두 다름
  const apps = ['', 't', 'm'].map((k) => manifestFor(pageMeta('thegood', k, '더좋은집')));
  assert.equal(new Set(apps.map((x) => x.id)).size, 3, '앱 id 가 화면마다 다름');
  assert.equal(new Set(apps.map((x) => x.short_name)).size, 3, '이름이 화면마다 다름');
  assert.deepEqual(apps.map((x) => x.icons[0].src), ['/icon-192.png', '/icon-192-t.png', '/icon-192-m.png'], '아이콘이 화면마다 다름');
  assert.ok(injectMeta('<head><link rel="apple-touch-icon" href="/apple-touch-icon.png" /><link rel="manifest" href="/manifest.webmanifest" /></head>', pageMeta('thegood', 't', '더좋은집')).includes('/apple-touch-icon-t.png'), '아이폰 아이콘도 화면별');
  assert.equal(pageMeta('contracts', '', '아무개'), null, '화면 이름은 업체 주소가 아님');
  assert.equal(validCode('admin'), false);
  // 메뉴 주소의 첫 단어는 모두 화면 이름 목록에 있어야 함 — 빠지면 /materials 가 업체 코드로 읽혀 '존재하지 않는 업체 주소'
  const { PAGES } = await import('../frontend/src/routePages.js');
  const { RESERVED_CODES } = await import('../frontend/src/api/services.js');
  const appSrc = (await import('node:fs')).readFileSync(new URL('../frontend/src/App.jsx', import.meta.url), 'utf8');
  const menuFirst = [...new Set([...appSrc.matchAll(/path: '\/([a-z-]+)/g)].map((m) => m[1]))];
  assert.ok(menuFirst.includes('materials'), '메뉴 주소를 읽어 옴');
  for (const w of menuFirst) {
    assert.ok(PAGES.includes(w), `메뉴 주소 /${w} 가 화면 이름 목록(routePages.js)에 있음`);
    assert.equal(validCode(w), false, `/${w} 는 업체 주소가 아님`);
    assert.ok(RESERVED_CODES.includes(w), `업체 코드로 ${w} 를 못 씀`);
  }
  assert.equal(injectMeta(html, null), html, '업체를 못 찾으면 원래 화면 그대로');
  assert.ok(!injectMeta(html, pageMeta('thegood', '', '<b>"x"')).includes('<b>"x"'), '이름 속 특수문자 처리');
  // 서버 함수: 실제 업체 이름을 DB에서 찾아 넣음
  const { default: page } = await import('../api/page.js');
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, send(b) { this.body = b; return this; } };
  await page({ query: { code: 'thegood', kind: 'm', manifest: '1' }, headers: { host: 'test.local' } }, res);
  assert.equal(JSON.parse(res.body).short_name, '더좋은집 기사');
});

test('계약 가져오기: 시공일자 ①② (시간·오전/오후), 기사 ①② 배정, 시공완료일까지 — 기사 이름 앞 표시가 달라도 같은 기사로', async () => {
  const { parseLegacyHtml, mapLegacyRow } = await import('../frontend/src/utils/legacyImport.js');
  await admin.ok('imports', 'engineers', [{ name: '박영노' }, { name: '줄)김준영2' }]);
  const tr = (no, d1, w1, d2, w2, status) => `<tr>
    <td>${no}</td><td>더좋은집</td><td>줄눈</td><td>박람</td><td>시공</td><td>${status}</td><td>2026-05-02</td>
    <td>일정확인고객${no}(승인)</td><td>010-7272-${String(no).slice(-4)}</td><td>일정아파트101-${no}</td><td>84A</td>
    <td>1,000,000</td><td>할인금액 : 0</td><td>상품권 : 0</td><td>1,000,000</td><td>0</td><td>1,000,000</td>
    <td>① : ${d1}</td><td>② : ${d2}</td><td>${status}</td><td>① : ${w1}</td><td>② : ${w2}</td><td></td><td></td><td></td><td></td></tr>`;
  const html = `<table><thead><tr><td>번호</td></tr></thead><tbody>
    ${tr(9101, '2026-06-03(10:30)', '청)박영노', '2026-06-04(오후)', '김준영2', '시공완료')}
    ${tr(9102, '2026-06-05(오전)', '', '', '', '미정')}
  </tbody></table>`;
  const rows = parseLegacyHtml(html).map(mapLegacyRow);
  assert.deepEqual(rows[0].schedules.map((s) => [s.date, s.time, s.ampm || '', s.engineerName]), [
    ['2026-06-03', '10:30', '', '청)박영노'],
    ['2026-06-04', '', 'PM', '김준영2'],
  ]);
  const r = await admin.ok('imports', 'contracts', rows);
  assert.equal(r.created, 2, JSON.stringify(r.errors));
  assert.deepEqual(r.newEngineers, [], "'청)박영노'·'김준영2'는 이미 있는 '박영노'·'줄)김준영2'와 같은 기사 (새로 안 만듦)");
  const engs = await admin.ok('engineers', 'list');
  const idOf = (n) => engs.find((e) => e.name === n).id;
  const list = await admin.ok('contracts', 'list', {});
  const full = await admin.ok('contracts', 'get', list.find((x) => x.customerName === '일정확인고객9101').id);
  assert.deepEqual(full.schedules.slice(0, 2).map((s) => [s.date, s.time, s.ampm, s.engineerId]), [
    ['2026-06-03', '10:30', '', idOf('박영노')],
    ['2026-06-04', '', 'PM', idOf('줄)김준영2')],
  ]);
  assert.equal(full.status, '시공완료');
  assert.equal(full.completedDate, '2026-06-04', '완료일 = 마지막 시공일');
  const day = await admin.ok('schedules', 'list', { from: '2026-06-03', to: '2026-06-05' });
  assert.ok(day.some((x) => x.contract?.customerName === '일정확인고객9102' && !x.engineerId), '기사 없는 일정도 달력에 (미정)');
});

test('계약 가져오기 [파일대로 맞추기]: 이미 가져온 계약의 시공일·기사·시공상태만 갱신, 비어 있는 회차·입금은 그대로', async () => {
  await admin.ok('imports', 'engineers', [{ name: '맞춤기사' }]);
  const base = { legacyNo: '9301', brand: '더좋은집', category: '줄눈', receptionType: '박람회', workType: '시공', contractDate: '2026-07-01', customerName: '맞춤고객', customerPhone: '010-9393-1010', aptName: '맞춤아파트', dong: '1', ho: '101', totalAmount: 500000, discount: 0, voucher: 0, payments: [{ date: '2026-07-01', kind: '계약금', method: '계좌이체', amount: 100000 }] };
  await admin.ok('imports', 'contracts', [{ ...base, status: '미정', schedules: [{ date: '', time: '', engineerName: '' }] }]);
  const list = await admin.ok('contracts', 'list', {});
  const id = list.find((x) => x.customerName === '맞춤고객').id;
  // 우리 쪽에서 ②회차를 직접 입력해 둠
  const before = await admin.ok('contracts', 'get', id);
  await admin.ok('contracts', 'update', id, { ...before, schedules: [before.schedules[0], { date: '2026-07-20', time: '14:00', assignType: 'engineer' }] });
  const fileRow = { ...base, status: '시공완료', completedDate: '2026-07-10', schedules: [{ date: '2026-07-10', time: '09:00', engineerName: '청)맞춤기사' }, { date: '', time: '', engineerName: '' }] };
  const skip = await admin.ok('imports', 'contracts', [fileRow]);
  assert.deepEqual([skip.created, skip.skipped, skip.updated], [0, 1, 0], '맞추기 없이는 건너뜀');
  const r = await admin.ok('imports', 'contracts', [fileRow], { sync: true });
  assert.deepEqual([r.created, r.updated], [0, 1]);
  const after = await admin.ok('contracts', 'get', id);
  const engId = (await admin.ok('engineers', 'list')).find((e) => e.name === '맞춤기사').id;
  assert.deepEqual([after.schedules[0].date, after.schedules[0].time, after.schedules[0].engineerId], ['2026-07-10', '09:00', engId], '①회차는 파일대로 (앞 표시 달라도 같은 기사)');
  assert.equal(after.schedules[1].date, '2026-07-20', '파일에 없는 ②회차는 우리 입력 유지');
  assert.deepEqual([after.status, after.completedDate], ['시공완료', '2026-07-10']);
  assert.equal(after.payments.length, 1, '입금 그대로');
  assert.ok(after.history.some((h) => /파일 일정 반영/.test(h.action)), '변경이력');
  const again = await admin.ok('imports', 'contracts', [fileRow], { sync: true });
  assert.deepEqual([again.updated, again.skipped], [0, 1], '바뀐 게 없으면 건너뜀');
});

test('계약 가져오기: 예전 번호가 당겨져도(예전 프로그램에서 계약 삭제) 계약일·구분·연락처·고객·현장으로 같은 계약을 찾고, 잘못 맞춰진 계약은 바로잡음', async () => {
  await admin.ok('imports', 'engineers', [{ name: '청)번호기사' }, { name: '코)번호코팅' }]);
  const common = { brand: '더좋은집', receptionType: '박람회', workType: '시공', contractDate: '2026-08-01', totalAmount: 300000, discount: 0, voucher: 0, payments: [] };
  const clean = { ...common, legacyNo: '8801', category: '청소', customerName: '번호고객갑', customerPhone: '010-4848-1111', aptName: '번호아파트', dong: '107', ho: '404' };
  const coat = { ...common, legacyNo: '8799', category: '나노코팅', customerName: '번호고객을', customerPhone: '010-4848-2222', aptName: '번호아파트', dong: '211', ho: '502' };
  const none = [{ date: '', time: '', engineerName: '' }];
  await admin.ok('imports', 'contracts', [{ ...clean, status: '미정', schedules: none }, { ...coat, status: '미정', schedules: none }]);
  // 예전 프로그램에서 계약 2건이 지워져 번호가 당겨짐: 청소 8801 → 8799, 코팅 8799 → 8797
  const file = [
    { ...clean, legacyNo: '8799', status: '미정', schedules: [{ date: '2026-08-18', time: '', engineerName: '청)번호기사' }] },
    { ...coat, legacyNo: '8797', status: '미정', schedules: [{ date: '2026-08-10', time: '14:00', engineerName: '코)번호코팅' }] },
  ];
  const r = await admin.ok('imports', 'contracts', file, { sync: true });
  assert.deepEqual([r.created, r.updated], [0, 2], '번호가 달라도 새로 만들지 않고 각자 맞춤');
  const list = await admin.ok('contracts', 'list', {});
  const get = async (name) => admin.ok('contracts', 'get', list.find((x) => x.customerName === name).id);
  const engs = await admin.ok('engineers', 'list');
  const idOf = (n) => engs.find((e) => e.name === n).id;
  let a = await get('번호고객갑');
  assert.deepEqual([a.category, a.schedules[0].date, a.schedules[0].engineerId], ['청소', '2026-08-18', idOf('청)번호기사')], '청소 계약에는 청소 일정');
  const b = await get('번호고객을');
  assert.deepEqual([b.category, b.schedules[0].date, b.schedules[0].engineerId], ['나노코팅', '2026-08-10', idOf('코)번호코팅')], '코팅 계약에는 코팅 일정');
  // 예전(번호로 찾던 때)에 잘못 들어간 일정·상태 흉내 → 같은 파일을 다시 올리면 파일대로 바로잡음
  await admin.ok('contracts', 'update', a.id, { ...a, status: '취소', cancelReason: '잘못 맞춤', canceledDate: '2026-08-02', schedules: [{ ...a.schedules[0], engineerId: idOf('코)번호코팅'), date: '2026-08-10', time: '14:00' }, { date: '2026-08-10', time: '14:00', assignType: 'engineer', engineerId: idOf('코)번호코팅') }] });
  // 예전 코드가 남긴 '파일로 일정 맞춤' 기록 (번호로 찾던 때) → 바로잡기 대상
  const { getPool } = await import('../server/pg.js');
  await getPool().query(`UPDATE contracts SET data = jsonb_set(data, '{history}', COALESCE(data->'history', '[]'::jsonb) || $2::jsonb) WHERE id = $1`, [a.id, JSON.stringify([{ at: new Date().toISOString(), action: '기존 프로그램 파일로 일정 맞춤 (예전 번호 8801)', changes: [] }])]);
  const again = await admin.ok('imports', 'contracts', file, { sync: true });
  assert.equal(again.created, 0);
  a = await get('번호고객갑');
  assert.deepEqual([a.status, a.schedules[0].date, a.schedules[0].time, a.schedules[0].engineerId], ['미정', '2026-08-18', '', idOf('청)번호기사')], '①회차·상태를 파일대로 바로잡음');
  assert.deepEqual([a.schedules[1]?.date || '', a.schedules[1]?.engineerId || null], ['', null], '파일에 없는 ②회차의 잘못 들어간 일정은 비움');
  assert.ok(a.history.some((h) => /일정 바로잡음/.test(h.action)), '변경이력');
  // 바로잡은 뒤에는 다시 일반 맞추기 (바뀐 것 없으면 건너뜀)
  const third = await admin.ok('imports', 'contracts', file, { sync: true });
  assert.deepEqual([third.created, third.updated], [0, 0]);
});

test('계약 가져오기 중복 정리: 같은 계약이 파일보다 많으면 가져오기로만 생긴 나중 계약을 휴지통으로', async () => {
  const { legacyKeys } = await import('../frontend/src/utils/legacyImport.js');
  const { getPool } = await import('../server/pg.js');
  const row = { legacyNo: '8901', brand: '더좋은집', category: '줄눈', receptionType: '박람회', workType: '시공', status: '미정', contractDate: '2026-08-05', customerName: '중복고객', customerPhone: '010-5959-1212', aptName: '중복아파트', dong: '1', ho: '1', totalAmount: 100000, discount: 0, voucher: 0, payments: [], schedules: [{ date: '', time: '', engineerName: '' }] };
  await admin.ok('imports', 'contracts', [row]);
  const orig = (await admin.ok('contracts', 'list', {})).find((x) => x.customerName === '중복고객');
  // 예전에 번호로 찾다가 같은 계약이 한 번 더 들어간 상황 흉내 (DB 에 복사본)
  await getPool().query(`INSERT INTO contracts (id, company_id, data) SELECT 990001, company_id, jsonb_set(data, '{id}', '990001') FROM contracts WHERE id = $1`, [orig.id]);
  assert.equal((await admin.ok('contracts', 'list', {})).filter((x) => x.customerName === '중복고객').length, 2);
  const r = await admin.ok('imports', 'contractDuplicates', { [legacyKeys(row)[0]]: 1 });
  assert.equal(r.trashed, 1);
  const left = (await admin.ok('contracts', 'list', {})).filter((x) => x.customerName === '중복고객');
  assert.deepEqual(left.map((x) => x.id), [orig.id], '먼저 있던 계약은 남고 나중 복사본만 휴지통');
  assert.equal((await admin.ok('imports', 'contractDuplicates', { [legacyKeys(row)[0]]: 1 })).trashed, 0, '다시 해도 그대로');
});

test('시공 시간 [무관]: 계약에 저장·표시, 예전 파일의 (무관)도 무관으로', async () => {
  const { timeLabel, timeFieldsOf } = await import('../frontend/src/utils/contract.js');
  const { parseLegacyHtml, mapLegacyRow } = await import('../frontend/src/utils/legacyImport.js');
  assert.deepEqual(timeFieldsOf('ANY'), { time: '', ampm: 'ANY' });
  assert.equal(timeLabel({ time: '', ampm: 'ANY' }), '무관');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '무관고객', customerPhone: '010-6363-7474', category: '줄눈', schedules: [{ date: '2026-12-20', time: '', ampm: 'ANY', assignType: 'engineer' }] });
  assert.equal((await admin.ok('contracts', 'get', c.id)).schedules[0].ampm, 'ANY');
  // 예전 파일의 (무관)은 예전처럼 시간 없음, 직접 고른 무관은 파일대로 맞추기에도 그대로
  const html = `<table><tbody><tr><td>9501</td><td>더좋은집</td><td>줄눈</td><td>박람</td><td>시공</td><td>미정</td><td>2026-05-01</td><td>무관파일(승인)</td><td>010-6363-8585</td><td>무관아파트101-101</td><td>84</td><td>0</td><td>할인금액 : 0</td><td>상품권 : 0</td><td>0</td><td>0</td><td>0</td><td>① : 2026-11-18(무관)</td><td>② : </td><td>미정</td><td>① : </td><td>② : </td><td></td><td></td><td></td><td></td></tr></tbody></table>`;
  const [row] = parseLegacyHtml(html).map(mapLegacyRow);
  assert.deepEqual([row.schedules[0].date, row.schedules[0].ampm || ''], ['2026-11-18', '']);
  await admin.ok('imports', 'contracts', [row]);
  const id = (await admin.ok('contracts', 'list', {})).find((x) => x.customerName === '무관파일').id;
  const got = await admin.ok('contracts', 'get', id);
  await admin.ok('contracts', 'update', id, { ...got, schedules: [{ ...got.schedules[0], ampm: 'ANY', time: '' }] });
  await admin.ok('imports', 'contracts', [{ ...row, schedules: [{ ...row.schedules[0], date: '2026-11-19' }] }], { sync: true });
  const after = await admin.ok('contracts', 'get', id);
  assert.deepEqual([after.schedules[0].date, after.schedules[0].ampm], ['2026-11-19', 'ANY'], '날짜만 바뀌고 직접 고른 무관은 그대로');
});

test('시공 구분: 운영자가 업체마다 목록·순서를 정함, 계약 등록은 그 목록만, 뺀 구분의 예전 계약은 그대로', async () => {
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((c) => c.code === 'thegood');
  const old = await admin.ok('contracts', 'create', { ...base, category: '탄성', customerName: '구분시험', customerPhone: '010-7777-1212', totalAmount: 100000, payments: [] });
  // 순서 바꾸고 새 구분 추가, 탄성 빼기 (공백·중복·대괄호 정리)
  const saved = await sup.ok('companies', 'update', good.id, { categories: [' 청소 ', '줄눈', '방충망', '줄눈', '[기타]'] });
  assert.deepEqual(saved.categories, ['청소', '줄눈', '방충망', '기타']);
  assert.deepEqual((await admin.ok('auth', 'me')).company.categories, ['청소', '줄눈', '방충망', '기타'], '업체 화면에 그 순서로');
  const added = await admin.ok('contracts', 'create', { ...base, category: '방충망', customerName: '구분시험2', customerPhone: '010-7777-1313', totalAmount: 100000, payments: [] });
  assert.equal((await admin.ok('contracts', 'get', added.id)).category, '방충망', '새 구분으로 등록');
  const wrong = await admin.ok('contracts', 'create', { ...base, category: '탄성', customerName: '구분시험3', customerPhone: '010-7777-1414', totalAmount: 100000, payments: [] });
  assert.equal((await admin.ok('contracts', 'get', wrong.id)).category, '청소', '목록에 없는 구분은 첫 구분으로');
  const g = await admin.ok('contracts', 'get', old.id);
  await admin.ok('contracts', 'update', old.id, { ...g, memo: g.memo || '' });
  assert.equal((await admin.ok('contracts', 'get', old.id)).category, '탄성', '뺀 구분의 예전 계약은 고쳐도 그대로');
  assert.equal((await admin('companies', 'update', good.id, { categories: ['x'] })).status, 403, '업체 관리자는 못 바꿈');
  // 비우면 기본 목록
  await sup.ok('companies', 'update', good.id, { categories: [] });
  assert.deepEqual((await admin.ok('auth', 'me')).company.categories, []);
});

test('업체 기능 스위치: 운영자만 켜고 끔, 끈 기능은 서버에서 막힘, 다시 켜면 그대로', async () => {
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((c) => c.code === 'thegood');
  assert.equal((await admin('companies', 'update', good.id, { features: { fair: false } })).status, 403, '업체 관리자는 못 바꿈');
  const saved = await sup.ok('companies', 'update', good.id, { features: { fair: false, as: false, alimtalk: false, manager: false, customer: false, 없는기능: false, workRecord: 'x' } });
  assert.deepEqual(saved.features, { fair: false, as: false, alimtalk: false, manager: false, customer: false }, '아는 기능의 켜기/끄기만 저장');
  const me = await admin.ok('auth', 'me');
  assert.equal(me.company.features.fair, false, '화면에서 스위치를 알 수 있음');
  assert.equal((await admin('fairs', 'save', { date: '2026-12-05', name: '꺼진 박람회', staffIds: [me.user.id] })).status, 403, '박람회 등록 막힘');
  assert.deepEqual(await admin.ok('fairs', 'list', {}), [], '박람회 목록은 비어 보임');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '스위치고객', customerPhone: '010-5151-6262', totalAmount: 100000, payments: [] });
  assert.equal((await admin('contracts', 'setAs', [c.id], true, { request: '들뜸' })).status, 403, 'AS 접수 막힘');
  assert.equal((await admin('notifications', 'send', { contractId: c.id, template: '계약완료', templateKey: '계약완료', variables: {}, buttons: [], target: '고객', brand: '더좋은집', receiverName: '스위치고객', receiverPhone: '010-5151-6262', message: 'x' })).status, 403, '알림톡 막힘');
  assert.equal((await client()('auth', 'login', 'manager', 'manager1234', 'thegood', 'manager')).status, 403, '상담실장(/t) 로그인 막힘');
  assert.equal((await client().ok('auth', 'login', 'manager', 'manager1234', 'thegood')).user.loginId, 'manager', '일반 화면 로그인은 그대로');
  assert.equal((await client()('customerApp', 'login', 'thegood', '스위치고객', '01051516262')).status, 403, '고객확인페이지 막힘');
  // 다시 켜면 그대로
  await sup.ok('companies', 'update', good.id, { features: {} });
  await admin.ok('contracts', 'setAs', [c.id], true, { request: '들뜸' });
  assert.equal((await client().ok('customerApp', 'login', 'thegood', '스위치고객', '01051516262')).contracts.length, 1, '켜면 고객확인페이지 열림');
});

test('수정로그 되돌리기: 관리자만, 수정·삭제·등록을 이전으로, 나중에 또 바뀌었으면 막음, 되돌린 것도 다시 되돌림, 알림톡은 불가', async () => {
  const who = `되돌림${Date.now() % 100000}`;
  const c = await admin.ok('contracts', 'create', { ...base, customerName: who, customerPhone: '010-3131-4141', totalAmount: 100000, payments: [] });
  const g = await admin.ok('contracts', 'get', c.id);
  await admin.ok('contracts', 'update', c.id, { ...g, contractDate: '2026-10-01', totalAmount: 200000 });
  const find = async (action) => (await admin.ok('auditLogs', 'list', { q: who })).rows.find((r) => r.action === action && !r.undoneAt);
  const edit = await find('계약 수정');
  assert.equal(edit.canUndo, true);
  assert.equal(edit.undo, undefined, '목록에는 이전·이후 자료를 보내지 않음');
  const mgr = client();
  await mgr.ok('auth', 'login', 'manager', 'manager1234');
  assert.equal((await mgr('auditLogs', 'undo', edit.id)).status, 403, '실장은 불가');

  await admin.ok('auditLogs', 'undo', edit.id);
  const back = await admin.ok('contracts', 'get', c.id);
  assert.equal(back.contractDate, base.contractDate, '계약일이 이전으로');
  assert.equal(back.totalAmount, 100000);
  assert.ok(back.history.some((h) => h.action.includes('되돌리기')), '변경이력에 되돌리기');
  assert.equal((await admin('auditLogs', 'undo', edit.id)).status, 400, '두 번 되돌리기 불가');
  const listed = (await admin.ok('auditLogs', 'list', { q: who })).rows.find((r) => r.id === edit.id);
  assert.ok(listed.undoneAt && !listed.canUndo, '되돌림 표시');
  // 되돌린 것을 다시 되돌리기 (다시 적용)
  const redo = (await admin.ok('auditLogs', 'list', {})).rows.find((r) => r.undoOf === edit.id);
  await admin.ok('auditLogs', 'undo', redo.id);
  assert.equal((await admin.ok('contracts', 'get', c.id)).contractDate, '2026-10-01');

  // 나중에 또 바뀐 자료는 막음
  const g2 = await admin.ok('contracts', 'get', c.id);
  await admin.ok('contracts', 'update', c.id, { ...g2, contractDate: '2026-10-02' });
  const g3 = await admin.ok('contracts', 'get', c.id);
  await admin.ok('contracts', 'update', c.id, { ...g3, contractDate: '2026-10-03' });
  const rows = (await admin.ok('auditLogs', 'list', { q: who })).rows.filter((r) => r.action === '계약 수정' && !r.undoneAt && !r.undoOf);
  const older = rows[1]; // 최신순
  assert.equal((await admin('auditLogs', 'undo', older.id)).status, 400, '나중 수정을 덮어쓰지 않음');
  await admin.ok('auditLogs', 'undo', rows[0].id);
  await admin.ok('auditLogs', 'undo', older.id);
  assert.equal((await admin.ok('contracts', 'get', c.id)).contractDate, '2026-10-01', '나중 것부터 차례로');

  // 휴지통 이동 되돌리기, 등록 되돌리기(계약 없어짐)
  await admin.ok('contracts', 'moveToTrash', [c.id]);
  await admin.ok('auditLogs', 'undo', (await find('휴지통으로 이동')).id);
  assert.ok(!(await admin.ok('contracts', 'get', c.id)).deletedAt, '휴지통에서 돌아옴');

  // 사진(평소에 읽지 않는 표)도 되돌림
  const img = 'data:image/jpeg;base64,' + Buffer.from('undo-photo').toString('base64');
  await admin.ok('contracts', 'setPaperPhotos', c.id, { add: [img] });
  assert.equal((await admin.ok('contracts', 'paperPhotos', c.id)).length, 1);
  await admin.ok('auditLogs', 'undo', (await find('실물 계약서 사진')).id);
  assert.equal((await admin.ok('contracts', 'paperPhotos', c.id)).length, 0, '추가한 사진이 없어짐');

  // 알림톡 발송은 되돌릴 수 없음
  await admin.ok('notifications', 'send', { contractId: c.id, template: '계약완료', templateKey: '계약완료', variables: {}, buttons: [], target: '고객', brand: '더좋은집', receiverName: who, receiverPhone: '010-3131-4141', message: 'x' });
  const talk = (await admin.ok('auditLogs', 'list', {})).rows.find((r) => r.action === '알림톡 발송');
  if (talk) {
    assert.equal(talk.canUndo, false);
    assert.equal((await admin('auditLogs', 'undo', talk.id)).status, 400);
  }

  // 기능 스위치를 끄면 막힘
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { auditUndo: false } });
  const g4 = await admin.ok('contracts', 'get', c.id);
  await admin.ok('contracts', 'update', c.id, { ...g4, contractDate: '2026-10-05' });
  const latest = (await admin.ok('auditLogs', 'list', { q: who }));
  assert.equal(latest.canUndo, false);
  assert.equal((await admin('auditLogs', 'undo', latest.rows[0].id)).status, 403);
  await sup.ok('companies', 'update', good.id, { features: {} });
});

test('빠른 불러오기: 가볍게 읽은 계약을 고치면 알아챔(전체로 다시 처리), 스위치를 끄면 예전처럼 전체 읽기', async () => {
  const { touchedSlim, fingerprint } = await import('../server/pg.js');
  const db = { contracts: [{ id: 1, a: 1 }, { id: 2, a: 2 }] };
  const fp = fingerprint(db);
  assert.equal(touchedSlim(fp, { contracts: [{ id: 1, a: 1 }, { id: 2, a: 2 }, { id: 3 }] }, new Set([2])), false, '새 계약 추가만은 괜찮음');
  assert.equal(touchedSlim(fp, { contracts: [{ id: 1, a: 9 }, { id: 2, a: 2 }] }, new Set([2])), false, '전체로 읽은 계약은 고쳐도 됨');
  assert.equal(touchedSlim(fp, { contracts: [{ id: 1, a: 1 }, { id: 2, a: 3 }] }, new Set([2])), true, '가볍게 읽은 계약을 고침');
  assert.equal(touchedSlim(fp, { contracts: [{ id: 1, a: 1 }] }, new Set([2])), true, '가볍게 읽은 계약을 지움');

  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { fastLoad: false } });
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '빠른끔', customerPhone: '010-6161-7272', memo: '메모 유지' });
  const g = await admin.ok('contracts', 'get', c.id);
  await admin.ok('contracts', 'update', c.id, { ...g, contractDate: '2026-10-09' });
  assert.equal((await admin.ok('contracts', 'get', c.id)).memo, '메모 유지', '스위치 꺼도 정상');
  await sup.ok('companies', 'update', good.id, { features: {} });
  const other = await admin.ok('contracts', 'get', c.id);
  await admin.ok('contracts', 'addNote', c.id, '상담 메모');
  assert.equal((await admin.ok('contracts', 'get', c.id)).memo, '메모 유지', '다른 요청 뒤에도 긴 글 그대로');
  assert.ok(other.history.length > 0);
});

test('사진 전용 저장소: 새 사진은 저장소에 올리고 DB 에는 경로만, 보낼 때 서명 주소, 실패·스위치 끔이면 DB 에 저장, 되돌리기도 됨', async () => {
  const http = await import('node:http');
  const objects = new Map();
  let failUpload = false;
  const srv = http.createServer(async (req, res) => {
    let raw = Buffer.alloc(0);
    for await (const ch of req) raw = Buffer.concat([raw, ch]);
    assert.equal(req.headers.apikey, process.env.SUPABASE_SERVICE_ROLE_KEY, '비밀 키로 요청');
    assert.equal(req.headers.authorization, process.env.SUPABASE_SERVICE_ROLE_KEY.startsWith('sb_') ? undefined : `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`, '새 비밀 키는 Authorization 없이');
    if (req.url === '/storage/v1/bucket') return res.writeHead(409).end('{}');
    if (req.url.startsWith('/storage/v1/object/sign/photos')) {
      const { paths } = JSON.parse(raw.toString());
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(paths.map((p) => ({ path: p, signedURL: `/object/sign/photos/${p}?token=t1` }))));
    }
    if (req.url.startsWith('/storage/v1/object/photos/')) {
      if (failUpload) return res.writeHead(500).end('boom');
      objects.set(req.url.slice('/storage/v1/object/photos/'.length), raw);
      return res.writeHead(200).end('{}');
    }
    res.writeHead(404).end();
  });
  await new Promise((ok) => srv.listen(0, ok));
  const port = srv.address().port;
  process.env.SUPABASE_URL = `http://127.0.0.1:${port}`;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  const { getPool } = await import('../server/pg.js');
  try {
    const img = 'data:image/jpeg;base64,' + Buffer.from('store-photo-1').toString('base64');
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '저장소고객', customerPhone: '010-5252-6363' });
    await admin.ok('contracts', 'setPaperPhotos', c.id, { add: [img] });
    assert.equal(objects.size, 1, '저장소에 올라감');
    assert.equal([...objects.values()][0].toString(), 'store-photo-1', '사진 내용 그대로');
    const { rows } = await getPool().query(`SELECT data->>'image' AS image FROM payment_receipts WHERE data->>'contractId' = $1`, [String(c.id)]);
    assert.ok(rows[0].image.startsWith('vbstore:'), 'DB 에는 경로만');
    const list = await admin.ok('contracts', 'paperPhotos', c.id);
    assert.ok(list[0].image.startsWith(`http://127.0.0.1:${port}/storage/v1/object/sign/photos/`) && list[0].image.endsWith('?token=t1'), '보낼 때 서명 주소');
    const logs = (await admin.ok('auditLogs', 'list', { q: '저장소고객' })).rows;
    assert.ok(!JSON.stringify(logs).includes('store-photo'), '수정로그에 사진 내용 없음');
    // 되돌리기 (사진 추가 취소)
    await admin.ok('auditLogs', 'undo', logs.find((r) => r.action === '실물 계약서 사진').id);
    assert.equal((await admin.ok('contracts', 'paperPhotos', c.id)).length, 0);
    // 시공 사진: 작은 미리보기도 저장소에 (기능 photoThumb)
    const st = await admin.ok('contracts', 'create', { ...base, customerName: '저장소미리', customerPhone: '010-5252-6464', schedules: [{ date: '2025-01-05', time: '09:00' }] });
    const n1 = objects.size;
    await admin.ok('contracts', 'addStepPhotos', st.id, 0, [{ image: img, thumb: 'data:image/jpeg;base64,' + Buffer.from('small').toString('base64') }]);
    assert.equal(objects.size, n1 + 2, '원본 + 미리보기');
    const [sp] = await admin.ok('contracts', 'stepPhotos', st.id);
    assert.match(sp.thumb, /-s\.jpg\?token=t1$/, '미리보기도 서명 주소로');
    assert.notEqual(sp.thumb, sp.image);
    // 정리할 때 지울 파일 목록에 둘 다 들어감 (시험의 지우기는 가짜라 목록으로 확인)
    const { storePathsOf } = await import('../frontend/src/api/stepPhotos.js');
    const raw = (await getPool().query('SELECT data FROM payment_receipts WHERE id = $1', [sp.id])).rows[0].data;
    assert.ok(storePathsOf(raw).length === 2 && storePathsOf(raw).every((k) => objects.has(k)), '원본·미리보기 경로');
    // 올리기 실패 → DB 에 저장 (사진이 사라지지 않음)
    failUpload = true;
    await admin.ok('contracts', 'setPaperPhotos', c.id, { add: [img] });
    assert.equal((await admin.ok('contracts', 'paperPhotos', c.id))[0].image, img, '실패하면 DB 에');
    failUpload = false;
    // 새 방식 비밀 키(sb_secret_...)
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test';
    const n0 = objects.size;
    await admin.ok('contracts', 'setPaperPhotos', c.id, { add: [img] });
    assert.equal(objects.size, n0 + 1, '새 비밀 키로도 올라감');
    // 스위치 끄면 DB 에
    const sup = client();
    await sup.ok('auth', 'login', 'super', 'super-test-1234');
    const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
    await sup.ok('companies', 'update', good.id, { features: { photoStorage: false } });
    const before = objects.size;
    await admin.ok('contracts', 'setPaperPhotos', c.id, { add: [img] });
    assert.equal(objects.size, before, '스위치 끄면 올리지 않음');
    await sup.ok('companies', 'update', good.id, { features: {} });
  } finally {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    srv.close();
  }
});

test('입금 사진 이름표: 입금을 지우고 새로 추가해도 지운 입금의 영수증 사진이 새 입금에 붙지 않음', async () => {
  const img = 'data:image/jpeg;base64,' + Buffer.from('old-receipt').toString('base64');
  const c = await admin.ok('contracts', 'create', {
    ...base, customerName: '이름표고객', customerPhone: '010-7373-8484', totalAmount: 500000,
    payments: [{ kind: '계약금', method: '현금', amount: 100000, date: '2026-10-01' }, { kind: '잔금', method: '현금', amount: 200000, date: '2026-10-02' }],
  });
  const g = await admin.ok('contracts', 'get', c.id);
  const second = g.payments[1].id;
  await admin.ok('contracts', 'paymentPhotos', c.id, second, { add: [img] });
  // 수정 화면: 두 번째 입금을 지우고 새 입금 추가 (새 줄은 번호 없음)
  const g2 = await admin.ok('contracts', 'get', c.id);
  await admin.ok('contracts', 'update', c.id, { ...g2, payments: [g2.payments[0], { kind: '잔금', method: '카드', amount: 300000, date: '2026-10-05' }] });
  const after = await admin.ok('contracts', 'get', c.id);
  const added = after.payments[1];
  assert.notEqual(added.id, second, '지운 입금 번호를 다시 쓰지 않음');
  assert.equal(added.receiptCount || 0, 0);
  assert.equal((await admin('contracts', 'receipt', c.id, added.id)).status, 404, '새 입금에는 사진 없음');
  assert.equal((await admin('contracts', 'receipt', c.id, second)).status, 404, '지운 입금의 사진은 정리됨');
  // 입금 등록(따로)도 새 번호
  const v = await admin.ok('contracts', 'addPayment', c.id, { kind: '잔금', method: '현금', amount: 10000, date: '2026-10-06' });
  assert.equal(new Set(v.payments.map((p) => p.id)).size, v.payments.length, '번호 겹침 없음');
  // 원래 있던 입금은 번호 유지
  assert.equal(after.payments[0].id, g.payments[0].id);
});


test('바쁠 때 자동 다시 시도: 서버는 잠금 대기 초과를 BUSY(저장 취소됨)로 알리고, 화면은 BUSY 만 최대 2번 다시 보냄', async () => {
  // 1) 서버: 다른 저장이 줄을 오래 잡고 있으면 503 BUSY (저장은 취소)
  const { getPool } = await import('../server/pg.js');
  const holder = await getPool().connect();
  process.env.DB_LOCK_TIMEOUT = '1s';
  try {
    await holder.query('BEGIN');
    await holder.query(`SELECT 1 FROM meta WHERE key = 'seq' FOR UPDATE`);
    const r = await admin('contracts', 'create', { ...base, customerName: '바쁨고객', customerPhone: '010-1919-2828' });
    assert.equal(r.status, 503);
    assert.equal(r.error.code, 'BUSY');
  } finally {
    await holder.query('ROLLBACK');
    holder.release();
    delete process.env.DB_LOCK_TIMEOUT;
  }
  assert.ok(!(await admin.ok('contracts', 'list', {})).some((c) => c.customerName === '바쁨고객'), '바쁨이면 저장되지 않음 (다시 보내도 두 번 저장 안 됨)');

  // 2) 화면(remote.js): BUSY 면 다시 보내고, 다른 오류는 그대로
  const { remoteServices, setRetryDelays } = await import('../frontend/src/api/remote.js');
  const { setCurrentCompany } = await import('../frontend/src/constants.js');
  setRetryDelays([1, 1]);
  const realFetch = globalThis.fetch;
  let calls = 0;
  const reply = (status, body) => ({ ok: status === 200, status, json: async () => body });
  try {
    globalThis.fetch = async () => (++calls <= 2 ? reply(503, { error: { message: '바쁨', code: 'BUSY' } }) : reply(200, { result: 'ok' }));
    assert.equal(await remoteServices.contracts.list({}), 'ok', '두 번 바쁨 뒤 성공');
    assert.equal(calls, 3);
    calls = 0;
    globalThis.fetch = async () => (++calls, reply(503, { error: { message: '바쁨', code: 'BUSY' } }));
    await assert.rejects(remoteServices.contracts.list({}), (e) => e.code === 'BUSY');
    assert.equal(calls, 3, '최대 2번까지만 다시');
    calls = 0;
    globalThis.fetch = async () => (++calls, reply(500, { error: { message: '오류', code: 'SERVER' } }));
    await assert.rejects(remoteServices.contracts.create({}), (e) => e.code === 'SERVER');
    assert.equal(calls, 1, '저장됐을 수도 있는 오류는 다시 보내지 않음');
    calls = 0;
    setCurrentCompany({ features: { autoRetry: false } });
    globalThis.fetch = async () => (++calls, reply(503, { error: { message: '바쁨', code: 'BUSY' } }));
    await assert.rejects(remoteServices.contracts.list({}), (e) => e.code === 'BUSY');
    assert.equal(calls, 1, '스위치 끄면 다시 보내지 않음');
  } finally {
    globalThis.fetch = realFetch;
    setCurrentCompany(null);
  }
});

test('AS 담당 기사: 시공등록① 기사가 자동 담당, 다른 기사로 바꿀 수 있음, 사진 10장, 기사모바일 AS관리·방문일 등록', async () => {
  const engs = await admin.ok('engineers', 'list');
  const gong = engs.find((e) => e.loginId === 'gong');
  const other = engs.find((e) => e.id !== gong.id);
  const c = await admin.ok('contracts', 'create', { ...base, customerName: 'AS담당고객', customerPhone: '010-8282-9393', schedules: [{ date: '2026-12-21', time: '10:00', engineerId: gong.id }] });
  // 사진 10장: 5장 + 이어서 5장, 11장째는 막힘
  const img = (n) => 'data:image/jpeg;base64,' + Buffer.from(`as-photo-${n}`).toString('base64');
  const five = (k) => Array.from({ length: 5 }, (_, i) => img(k + i));
  assert.equal((await admin('contracts', 'setAs', [c.id], true, { request: 'x', photos: [...five(0), img(9)] })).status, 400, '한 번에 5장까지');
  await admin.ok('contracts', 'setAs', [c.id], true, { date: '2026-12-22', request: '현관 줄눈 들뜸', photos: five(0) });
  const r = await admin.ok('contracts', 'addAsPhotos', c.id, null, five(5));
  assert.equal(r.photoCount, 10, '한 회차 10장');
  assert.equal((await admin('contracts', 'addAsPhotos', c.id, null, [img(99)])).status, 400, '11장째는 막힘');
  let got = await admin.ok('contracts', 'get', c.id);
  assert.equal(got.asLogs.at(-1).engineerId, gong.id, '시공등록① 기사가 자동 담당');
  assert.equal(got.asLogs.at(-1).engineerName, gong.name);
  // 기사모바일: AS관리에 보이고 방문일 등록
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234');
  const mine = (await eng.ok('engineerApp', 'myAs')).find((a) => a.contractId === c.id);
  assert.ok(mine && !mine.visitDate && mine.photoCount === 10, '담당 기사의 AS관리에 방문일 미정으로');
  assert.equal((await eng.ok('engineerApp', 'asPhotos', c.id, mine.asIndex)).length, 10, '기사가 AS 사진을 봄');
  assert.equal((await eng('engineerApp', 'setAsVisit', c.id, mine.asIndex, { date: 'x' })).status, 400);
  await eng.ok('engineerApp', 'setAsVisit', c.id, mine.asIndex, { date: '2026-12-24', time: '14:30' });
  got = await admin.ok('contracts', 'get', c.id);
  assert.deepEqual([got.asLogs.at(-1).visitDate, got.asLogs.at(-1).visitTime], ['2026-12-24', '14:30'], '사무실에 방문일 표시');
  assert.equal(got.history.at(-1).action, 'AS 방문일 등록');
  // 방문일을 등록하면 내 일정에 'AS' 로
  const sch = (await eng.ok('engineerApp', 'mySchedules', { from: '2026-12-24', to: '2026-12-24' })).find((x) => x.isAs && x.contractId === c.id);
  assert.ok(sch && sch.time === '14:30' && sch.workType === 'AS', '일정에 AS 로 표시');
  // AS 현장 보고: 시공연기요청은 상태만, 시공완료면 AS 완료
  {
    const sup = client();
    await sup.ok('auth', 'login', 'super', 'super-test-1234');
    const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
    await sup.ok('companies', 'update', good.id, { features: { asReport: false } });
    assert.equal((await eng('engineerApp', 'reportAs', c.id, mine.asIndex, { mobileStatus: '시공완료' })).status, 403, 'AS 보고 기능 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
  await eng.ok('engineerApp', 'reportAs', c.id, mine.asIndex, { mobileStatus: '시공연기요청', memo: '고객 부재' });
  got = await admin.ok('contracts', 'get', c.id);
  assert.deepEqual([got.asLogs.at(-1).mobileStatus, got.asLogs.at(-1).mobileMemo, got.asLogs.at(-1).doneAt], ['시공연기요청', '고객 부재', null], '보고만, 완료 아님');
  assert.equal((await eng('engineerApp', 'reportAs', c.id, mine.asIndex, { mobileStatus: '이상한값' })).status, 400);
  await eng.ok('engineerApp', 'reportAs', c.id, mine.asIndex, { mobileStatus: '시공완료' });
  got = await admin.ok('contracts', 'get', c.id);
  assert.ok(got.asLogs.at(-1).doneAt && got.asInfo === null, '시공완료 보고 → AS 완료');
  assert.equal(got.history.at(-1).action, 'AS 완료 (기사 보고)');
  assert.ok(!(await eng.ok('engineerApp', 'myAs')).some((a) => a.contractId === c.id), '완료되면 AS관리에서 빠짐');
  const doneCard = (await eng.ok('engineerApp', 'mySchedules', { from: '2026-12-24', to: '2026-12-24' })).find((x) => x.isAs && x.contractId === c.id);
  assert.ok(doneCard && doneCard.doneAt, '그날 일정에는 완료로 남음');
  assert.equal((await eng('engineerApp', 'reportAs', c.id, mine.asIndex, { mobileStatus: '시공완료' })).status, 400, '이미 완료');
  // 이어지는 넘기기 시험용 새 회차
  await admin.ok('contracts', 'setAs', [c.id], true, { request: '추가 하자' });
  mine.asIndex = (await admin.ok('contracts', 'get', c.id)).asLogs.length - 1;
  // 기사가 다른 기사에게 넘기기: 방문일은 새 기사가 다시 정함
  const mates = await eng.ok('engineerApp', 'colleagues');
  assert.ok(mates.some((m) => m.id === other.id) && !mates.some((m) => m.id === gong.id), '다른 기사 목록 (나 제외)');
  await eng.ok('engineerApp', 'transferAs', c.id, mine.asIndex, other.id);
  got = await admin.ok('contracts', 'get', c.id);
  assert.deepEqual([got.asLogs.at(-1).engineerId, got.asLogs.at(-1).visitDate], [other.id, ''], '넘긴 기사가 담당, 방문일 다시');
  assert.ok(!(await eng.ok('engineerApp', 'myAs')).some((a) => a.contractId === c.id), '넘기면 내 목록에서 빠짐');
  assert.equal((await eng('engineerApp', 'transferAs', c.id, mine.asIndex, gong.id)).status, 403, '이제 남의 AS');
  // 다른 기사에게 맡기기 (퇴사 등): 새 회차는 고른 기사, 원래 기사 목록에서는 빠짐
  await admin.ok('contracts', 'setAs', [c.id], false);
  await admin.ok('contracts', 'setAs', [c.id], true, { request: '재발', engineerId: other.id });
  got = await admin.ok('contracts', 'get', c.id);
  assert.equal(got.asLogs.at(-1).engineerId, other.id, '고른 기사가 담당');
  assert.ok(!(await eng.ok('engineerApp', 'myAs')).some((a) => a.contractId === c.id), '완료·다른 기사 회차는 안 보임');
  assert.equal((await eng('engineerApp', 'setAsVisit', c.id, got.asLogs.length - 1, { date: '2026-12-25' })).status, 403, '남의 AS 는 못 바꿈');
  // 담당 없음
  await admin.ok('contracts', 'setAs', [c.id], true, { request: '추가', engineerId: '' });
  assert.equal((await admin.ok('contracts', 'get', c.id)).asLogs.at(-1).engineerId, undefined);
});

test('회사 자료 백업: 관리자가 올리고 실장은 내려받기만, 기사·기능 꺼짐은 막힘, 지우기', async () => {
  const added = await admin.ok('companyFiles', 'add', { name: '2026 가격표.pdf', size: 1234, type: 'application/pdf', memo: '가격표' });
  assert.ok(added.uploadUrl.startsWith('fake://upload/files/'), '올릴 주소');
  assert.ok(!(await admin.ok('companyFiles', 'list')).some((f) => f.id === added.id), '올리기 끝나기 전엔 목록에 없음');
  await admin.ok('companyFiles', 'confirm', added.id);
  const list = await admin.ok('companyFiles', 'list');
  const f = list.find((x) => x.id === added.id);
  assert.ok(f && f.name === '2026 가격표.pdf' && f.memo === '가격표' && f.url.startsWith('fake://download/'), '목록 + 내려받기 주소');
  assert.equal(f.path, undefined, '저장소 경로는 안 보냄');
  assert.equal((await admin('companyFiles', 'add', { name: 'ok.pptx', size: 150 * 1024 * 1024 })).status, 200, '150MB 는 됨');
  assert.equal((await admin('companyFiles', 'add', { name: 'big.pptx', size: 201 * 1024 * 1024 })).status, 400, '200MB 넘으면 막힘');
  assert.equal((await admin.ok('auth', 'me')).company.files, undefined, '로그인 정보에는 자료 목록 안 실음');
  // 실장: 보기만
  const mgr = client();
  await mgr.ok('auth', 'login', 'manager', 'manager1234', 'thegood');
  assert.ok((await mgr.ok('companyFiles', 'list')).some((x) => x.id === added.id), '실장도 내려받기 가능');
  assert.equal((await mgr('companyFiles', 'add', { name: 'x.pdf', size: 10 })).status, 403, '실장은 올리기 못함');
  assert.equal((await mgr('companyFiles', 'remove', added.id)).status, 403, '실장은 지우기 못함');
  // 기사: 못 봄
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234');
  assert.equal((await eng('companyFiles', 'list')).status, 403, '기사는 못 봄');
  // 기능 끄면 막힘
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((c) => c.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { companyFiles: false } });
  assert.equal((await admin('companyFiles', 'list')).status, 403, '기능 꺼지면 막힘');
  await sup.ok('companies', 'update', good.id, { features: {} });
  // 지우기
  await admin.ok('companyFiles', 'remove', added.id);
  assert.ok(!(await admin.ok('companyFiles', 'list')).some((x) => x.id === added.id), '지우면 목록에서 빠짐');
});

test('상담내역: 권한 있는 사람만 작성·조회, 전화번호 가운데·뒷자리와 메모 글자로 검색, 다른 업체와 분리', async () => {
  const boss = client();
  await boss.ok('auth', 'login', 'admin', 'admin1234');
  const a = await boss.ok('callLogs', 'save', { phone: '01012345678', name: '김문의', memo: '줄눈 견적 문의, 화요일 재연락' });
  assert.equal(a.phone, '010-1234-5678', '번호는 010-0000-0000 모양으로');
  await boss.ok('callLogs', 'save', { phone: '010-9999-1234', memo: '탄성 시공 날짜 문의' });
  assert.equal((await boss('callLogs', 'save', { phone: '010-12', memo: 'x' })).status, 400, '번호가 짧으면 거부');
  assert.equal((await boss('callLogs', 'save', { phone: '010-1111-2222', memo: ' ' })).status, 400, '메모 없으면 거부');

  assert.equal((await boss.ok('callLogs', 'list', { q: '5678' })).length, 1, '뒷자리 4자리');
  assert.equal((await boss.ok('callLogs', 'list', { q: '1234' })).length, 2, '가운데·뒷자리 어디든');
  assert.equal((await boss.ok('callLogs', 'list', { q: '재연락' }))[0].id, a.id, '메모 글자로도');
  const all = await boss.ok('callLogs', 'list', {});
  assert.equal(all.length, 2);
  assert.equal(all[0].writerName, '장경국', '작성자 이름');

  await boss.ok('callLogs', 'save', { ...a, memo: '줄눈 견적 문의 → 계약함' });
  assert.match((await boss.ok('callLogs', 'list', { q: '5678' }))[0].memo, /계약함/, '수정');

  await boss.ok('users', 'create', { role: 'MANAGER', loginId: 'callmgr', password: 'call12345', name: '상담없는실장', permissions: ['contract.view'], dataScope: 'all' });
  const mgr = client();
  await mgr.ok('auth', 'login', 'callmgr', 'call12345');
  assert.equal((await mgr('callLogs', 'list', {})).status, 403, '권한 없으면 조회 불가');
  assert.equal((await mgr('callLogs', 'save', { phone: '010-1111-2222', memo: 'x' })).status, 403, '작성 불가');

  const other = client();
  await other.ok('auth', 'login', 'otheradmin', 'other1234', 'other-co');
  assert.equal((await other.ok('callLogs', 'list', {})).length, 0, '다른 업체 상담내역은 안 보임');
  assert.equal((await other('callLogs', 'remove', a.id)).status, 404);
  await boss.ok('callLogs', 'remove', a.id);
  assert.equal((await boss.ok('callLogs', 'list', {})).length, 1, '삭제');

  // 업체 기능 스위치를 끄면 막힘
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { callLog: false } });
  assert.equal((await boss('callLogs', 'list', {})).status, 403, '기능을 끈 업체는 상담내역 불가');
  await sup.ok('companies', 'update', good.id, { features: {} });
});

test('시공일자·기사배정: schedule.edit 권한(관리자)만 — 권한 없는 실장은 계약 등록·수정해도 일정이 바뀌지 않음', async () => {
  const boss = client();
  await boss.ok('auth', 'login', 'admin', 'admin1234');
  await boss.ok('users', 'create', { role: 'MANAGER', loginId: 'nosched', password: 'nosched123', name: '일정없는실장', permissions: ['contract.view', 'contract.create', 'contract.edit'], dataScope: 'all' });
  const mgr = client();
  await mgr.ok('auth', 'login', 'nosched', 'nosched123');
  const step = { date: '2026-12-01', time: '09:00', assignType: 'engineer' };
  const c = await mgr.ok('contracts', 'create', { ...base, customerName: '일정권한고객', schedules: [step] });
  assert.equal(c.schedules[0].date, '', '권한 없으면 새 계약 시공일자는 비워 둠');
  await boss.ok('contracts', 'update', c.id, { ...(await boss.ok('contracts', 'get', c.id)), schedules: [step] });
  const after = await mgr.ok('contracts', 'get', c.id);
  assert.equal(after.schedules[0].date, '2026-12-01', '관리자는 시공일자 등록');
  await mgr.ok('contracts', 'update', c.id, { ...after, memo: '실장 수정', schedules: [{ ...step, date: '2026-12-25' }] });
  assert.equal((await mgr.ok('contracts', 'get', c.id)).schedules[0].date, '2026-12-01', '권한 없는 실장이 수정해도 일정은 그대로');
  assert.equal((await mgr('contracts', 'updateSchedule', c.id, 0, { date: '2026-12-25' })).status, 403, '일정관리에서도 불가');

  // 업체 기능 스위치(scheduleLock)를 끄면 예전처럼 계약 수정 권한으로 일정도 입력
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { scheduleLock: false } });
  await mgr.ok('contracts', 'update', c.id, { ...(await mgr.ok('contracts', 'get', c.id)), schedules: [{ ...step, date: '2026-12-25' }] });
  assert.equal((await mgr.ok('contracts', 'get', c.id)).schedules[0].date, '2026-12-25', '스위치를 끄면 실장도 시공일자 입력');
  await sup.ok('companies', 'update', good.id, { features: {} });

  await boss.ok('users', 'create', { role: 'MANAGER', loginId: 'leader1', password: 'leader123', name: '팀장', permissions: ['contract.view', 'contract.create', 'contract.edit', 'schedule.edit'], dataScope: 'all' });
  const leader = client();
  await leader.ok('auth', 'login', 'leader1', 'leader123');
  const c2 = await leader.ok('contracts', 'create', { ...base, customerName: '팀장고객', schedules: [step] });
  assert.equal(c2.schedules[0].date, '2026-12-01', '권한을 받은 팀장은 시공일자 등록 가능');
});

test('무상 시공(실계약금 0원): 입금 0원 줄만 있어도 계약 저장됨 (0원 입금 줄은 저장 안 함)', async () => {
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '정회원고객', customerPhone: '010-7171-0001', totalAmount: 0, payments: [{ kind: '계약금', method: '현금', amount: 0 }] });
  const got = await admin.ok('contracts', 'get', c.id);
  assert.equal(got.totalAmount, 0);
  assert.equal(got.payments.length, 0, '0원 입금 줄은 저장하지 않음');
});

test('계약서 상담자: 고객 서명 페이지에도 계약을 작성한 실장 이름', async () => {
  const me = await admin.ok('auth', 'me');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '상담자고객', customerPhone: '010-7272-0001' });
  const tk = (await admin.ok('contracts', 'requestSign', c.id)).url.split('/sign/')[1];
  const page = await client().ok('esign', 'getByToken', tk);
  assert.equal(page.contract.ownerName, me.user.name, '서명 페이지 계약서에 상담자 이름');
  assert.equal((await admin.ok('contracts', 'get', c.id)).ownerName, me.user.name, '사무실 계약서에도');
});

test('신화탄성 탄성·페인트 계약서(paintContract): 켜진 업체만 시공장소·품질보증·구역·AS보장·후기 페이백 저장, 업체 정보·상품 품질보증', async () => {
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const line = { name: '에코그리트', qty: 1, unitPrice: 500000, places: ['세탁실', '베란다', '거실'], warranty: '10년', zone: '앞뒤 베란다' };
  // v-base 는 기본 켜짐 — 운영자가 끄면 칸이 저장되지 않음
  await sup.ok('companies', 'update', good.id, { features: { paintContract: false } });
  const off = await admin.ok('contracts', 'create', { ...base, customerName: '탄성꺼짐', customerPhone: '010-7373-0001', category: '탄성', asCoverage: true, lineItems: [line] });
  const gotOff = await admin.ok('contracts', 'get', off.id);
  assert.equal(gotOff.lineItems[0].places, undefined, '꺼진 업체는 시공장소 저장 안 함');
  assert.equal(gotOff.asCoverage, undefined);
  // 운영자가 켬 + 업체 정보 칸
  const up = await sup.ok('companies', 'update', good.id, { features: { paintContract: true }, bizType: '건설업', bizItem: '페인트, 도장', csPhone: '1599-0000' });
  assert.equal(up.bizType, '건설업');
  assert.equal(up.csPhone, '1599-0000');
  const prod = await admin.ok('products', 'save', { name: '에코그리트', category: '탄성', price: 500000, warranty: '10년' });
  assert.equal(prod.warranty, '10년', '상품 품질보증');
  const c = await admin.ok('contracts', 'create', {
    ...base,
    customerName: '탄성고객',
    customerPhone: '010-7373-0002',
    category: '탄성',
    asCoverage: true,
    reviewPayback: true,
    lineItems: [{ ...line, productId: prod.id }, { name: '곰팡이방지 살균시공 (드레스룸)', qty: 1, unitPrice: 150000 }],
  });
  const got = await admin.ok('contracts', 'get', c.id);
  assert.deepEqual(got.lineItems[0].places, ['베란다', '세탁실'], '정해진 장소만, 정해진 순서로');
  assert.equal(got.lineItems[0].warranty, '10년');
  assert.equal(got.lineItems[0].zone, '앞뒤 베란다');
  assert.equal(got.lineItems[1].places, undefined, '장소 없는 줄은 그대로');
  assert.equal(got.totalAmount, 650000, '곰팡이방지 포함 합계');
  assert.equal(got.asCoverage, true);
  assert.equal(got.reviewPayback, true);
  // 수정: 체크를 풀면 저장되고 변경이력에 남음
  await admin.ok('contracts', 'update', c.id, { ...got, asCoverage: false });
  const edited = await admin.ok('contracts', 'get', c.id);
  assert.equal(edited.asCoverage, false, '수정 때 AS 보장 해제 저장');
  assert.equal(edited.reviewPayback, true, '안 바꾼 체크는 그대로');
  assert.deepEqual(edited.lineItems[0].places, ['베란다', '세탁실'], '수정해도 시공장소 그대로');
  assert.ok(edited.history.at(-1).changes.some((ch) => ch.label === 'AS 보장범위'), '변경이력에 AS 보장범위');
  // 서명 페이지도 같은 양식 (업체 정보 · 기능 표시)
  const tk = (await admin.ok('contracts', 'requestSign', c.id)).url.split('/sign/')[1];
  const page = await client().ok('esign', 'getByToken', tk);
  assert.equal(page.company.features?.paintContract, true, '서명 페이지에 양식 표시');
  assert.equal(page.company.csPhone, '1599-0000', '서명 페이지 계약서 하단 업체 정보');
  assert.deepEqual(page.contract.lineItems[0].places, ['베란다', '세탁실']);
  await sup.ok('companies', 'update', good.id, { features: {} });
});

test('업체별 따로 저장(parallelSave): 두 업체가 동시에 계약을 만들어도 번호가 겹치지 않고 번호표가 맞음', async () => {
  const other = client();
  await other.ok('auth', 'login', 'otheradmin', 'other1234', 'other-co');
  const brandOf = { a: base.brand, b: '다른업체' };
  const mk = (cl, tag, i) => cl.ok('contracts', 'create', { ...base, brand: brandOf[tag], customerName: `${tag}동시${i}`, customerPhone: `010-8${tag === 'a' ? 1 : 2}00-${String(1000 + i)}` });
  const made = await Promise.all(Array.from({ length: 12 }, (_, i) => [mk(admin, 'a', i), mk(other, 'b', i)]).flat());
  const ids = made.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, '계약 번호가 겹치지 않음');
  const pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  const { rows } = await pgc.query(`SELECT (SELECT max(id) FROM contracts)::int AS maxid, (SELECT (value->>'contracts')::int FROM meta WHERE key = 'seq') AS seq, (SELECT count(*) FROM contracts WHERE data->>'customerName' ~ '^[ab]동시[0-9]+$')::int AS n`);
  await pgc.end();
  assert.equal(rows[0].n, 24, '24건 모두 저장');
  assert.ok(rows[0].seq >= Math.max(...ids), '번호표가 이번에 만든 가장 큰 번호 이상 (다음 번호가 겹치지 않음)');
  // 다음 계약도 정상
  const next = await admin.ok('contracts', 'create', { ...base, customerName: '동시뒤고객', customerPhone: '010-8300-0001' });
  assert.ok(next.id > Math.max(...ids));
});

test('매입관리: 관리자 등록·수정·삭제, 기간 조회, 권한 없는 실장 차단, 다른 업체와 분리', async () => {
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const cos = await sup.ok('companies', 'list');
  const good = cos.find((x) => x.code === 'thegood');
  const oth = cos.find((x) => x.code === 'other-co');
  // v-base 는 기본 켜짐 — 운영자가 끄면 막힘, 다시 켜면 사용
  await sup.ok('companies', 'update', good.id, { features: { purchases: false } });
  assert.equal((await admin('purchases', 'list', {})).status, 403, '기능 꺼진 업체는 막힘');
  await sup.ok('companies', 'update', good.id, { features: { purchases: true, stocks: true } });
  await sup.ok('companies', 'update', oth.id, { features: { purchases: true, stocks: true } });
  const boss = client();
  await boss.ok('auth', 'login', 'admin', 'admin1234');
  const a = await boss.ok('purchases', 'save', { date: '2026-09-03', category: '줄눈', vendor: '자재상', item: '줄눈재 20박스', amount: '1,200,000' });
  assert.equal(a.amount, 1200000, '쉼표 있는 금액도 숫자로');
  await boss.ok('purchases', 'save', { date: '2026-10-05', category: '없는구분', item: '공구', amount: 30000 });
  assert.equal((await boss('purchases', 'save', { date: '2026-10-05', item: '공구', amount: 0 })).status, 400, '0원 거부');
  assert.equal((await boss('purchases', 'save', { date: '', item: '공구', amount: 100 })).status, 400, '날짜 없으면 거부');
  assert.equal((await boss('purchases', 'save', { date: '2026-10-05', item: ' ', amount: 100 })).status, 400, '품목 없으면 거부');

  const sept = await boss.ok('purchases', 'list', { from: '2026-09-01', to: '2026-09-30' });
  assert.deepEqual(sept.map((r) => r.item), ['줄눈재 20박스'], '기간 안 매입만');
  const all = await boss.ok('purchases', 'list', {});
  assert.equal(all.length, 2);
  assert.equal(all[0].category, '공통', '모르는 구분은 공통으로');

  await boss.ok('purchases', 'save', { ...a, amount: 1000000 });
  assert.equal((await boss.ok('purchases', 'list', { from: '2026-09-01', to: '2026-09-30' }))[0].amount, 1000000, '수정');
  await boss.ok('purchases', 'remove', a.id);
  assert.equal((await boss.ok('purchases', 'list', {})).length, 1, '삭제');

  await boss.ok('users', 'create', { role: 'MANAGER', loginId: 'buymgr', password: 'buy12345', name: '매입실장', permissions: ['stats.view'], dataScope: 'all' });
  const mgr = client();
  await mgr.ok('auth', 'login', 'buymgr', 'buy12345');
  assert.equal((await mgr('purchases', 'list', {})).status, 403, '매입 권한 없으면 조회 불가');
  assert.equal((await mgr('purchases', 'save', { date: '2026-10-05', item: 'x', amount: 1 })).status, 403, '등록 불가');

  const other = client(); // 위 '업체 주소 코드' 시험에서 만든 다른 업체
  await other.ok('auth', 'login', 'otheradmin', 'other1234', 'other-co');
  assert.equal((await other.ok('purchases', 'list', {})).length, 0, '다른 업체 매입은 안 보임');
  const mine = (await boss.ok('purchases', 'list', {}))[0];
  assert.equal((await other('purchases', 'remove', mine.id)).status, 404, '다른 업체 매입 삭제 불가');
  await sup.ok('companies', 'update', good.id, { features: {} });
  await sup.ok('companies', 'update', oth.id, { features: {} });
});

test('재고체크: 품목 등록(처음 수량), 입고·사용·실사로 현재고 계산, 매입과 연결된 입고, 기록 있는 품목은 사용 안 함', async () => {
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const cos = await sup.ok('companies', 'list');
  const good = cos.find((x) => x.code === 'thegood');
  const oth = cos.find((x) => x.code === 'other-co');
  // v-base 는 기본 켜짐 — 운영자가 끄면 막힘, 다시 켜면 사용
  await sup.ok('companies', 'update', good.id, { features: { stocks: false } });
  assert.equal((await admin('stocks', 'list', {})).status, 403, '기능 꺼진 업체는 막힘');
  await sup.ok('companies', 'update', good.id, { features: { purchases: true, stocks: true } });
  await sup.ok('companies', 'update', oth.id, { features: { purchases: true, stocks: true } });
  const boss = client();
  await boss.ok('auth', 'login', 'admin', 'admin1234');
  const paint = await boss.ok('stocks', 'saveItem', { name: '탄성 페인트', spec: '화이트 18L', unit: '통', minQty: 3, startQty: 5, startDate: '2026-09-30' });
  assert.equal(paint.qty, 5, '처음 수량');
  assert.equal((await boss('stocks', 'saveItem', { name: '탄성 페인트', spec: '화이트 18L' })).status, 400, '같은 이름·규격 중복');

  await boss.ok('stocks', 'addMove', paint.id, { date: '2026-10-01', type: '사용', qty: 2, memo: '현장' });
  let it = await boss.ok('stocks', 'addMove', paint.id, { date: '2026-10-02', type: '입고', qty: '1.5' });
  assert.equal(it.qty, 4.5, '5 - 2 + 1.5');
  it = await boss.ok('stocks', 'addMove', paint.id, { date: '2026-10-03', type: '실사', qty: 4 });
  assert.equal(it.qty, 4, '실사 수량으로 맞춤');
  assert.equal((await boss('stocks', 'addMove', paint.id, { date: '2026-10-03', type: '도난', qty: 1 })).status, 400, '모르는 종류');
  assert.equal((await boss('stocks', 'addMove', paint.id, { date: '2026-10-03', type: '사용', qty: 0 })).status, 400, '0 사용');

  // 매입하면서 입고 → 재고 증가, 매입 수정·삭제 시 같이 반영
  const buy = await boss.ok('purchases', 'save', { date: '2026-10-04', item: '페인트 구매', amount: 300000, stockItemId: paint.id, stockQty: 3 });
  assert.equal(buy.stockQty, 3);
  const qtyNow = async () => (await boss.ok('stocks', 'list', {})).find((r) => r.id === paint.id).qty;
  assert.equal(await qtyNow(), 7, '매입 입고 +3');
  const linked = (await boss.ok('stocks', 'list', {})).find((r) => r.id === paint.id).moves.find((m) => m.purchaseId === buy.id);
  assert.equal((await boss('stocks', 'removeMove', paint.id, linked.id)).status, 400, '매입 연결 입고는 재고에서 못 지움');
  await boss.ok('purchases', 'save', { ...buy, stockQty: 2 });
  assert.equal(await qtyNow(), 6, '매입 수정 → 입고 2로');
  await boss.ok('purchases', 'remove', buy.id);
  assert.equal(await qtyNow(), 4, '매입 삭제 → 입고도 삭제');

  const first = (await boss.ok('stocks', 'list', {})).find((r) => r.id === paint.id).moves[1];
  await boss.ok('stocks', 'removeMove', paint.id, first.id);
  await boss.ok('stocks', 'removeItem', paint.id);
  assert.equal((await boss.ok('stocks', 'list', {})).length, 0, '기록 있는 품목은 숨김(사용 안 함)');
  assert.equal((await boss.ok('stocks', 'list', { includeInactive: true }))[0].active, false);
  const empty = await boss.ok('stocks', 'saveItem', { name: '마스킹테이프' });
  await boss.ok('stocks', 'removeItem', empty.id);
  assert.equal((await boss.ok('stocks', 'list', { includeInactive: true })).length, 1, '기록 없는 품목은 삭제');

  const mgr = client();
  await mgr.ok('auth', 'login', 'buymgr', 'buy12345'); // 매입관리 시험의 실장 (재고 권한 없음)
  assert.equal((await mgr('stocks', 'list', {})).status, 403, '재고 권한 없으면 차단');
  const other = client();
  await other.ok('auth', 'login', 'otheradmin', 'other1234', 'other-co');
  assert.equal((await other.ok('stocks', 'list', { includeInactive: true })).length, 0, '다른 업체 재고는 안 보임');
  assert.equal((await other('stocks', 'addMove', paint.id, { date: '2026-10-05', type: '입고', qty: 1 })).status, 404, '다른 업체 품목 기록 불가');
  await sup.ok('companies', 'update', good.id, { features: {} });
  await sup.ok('companies', 'update', oth.id, { features: {} });
});

test('매입·매출관리: 매출(계약 외 수입)도 저장, 박람회 구분, 매출은 재고 입고와 연결 안 함', async () => {
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { purchases: true, stocks: true } });
  const fair = await admin.ok('purchases', 'save', { date: '2026-12-02', category: '박람회', item: '박람회 부스비', amount: 300000 });
  assert.equal(fair.kind, '매입', '기본은 매입');
  assert.equal(fair.category, '박람회', '박람회 구분');
  const sale = await admin.ok('purchases', 'save', { kind: '매출', date: '2026-12-02', category: '박람회', item: '박람회 현장 판매', amount: 120000 });
  assert.equal(sale.kind, '매출');
  const item = await admin.ok('stocks', 'saveItem', { name: '매출시험자재', unit: '통' });
  // 매입으로 재고 입고 연결 → 매출로 바꾸면 입고 연결이 빠짐
  const linked = await admin.ok('purchases', 'save', { date: '2026-12-03', item: '자재 구입', amount: 50000, stockItemId: item.id, stockQty: 4 });
  assert.equal((await admin.ok('stocks', 'list', {})).find((x) => x.id === item.id).qty, 4);
  const changed = await admin.ok('purchases', 'save', { ...linked, kind: '매출', stockItemId: item.id, stockQty: 4 });
  assert.equal(changed.stockItemId, undefined, '매출은 재고 연결 없음');
  assert.equal((await admin.ok('stocks', 'list', {})).find((x) => x.id === item.id).qty, 0, '연결된 입고도 지워짐');
  const dec = await admin.ok('purchases', 'list', { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(dec.map((r) => r.kind).sort(), ['매입', '매출', '매출']);
  await sup.ok('companies', 'update', good.id, { features: {} });
});

test('시공 사진 (회차별, 기능 stepPhotos): 1~4차, 사무실·배정 기사가 올리고 회차마다 장수, 기사는 본인 회차·본인 사진만, 스위치 끔', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const gongId = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong').id;
  const steps = ['2027-05-01', '2027-05-08', '2027-05-15', '2027-05-22'].map((date, i) => ({ date, time: '09:00', assignType: 'engineer', engineerId: i === 1 ? gongId : '' }));
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '조명사진고객', customerPhone: '010-7070-8080', schedules: steps });
  assert.equal(c.schedules.length, 4, '시공 회차 ①~④ 네 번까지');
  assert.equal(c.schedules[3].date, '2027-05-22');

  const img = (t) => 'data:image/jpeg;base64,' + Buffer.from(`step-photo-${t}`).toString('base64');
  const r = await admin.ok('contracts', 'addStepPhotos', c.id, 0, [img(1), img(2), img(3)]);
  assert.equal(r.photoCount, 3);
  assert.equal((await admin('contracts', 'addStepPhotos', c.id, 0, [1, 2, 3, 4, 5, 6].map(img))).status, 400, '한 번에 5장까지');
  assert.equal((await admin('contracts', 'addStepPhotos', c.id, 7, [img(9)])).status, 404, '없는 회차');
  assert.equal((await admin.ok('contracts', 'get', c.id)).schedules[0].photoCount, 3, '회차에 사진 장수');
  assert.equal((await admin.ok('contracts', 'list', {})).find((x) => x.id === c.id).schedules[0].image, undefined, '목록에는 사진 없이');

  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  assert.equal((await eng.ok('engineerApp', 'addStepPhotos', c.id, 1, [img('e1'), img('e2')])).photoCount, 2, '기사는 본인 회차(②)에 올림');
  assert.equal((await eng('engineerApp', 'addStepPhotos', c.id, 0, [img('e3')])).status, 403, '다른 회차에는 못 올림');
  const all = await eng.ok('engineerApp', 'stepPhotos', c.id);
  assert.equal(all.length, 5, '배정된 계약의 사진은 모든 회차 보기');
  const officePhoto = all.find((p) => p.stepIndex === 0);
  const myPhoto = all.find((p) => p.stepIndex === 1);
  assert.equal((await eng('engineerApp', 'removeStepPhoto', c.id, officePhoto.id)).status, 403, '기사는 본인이 올린 사진만 지움');
  assert.equal((await eng.ok('engineerApp', 'removeStepPhoto', c.id, myPhoto.id)).photoCount, 1);
  assert.equal((await admin.ok('contracts', 'stepPhotos', c.id, 1)).length, 1, '사무실에서 회차별로 보기');
  await admin.ok('contracts', 'removeStepPhoto', c.id, officePhoto.id);
  const after = await admin.ok('contracts', 'get', c.id);
  assert.equal(after.schedules[0].photoCount, 2);
  await admin.ok('contracts', 'update', c.id, { ...after, memo: '수정' });
  assert.equal((await admin.ok('contracts', 'get', c.id)).schedules[0].photoCount, 2, '계약을 수정해도 사진 장수 그대로');

  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { stepPhotos: false } });
  assert.equal((await admin('contracts', 'stepPhotos', c.id)).status, 403, '기능을 끈 업체는 시공 사진 불가');
  assert.equal((await eng('engineerApp', 'addStepPhotos', c.id, 1, [img('x')])).status, 403);
  await sup.ok('companies', 'update', good.id, { features: {} });
});

test('시공 사진 정리 (photoArchive): 관리자만, 시공일 기간으로 대상 확인 → 사진 받기 → 정리(지움), 정리 기록 남김, 기간 밖은 그대로', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const img = (t) => 'data:image/jpeg;base64,' + Buffer.from(`archive-${t}`).toString('base64');
  const c = await admin.ok('contracts', 'create', {
    ...base,
    customerName: '정리고객',
    customerPhone: '010-6161-7171',
    schedules: [
      { date: '2025-03-10', time: '09:00', assignType: 'engineer' },
      { date: '2025-09-10', time: '09:00', assignType: 'engineer' },
    ],
  });
  await admin.ok('contracts', 'addStepPhotos', c.id, 0, [img(1), img(2), img(3)]);
  await admin.ok('contracts', 'addStepPhotos', c.id, 1, [img(4)]);
  const range = { from: '2025-01-01', to: '2025-06-30' };

  const sum = await admin.ok('photoArchive', 'summary', range);
  const mine = sum.contracts.find((x) => x.id === c.id);
  assert.deepEqual(mine.steps.map((s) => [s.stepIndex, s.photoCount]), [[0, 3]], '기간 안 회차(①)만 대상');
  assert.equal((await admin('photoArchive', 'summary', { from: '2025-07-01', to: '2025-01-01' })).status, 400, '기간이 거꾸로면 거부');

  const got = await admin.ok('photoArchive', 'photos', [c.id], range);
  assert.equal(got[0].photos.length, 3);
  assert.ok(got[0].photos.every((p) => p.stepIndex === 0 && p.image.startsWith('data:image/')), '사진 내용까지 받음');
  assert.equal((await admin('photoArchive', 'photos', [1, 2, 3, 4, 5, 6], range)).status, 400, '한 번에 계약 5건까지');

  await admin.ok('users', 'create', { role: 'MANAGER', loginId: 'arcmgr', password: 'arc12345', name: '정리못하는실장', permissions: ['contract.view', 'contract.edit'], dataScope: 'all' });
  const mgr = client();
  await mgr.ok('auth', 'login', 'arcmgr', 'arc12345');
  assert.equal((await mgr('photoArchive', 'summary', range)).status, 403, '실장은 정리 불가 (관리자만)');

  assert.equal((await admin.ok('photoArchive', 'purge', [c.id], range)).removed, 3);
  const after = await admin.ok('contracts', 'get', c.id);
  assert.equal(after.schedules[0].photoCount, 0);
  assert.equal(after.schedules[0].photosArchived.count, 3, '정리 기록 (몇 장·언제)');
  assert.equal(after.schedules[1].photoCount, 1, '기간 밖 회차(②)는 그대로');
  assert.equal((await admin.ok('contracts', 'stepPhotos', c.id)).length, 1);
  assert.ok(after.history.some((h) => h.action === '시공 사진 정리'), '변경이력');
  await admin.ok('contracts', 'update', c.id, { ...after, memo: '정리 뒤 수정' });
  assert.equal((await admin.ok('contracts', 'get', c.id)).schedules[0].photosArchived.count, 3, '계약을 고쳐도 정리 기록 유지');

  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { photoArchive: false } });
  assert.equal((await admin('photoArchive', 'summary', range)).status, 403, '기능을 끈 업체는 불가');
  await sup.ok('companies', 'update', good.id, { features: {} });
});

test('조명 구분으로 새 업체 등록 + 팀관리 [목수팀·전선팀·조명팀 넣기] (아르떼): 시공팀으로, 다시 눌러도 중복 없음', async () => {
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const arte = await sup.ok('companies', 'create', {
    company: { code: 'arte', name: '아르떼', categories: ['조명', '목공', '전선', '기타'], periodStart: '2026-01-01', periodEnd: '2027-12-31' },
    admin: { loginId: 'arteadmin', password: 'arte12345', name: '아르떼관리자' },
  });
  assert.deepEqual(arte.categories, ['조명', '목공', '전선', '기타']);
  const a = client();
  await a.ok('auth', 'login', 'arteadmin', 'arte12345', 'arte');
  assert.deepEqual((await a.ok('teams', 'addLightingTeams')).added, ['목수팀', '전선팀', '조명팀']);
  assert.deepEqual((await a.ok('teams', 'addLightingTeams')).added, [], '다시 눌러도 중복 없음');
  const teams = await a.ok('teams', 'list');
  assert.deepEqual(teams.filter((t) => t.kind === '시공팀').map((t) => t.name).sort(), ['목수팀', '전선팀', '조명팀']);
});

test('아르떼 바로 반영 묶음: 입금 확인자, 주 연락처, 세대 링크, 검수(점검 완료), 사진 품목·공간·특이사항, 기사 프로필, 고객 상담 버튼', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const gongId = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong').id;

  // 주 연락처 · 세대 링크 · 입금 확인자
  const c = await admin.ok('contracts', 'create', {
    ...base,
    customerName: '아르떼묶음고객',
    customerPhone: '010-5050-1111',
    customerPhone2: '010-5050-2222',
    primaryPhone: 2,
    totalAmount: 800000,
    links: [{ title: '도면 폴더', url: 'https://example.com/plan' }, { title: '잘못된 주소', url: 'javascript:alert(1)' }, { url: 'http://example.com/x' }],
    payments: [{ date: '2026-12-01', kind: '계약금', method: '계좌이체', amount: 100000 }],
    schedules: [{ date: '2026-12-10', time: '09:00', assignType: 'engineer', engineerId: gongId }],
  });
  assert.equal(c.primaryPhone, 2, '주 연락처 ②');
  assert.deepEqual(c.links, [{ title: '도면 폴더', url: 'https://example.com/plan' }, { title: 'example.com/x', url: 'http://example.com/x' }], 'http(s) 주소만, 제목 없으면 주소로');
  assert.equal(c.payments[0].byName, '장경국', '입금 확인자 = 등록한 사람');
  const added = await admin.ok('contracts', 'addPayment', c.id, { date: '2026-12-02', kind: '잔금', method: '현금', amount: 50000 });
  assert.equal(added.payments[1].byName, '장경국');
  const noPhone2 = await admin.ok('contracts', 'update', c.id, { ...added, customerPhone2: '', primaryPhone: 2 });
  assert.equal(noPhone2.primaryPhone, 1, '연락처②가 없으면 주 연락처는 ①');
  assert.equal(noPhone2.payments[0].byName, '장경국', '수정해도 확인자 그대로');

  // 검수
  const bare = await admin.ok('contracts', 'create', { ...base, customerName: '검수고객', customerPhone: '010-5050-3333' });
  const fail = await admin('contracts', 'setReview', bare.id, true);
  assert.equal(fail.status, 400, '시공내역·금액이 없으면 점검 완료 불가');
  assert.match(fail.error.message, /시공내역·금액/);
  const reviewed = await admin.ok('contracts', 'setReview', c.id, true);
  assert.equal(reviewed.review.byName, '장경국', '검수자 기록');
  assert.ok(reviewed.review.at, '검수 일시 기록');
  assert.equal((await admin.ok('contracts', 'update', c.id, { ...reviewed, memo: '고침' })).review.byName, '장경국', '계약을 고쳐도 검수 기록 유지');
  assert.equal((await admin.ok('contracts', 'setReview', c.id, false)).review, null, '점검 완료 취소');

  // 사진 품목·공간·특이사항 + 촬영 시각
  const img = (t) => 'data:image/jpeg;base64,' + Buffer.from(`note-${t}`).toString('base64');
  await admin.ok('contracts', 'addStepPhotos', c.id, 0, [{ image: img(1), takenAt: '2026-12-10T01:02:03.000Z', item: '다운라이트', space: '거실' }]);
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  await eng.ok('engineerApp', 'addStepPhotos', c.id, 0, [img(2)]);
  const ps = await admin.ok('contracts', 'stepPhotos', c.id, 0);
  const office = ps.find((p) => p.item === '다운라이트');
  const mine = ps.find((p) => p.byEngineerId === gongId);
  assert.equal(office.space, '거실');
  assert.equal(office.takenAt, '2026-12-10T01:02:03.000Z', '촬영 시각');
  await eng.ok('engineerApp', 'updateStepPhoto', c.id, mine.id, { space: '안방', item: '실링팬', memo: '천장 보강 필요 — 추가 작업' });
  assert.equal((await eng('engineerApp', 'updateStepPhoto', c.id, office.id, { memo: 'x' })).status, 403, '기사는 본인 사진만 고침');
  await admin.ok('contracts', 'updateStepPhoto', c.id, office.id, { item: '다운라이트 3인치', space: '거실', memo: '' });
  const ps2 = await admin.ok('contracts', 'stepPhotos', c.id, 0);
  assert.equal(ps2.find((p) => p.id === mine.id).memo, '천장 보강 필요 — 추가 작업');
  assert.equal(ps2.find((p) => p.id === office.id).item, '다운라이트 3인치');
  assert.deepEqual((await eng.ok('engineerApp', 'contract', c.id)).contracts.find((x) => x.id === c.id).links.map((l) => l.title), ['도면 폴더', 'example.com/x'], '기사도 참고 링크 봄');

  // 기사 프로필
  const e = await admin.ok('engineers', 'save', { name: '프로필기사', phone: '010-5050-4444', region: '경기 남양주', serviceArea: '서울 동부·경기 동부', specialty: '간접조명 목공', strengths: '마감 꼼꼼 / 주말 불가' });
  assert.deepEqual([e.region, e.serviceArea, e.specialty, e.strengths], ['경기 남양주', '서울 동부·경기 동부', '간접조명 목공', '마감 꼼꼼 / 주말 불가']);

  // 고객 상담 버튼 (운영자가 업체 정보에 입력)
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { csPhone: '1588-0000', kakaoUrl: 'https://pf.kakao.com/_abc/chat', csHours: '평일 9시~18시' });
  const cust = client();
  const me = await cust.ok('customerApp', 'login', 'thegood', '아르떼묶음고객', '010-5050-1111');
  assert.deepEqual(me.company.help, { csPhone: '1588-0000', kakaoUrl: 'https://pf.kakao.com/_abc/chat', csHours: '평일 9시~18시' });

  // 기능 스위치를 끄면: 검수 막힘, 링크는 예전 값 그대로, 상담 버튼 없음
  await sup.ok('companies', 'update', good.id, { features: { contractReview: false, householdLinks: false, customerHelp: false } });
  assert.equal((await admin('contracts', 'setReview', c.id, true)).status, 403);
  const kept = await admin.ok('contracts', 'update', c.id, { ...(await admin.ok('contracts', 'get', c.id)), links: [] });
  assert.equal(kept.links.length, 2, '링크 기능을 끄면 저장된 링크는 건드리지 않음');
  assert.equal((await cust.ok('customerApp', 'me')).company.help, null);
  await sup.ok('companies', 'update', good.id, { features: {} });
});

test('시공 도면 (drawings): 층별 도면 그림 + 조명 아이콘 저장·옮김·제품 연결, 잘못된 값 정리, 목록에는 싣지 않음, 삭제, 기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const c = await admin.ok('contracts', 'create', {
    ...base,
    customerName: '도면고객',
    customerPhone: '010-4747-1111',
    lineItems: [
      { name: '다운라이트 3인치', qty: 6, unitPrice: 30000 },
      { name: '실링팬', qty: 1, unitPrice: 250000 },
    ],
  });
  const img = 'data:image/png;base64,' + Buffer.from('floor-plan').toString('base64');
  assert.equal((await admin('contracts', 'saveDrawing', c.id, { name: '1층', icons: [] })).status, 400, '새 도면은 그림 필수');
  const r = await admin.ok('contracts', 'saveDrawing', c.id, { name: '1층', image: img, w: 1200, h: 800, icons: [] });
  const id = r.drawing.id;
  assert.equal(r.drawing.name, '1층');
  const icons = [
    { id: 'a', type: 'downlight', x: 12.345, y: 40, line: 0, note: '거실' },
    { id: 'b', type: 'ceilingfan', x: 150, y: -3, line: 1 }, // 밖으로 나간 위치는 0~100 으로
    { id: 'c', type: '없는종류', x: 50, y: 50, line: 9 }, // 모르는 종류 → 기타, 없는 상품 줄 → 연결 없음
  ];
  await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: id, icons });
  const list = await admin.ok('contracts', 'drawings', c.id);
  assert.equal(list.length, 1);
  assert.ok(list[0].image.startsWith('data:image/png'), '그림까지 받음');
  assert.deepEqual(
    list[0].icons.map((i) => [i.id, i.type, i.x, i.y, i.line]),
    [['a', 'downlight', 12.35, 40, 0], ['b', 'ceilingfan', 100, 0, 1], ['c', 'etc', 50, 50, null]],
  );
  // 옮기기(위치만 바꿔 저장) — 그림은 그대로
  await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: id, icons: list[0].icons.map((i) => (i.id === 'a' ? { ...i, x: 70, y: 20 } : i)) });
  const moved = (await admin.ok('contracts', 'drawings', c.id))[0];
  assert.deepEqual([moved.icons[0].x, moved.icons[0].y], [70, 20]);
  assert.equal(moved.imageId, list[0].imageId, '그림은 그대로');
  // 도형·선·글자: 모르는 종류는 빠지고, 위치 0~100, 색은 정해진 것만, 빈 글자는 빠짐, 아이콘만 저장하면 도형 그대로
  await admin.ok('contracts', 'saveDrawing', c.id, {
    drawingId: id,
    icons: moved.icons,
    shapes: [
      { id: 's1', kind: 'rect', x: 10, y: 10, x2: 120, y2: 30, color: '#2563eb', size: 4, fill: true },
      { id: 's2', kind: 'arrow', x: 5, y: 5, x2: 50, y2: 50, color: 'red', size: 99 },
      { id: 's3', kind: 'text', x: 40, y: 60, text: '거실 높이 2.4m' },
      { id: 's4', kind: 'text', x: 1, y: 1, text: '   ' },
      { id: 's5', kind: 'star', x: 1, y: 1 },
      { id: 's6', kind: 'line', x: 1, y: 1, x2: 2, y2: 2, fill: true },
    ],
  });
  const sh = (await admin.ok('contracts', 'drawings', c.id))[0].shapes;
  assert.deepEqual(sh.map((x) => x.id), ['s1', 's2', 's3', 's6']);
  assert.deepEqual([sh[0].x2, sh[0].color, sh[0].size, sh[0].fill], [100, '#2563eb', 4, true]);
  assert.deepEqual([sh[1].color, sh[1].size], ['#ef4444', 8], '모르는 색 → 기본 색, 굵기 1~8');
  assert.equal(sh[2].text, '거실 높이 2.4m');
  assert.equal(sh[3].fill, false, '선은 칠하기 없음');
  await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: id, icons: moved.icons });
  assert.equal((await admin.ok('contracts', 'drawings', c.id))[0].shapes.length, 4, '아이콘만 저장하면 도형 그대로');
  // 2층 추가 → 목록(가벼운 계약)에는 도면이 없음
  await admin.ok('contracts', 'saveDrawing', c.id, { name: '2층', image: img, icons: [{ type: 'pendant', x: 1, y: 1 }] });
  assert.equal((await admin.ok('contracts', 'drawings', c.id)).length, 2);
  assert.equal((await admin.ok('contracts', 'list', {})).find((x) => x.id === c.id).drawings, undefined, '계약 목록에는 도면 없음');
  assert.ok((await admin.ok('contracts', 'get', c.id)).history.some((h) => h.action === '도면 추가'), '변경이력');
  // 계약을 고쳐도 도면 그대로
  await admin.ok('contracts', 'update', c.id, { ...(await admin.ok('contracts', 'get', c.id)), memo: '고침' });
  assert.equal((await admin.ok('contracts', 'drawings', c.id)).length, 2);
  // 삭제
  await admin.ok('contracts', 'removeDrawing', c.id, id);
  const left = await admin.ok('contracts', 'drawings', c.id);
  assert.deepEqual(left.map((d) => d.name), ['2층']);
  // 기사는 사무실 도면 API 불가
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  assert.notEqual((await eng('contracts', 'drawings', c.id)).status, 200);
  // 기능 스위치
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { drawings: false } });
  assert.equal((await admin('contracts', 'drawings', c.id)).status, 403, '기능을 끈 업체는 도면 불가');
  await sup.ok('companies', 'update', good.id, { features: {} });
});

test('고객 도면 보기 (customerDrawings): 제품 사양·사진 → 고객이 도면에서 아이콘을 누르면 제품 설명, 메모는 안 보임, 다른 고객 불가, 기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const prod = await admin.ok('products', 'save', { name: '다운라이트 3인치 (고객도면)', kind: '패키지', category: '조명', price: 30000, spec: '3인치 LED 6W · 4000K' });
  assert.equal(prod.spec, '3인치 LED 6W · 4000K');
  const photo = 'data:image/png;base64,' + Buffer.from('product-photo').toString('base64');
  assert.equal((await admin('products', 'setPhoto', prod.id, 'data:text/html;base64,AAAA')).status, 400, '그림만');
  assert.equal((await admin.ok('products', 'setPhoto', prod.id, photo)).hasPhoto, true);
  assert.equal((await admin.ok('products', 'photo', prod.id)).image, photo);
  assert.equal((await admin.ok('products', 'list', { includeInactive: true })).find((x) => x.id === prod.id).hasPhoto, true);
  // 상품을 고쳐도 사진 표시는 그대로
  await admin.ok('products', 'save', { ...prod, hasPhoto: undefined, price: 31000 });
  assert.equal((await admin.ok('products', 'list', { includeInactive: true })).find((x) => x.id === prod.id).hasPhoto, true);

  const c = await admin.ok('contracts', 'create', {
    ...base,
    customerName: '도면보는고객',
    customerPhone: '010-4848-2222',
    lineItems: [
      { productId: prod.id, name: prod.name, qty: 4, unitPrice: 30000 },
      { name: '직접 쓴 품목', qty: 1, unitPrice: 10000 },
    ],
  });
  const img = 'data:image/png;base64,' + Buffer.from('floor').toString('base64');
  const dr = await admin.ok('contracts', 'saveDrawing', c.id, { name: '1층', image: img, icons: [{ id: 'a', type: 'downlight', x: 10, y: 10, line: 0, note: '사무실 메모' }, { id: 'b', type: 'switch', x: 20, y: 20, line: 1 }] });
  await admin.ok('contracts', 'confirmDrawing', c.id, dr.drawing.id); // 확정해야 고객에게 보임 (drawingConfirm)

  const cust = client();
  const me = await cust.ok('customerApp', 'login', 'thegood', '도면보는고객', '01048482222');
  assert.equal(me.contracts.find((x) => x.id === c.id).drawingCount, 1);
  const d = await cust.ok('customerApp', 'drawings', c.id);
  assert.equal(d.drawings.length, 1);
  assert.equal(d.drawings[0].image, img);
  assert.equal(d.drawings[0].icons[0].note, undefined, '사무실 메모는 고객에게 안 보임');
  assert.deepEqual(d.drawings[0].shapes, [], '도형 칸은 항상 있음');
  assert.deepEqual(d.lines[0], { name: prod.name, qty: 4, detail: '', spec: '3인치 LED 6W · 4000K', photo });
  assert.equal(d.lines[1].photo, '');
  // 다른 고객의 계약은 불가
  const other = await admin.ok('contracts', 'create', { ...base, customerName: '남의고객', customerPhone: '010-4848-3333' });
  assert.equal((await cust('customerApp', 'drawings', other.id)).status, 404);
  // 사진 지우기
  await admin.ok('products', 'setPhoto', prod.id, '');
  assert.equal((await cust.ok('customerApp', 'drawings', c.id)).lines[0].photo, '');
  // 기능 스위치: customerDrawings 를 끄면 고객 도면 불가 (사무실 도면은 그대로)
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { customerDrawings: false } });
  assert.equal((await cust('customerApp', 'drawings', c.id)).status, 403);
  assert.equal((await cust.ok('customerApp', 'me')).contracts.find((x) => x.id === c.id).drawingCount, 0);
  assert.equal((await admin.ok('contracts', 'drawings', c.id)).length, 1);
  await sup.ok('companies', 'update', good.id, { features: {} });
  // 상품을 지우면 사진도 함께
  await admin.ok('products', 'setPhoto', prod.id, photo);
  await admin.ok('products', 'remove', prod.id);
});

test('계약서 스캔 (contractScan): 기본 꺼짐, 켜면 사진 → 칸 값(저장 안 함), 키 없으면 연결 안 됨, 권한', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  assert.equal((await admin('contracts', 'scanStatus')).status, 403, '기본 꺼짐');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { contractScan: true } });
  try {
    assert.deepEqual(await admin.ok('contracts', 'scanStatus'), { configured: true });
    assert.equal((await admin('contracts', 'scanPaper', 'data:text/plain;base64,AAAA')).status, 400, '그림만');
    const before = (await admin.ok('contracts', 'list', {})).length;
    const img = 'data:image/jpeg;base64,' + Buffer.from('paper').toString('base64');
    const r = await admin.ok('contracts', 'scanPaper', img);
    assert.equal(r.customerName, '스캔고객');
    assert.equal(r.aptName, '래미안 아파트', '주소 → 아파트 칸');
    assert.deepEqual([r.dong, r.ho, r.contractDate], ['101', '1203', '2026-11-20']);
    assert.deepEqual(r.lineItems, [{ name: '다운라이트 3인치', qty: 12, unitPrice: 25000 }]);
    assert.deepEqual(r.uncertain, ['customerPhone']);
    assert.equal((await admin.ok('contracts', 'list', {})).length, before, '저장하지 않음');
    // 기사는 계약 등록 권한 없음
    const eng = client();
    await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
    assert.notEqual((await eng('contracts', 'scanPaper', img)).status, 200);
    // 서버에 키가 없으면 연결 안 됨
    delete process.env.OCR_FAKE;
    const key = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      assert.deepEqual(await admin.ok('contracts', 'scanStatus'), { configured: false });
      assert.equal((await admin('contracts', 'scanPaper', img)).status, 400);
    } finally {
      process.env.OCR_FAKE = '1';
      if (key) process.env.ANTHROPIC_API_KEY = key;
    }
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('계약서에 시공 도면 넣기 (drawingsInContract): 서명 링크로 도면 그림·도형, 아이콘 메모는 고객에게 안 보임, 기능 끄면 빈 목록', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '도면계약서고객', customerPhone: '010-5858-1111', lineItems: [{ name: '다운라이트', qty: 3, unitPrice: 20000 }] });
  const img = 'data:image/png;base64,' + Buffer.from('room').toString('base64');
  const dr = await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: img, w: 800, h: 600, icons: [{ id: 'a', type: 'downlight', x: 10, y: 20, line: 0, note: '사무실 메모' }], shapes: [{ id: 's', kind: 'text', x: 5, y: 5, text: '거실 2.4m' }] });
  await admin.ok('contracts', 'confirmDrawing', c.id, dr.drawing.id);
  const { token } = await admin.ok('contracts', 'requestSign', c.id);
  const anon = client();
  const doc = await anon.ok('esign', 'getByToken', token);
  assert.equal(doc.contract.drawings.length, 1, '계약서에 도면이 있다는 표시');
  assert.equal(doc.contract.drawings[0].icons[0].note, undefined, '계약서 화면에도 메모 없음');
  const groups = await anon.ok('esign', 'drawings', token);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].drawings[0].name, '거실');
  assert.equal(groups[0].drawings[0].image, img);
  assert.equal(groups[0].drawings[0].icons[0].note, undefined, '고객에게 메모 안 보임');
  assert.equal(groups[0].drawings[0].shapes[0].text, '거실 2.4m');
  assert.deepEqual(groups[0].lines, [{ name: '다운라이트', qty: 3 }]);
  assert.equal((await anon('esign', 'drawings', 'no-such-token')).status, 404);
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { drawingsInContract: false } });
  try {
    assert.deepEqual(await anon.ok('esign', 'drawings', token), [], '기능 끄면 계약서에 도면 없음');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('도면 확정 (drawingConfirm): 확정 전엔 고객·계약서에 안 보임, 확정하면 보임, 내용을 고치면 확정이 풀림, 이름만 바꾸면 유지, 기능 끄면 모두 보임', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '확정고객', customerPhone: '010-6161-1111', lineItems: [{ name: '다운라이트', qty: 2, unitPrice: 20000 }] });
  const img = 'data:image/png;base64,' + Buffer.from('room').toString('base64');
  const d1 = (await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: img, icons: [{ id: 'a', type: 'downlight', x: 10, y: 10 }] })).drawing;
  await admin.ok('contracts', 'saveDrawing', c.id, { name: '안방', image: img, icons: [] });
  const { token } = await admin.ok('contracts', 'requestSign', c.id);
  const cust = client();
  await cust.ok('customerApp', 'login', 'thegood', '확정고객', '01061611111');
  const anon = client();
  const seen = async () => ({
    app: (await cust.ok('customerApp', 'drawings', c.id)).drawings.map((d) => d.name),
    count: (await cust.ok('customerApp', 'me')).contracts.find((x) => x.id === c.id).drawingCount,
    sign: (await anon.ok('esign', 'getByToken', token)).contract.drawings.map((d) => d.name),
    doc: (await anon.ok('esign', 'drawings', token)).flatMap((g) => g.drawings.map((d) => d.name)),
  });
  assert.deepEqual(await seen(), { app: [], count: 0, sign: [], doc: [] }, '확정 전엔 아무 데도 안 보임');
  assert.equal((await admin.ok('contracts', 'drawings', c.id)).length, 2, '사무실은 모두 보임');
  const r = await admin.ok('contracts', 'confirmDrawing', c.id, d1.id);
  assert.ok(r.drawing.confirmedAt);
  assert.deepEqual(await seen(), { app: ['거실'], count: 1, sign: ['거실'], doc: ['거실'] });
  // 이름만 바꾸면 확정 유지
  await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: d1.id, name: '거실(최종)', icons: [{ id: 'a', type: 'downlight', x: 10, y: 10 }] });
  assert.deepEqual((await seen()).app, ['거실(최종)']);
  // 아이콘을 옮기면 확정이 풀림
  await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: d1.id, icons: [{ id: 'a', type: 'downlight', x: 30, y: 10 }] });
  assert.deepEqual((await seen()).app, [], '고치면 다시 확정해야 보임');
  await admin.ok('contracts', 'confirmDrawing', c.id, d1.id);
  await admin.ok('contracts', 'confirmDrawing', c.id, d1.id, false);
  assert.deepEqual((await seen()).app, [], '확정 취소');
  assert.ok((await admin.ok('contracts', 'get', c.id)).history.some((h) => h.action === '도면 확정 (고객 공개)'));
  // 기능을 끄면 예전처럼 모두 보임
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { drawingConfirm: false } });
  try {
    assert.equal((await cust.ok('customerApp', 'drawings', c.id)).drawings.length, 2);
    assert.equal((await admin('contracts', 'confirmDrawing', c.id, d1.id)).status, 403);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('도면 모두 보이기 (drawingShowAll): 확정·기사 도면 기능 없이도 고객·기사에게 보임, 끄면 원래 스위치대로, 아르떼만 기본 켜짐', async () => {
  const { hasFeature, featureValue } = await import('../frontend/src/constants.js');
  assert.equal(hasFeature({ code: 'thegood' }, 'drawingShowAll'), false, '다른 업체는 꺼짐');
  const saved = { drawingConfirm: true, drawingEasy: false, customerDrawings: false }; // 예전에 저장된 스위치
  const arte = { code: 'arte', features: saved };
  assert.deepEqual(['drawingConfirm', 'drawingField', 'customerDrawings'].map((k) => hasFeature(arte, k)), [false, true, true]);
  assert.equal(featureValue(arte, 'drawingConfirm'), true, '스위치 화면은 저장된 값 그대로');
  assert.equal(hasFeature({ code: 'arte', features: { ...saved, drawingShowAll: false } }, 'drawingConfirm'), true, '끄면 원래대로');
  assert.equal(hasFeature({ code: 'arte', features: { drawings: false } }, 'drawingField'), false, '시공 도면을 끈 업체는 안 보임');

  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const eng = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong');
  const c = await admin.ok('contracts', 'create', {
    ...base, customerName: '모두고객', customerPhone: '010-6161-2222',
    schedules: [{ date: '2026-07-20', time: '10:00', ampm: '', assignType: 'engineer', engineerId: eng.id, teamId: null }],
  });
  const img = 'data:image/png;base64,' + Buffer.from('room').toString('base64');
  await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: img, icons: [{ id: 'a', type: 'downlight', x: 10, y: 10 }] });
  const cust = client();
  await cust.ok('customerApp', 'login', 'thegood', '모두고객', '01061612222');
  const gisa = client();
  await gisa.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  try {
    await sup.ok('companies', 'update', good.id, { features: saved });
    assert.equal((await gisa('engineerApp', 'drawings', c.id)).status, 403);
    assert.equal((await cust('customerApp', 'drawings', c.id)).status, 403);
    await sup.ok('companies', 'update', good.id, { features: { ...saved, drawingShowAll: true } });
    assert.equal((await gisa.ok('engineerApp', 'drawings', c.id)).length, 1);
    assert.equal((await cust.ok('customerApp', 'drawings', c.id)).drawings.length, 1);
    assert.equal((await cust.ok('customerApp', 'me')).contracts.find((x) => x.id === c.id).drawingCount, 1);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('도면 아이콘 그림 (drawingSymbols): 모든 업체 기본 꺼짐(아르떼도), 아이콘 종류마다 그림이 있음, 고객·서명 화면에 켜짐 여부를 알려 줌', async () => {
  const { hasFeature } = await import('../frontend/src/constants.js');
  const { SYMBOLS } = await import('../frontend/src/utils/drawingSymbols.js');
  const { ICON_TYPES } = await import('../frontend/src/api/drawings.js');
  assert.deepEqual(Object.keys(SYMBOLS).sort(), [...ICON_TYPES].sort());
  assert.deepEqual(['arte', 'thegood'].map((code) => hasFeature({ code }, 'drawingSymbols')), [false, false]);
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '그림고객', customerPhone: '010-6161-3333' });
  const { token } = await admin.ok('contracts', 'requestSign', c.id);
  const cust = client();
  await cust.ok('customerApp', 'login', 'thegood', '그림고객', '01061613333');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const seen = async () => [(await cust.ok('customerApp', 'me')).company.drawingSymbols, (await client().ok('esign', 'getByToken', token)).company.drawingSymbols];
  try {
    assert.deepEqual(await seen(), [false, false]);
    await sup.ok('companies', 'update', good.id, { features: { drawingSymbols: true } });
    assert.deepEqual(await seen(), [true, true]);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('도면 아이콘 이미지 바꾸기 (drawingIconImage): 설정에서 올림 → 직원·기사·고객·서명 화면, 고객은 도면에 있는 종류만, 권한·스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const png = (t) => 'data:image/png;base64,' + Buffer.from(t).toString('base64');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '이미지고객', customerPhone: '010-6161-5555' });
  const other = await admin.ok('contracts', 'create', { ...base, customerName: '이미지고객2', customerPhone: '010-6161-6666' });
  await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: png('room'), icons: [{ id: 'a', type: 'pendant', x: 10, y: 10 }] });
  const { token } = await admin.ok('contracts', 'requestSign', c.id);
  try {
    await sup.ok('companies', 'update', good.id, { features: { customerDrawings: true, drawingConfirm: false } });
    await admin.ok('drawingInfo', 'setPhoto', 'pendant', png('sample'));
    const m = await admin.ok('drawingInfo', 'setIcon', 'pendant', png('my-lamp'));
    assert.ok(m.pendant.icon && m.pendant.photo, '예시 사진은 그대로');
    await admin.ok('drawingInfo', 'setIcon', 'switch', png('my-switch'));
    assert.deepEqual(await eng.ok('drawingInfo', 'icons'), { pendant: png('my-lamp'), switch: png('my-switch') });
    assert.equal((await eng('drawingInfo', 'setIcon', 'pendant', png('x'))).status, 403, '기사는 못 바꿈');
    assert.equal((await admin('drawingInfo', 'setIcon', 'rocket', png('x'))).status, 400);
    assert.equal((await admin('drawingInfo', 'setIcon', 'pendant', 'data:image/svg+xml;base64,AAAA')).status, 400, '그림 파일만');
    assert.equal((await client()('drawingInfo', 'icons')).status, 401);
    const cust = client();
    await cust.ok('customerApp', 'login', 'thegood', '이미지고객', '01061615555');
    const seen = await cust.ok('customerApp', 'drawings', c.id);
    assert.deepEqual([seen.drawings.length, seen.iconImages], [1, { pendant: png('my-lamp') }], '도면에 있는 종류만');
    assert.equal((await cust('customerApp', 'drawings', other.id)).status, 404, '남의 계약');
    assert.deepEqual((await client().ok('esign', 'drawings', token)).map((g) => g.iconImages), [{ pendant: png('my-lamp') }]);
    await admin.ok('drawingInfo', 'setIcon', 'pendant', '');
    assert.deepEqual(await admin.ok('drawingInfo', 'icons'), { switch: png('my-switch') }, '기본으로 되돌림');
    assert.equal(await admin.ok('drawingInfo', 'photo', 'pendant'), png('sample'));
    await sup.ok('companies', 'update', good.id, { features: { drawingIconImage: false } });
    assert.equal((await admin('drawingInfo', 'setIcon', 'pendant', png('x'))).status, 403);
    assert.deepEqual(await admin.ok('drawingInfo', 'icons'), {}, '끄면 기본 아이콘');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
    await admin.ok('drawingInfo', 'setIcon', 'switch', '');
    await admin.ok('drawingInfo', 'setPhoto', 'pendant', '');
  }
});

test('상품 아이콘 한 번에 바꾸기 (productIconBulk) · 상품만의 아이콘 이미지 (productIconImage) → 기사·고객·서명·내려받기, 상품을 지우면 함께', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const png = (t) => 'data:image/png;base64,' + Buffer.from(t).toString('base64');
  const on = { drawings: true, drawingTools: true, customerDrawings: true, drawingConfirm: false, customerDocs: true, drawingField: true, drawingEasy: true, drawingShowAll: true };
  try {
    await sup.ok('companies', 'update', good.id, { features: on });
    const make = (name) => admin.ok('products', 'save', { name, kind: '추가시공품목', category: '기타', price: 1000 });
    const [a, b, other] = [await make('루이스폴센PH5'), await make('버블7등'), await make('안 바꿀 상품')];
    // 한 번에 바꾸기
    assert.deepEqual(await admin.ok('products', 'setIcons', [a.id, b.id], { icon: 'pendant', color: '#EF4444' }), { changed: 2 });
    let ps = await admin.ok('products', 'list');
    const get = (id) => ps.find((p) => p.id === id);
    assert.deepEqual([get(a.id), get(b.id), get(other.id)].map((p) => [p.drawingIcon, p.drawingColor]), [['pendant', '#ef4444'], ['pendant', '#ef4444'], ['', '']]);
    await admin.ok('products', 'setIcons', [b.id], { color: '' });
    ps = await admin.ok('products', 'list');
    assert.deepEqual([get(b.id).drawingIcon, get(b.id).drawingColor, get(b.id).price], ['pendant', '', 1000], '색만 바꾸면 아이콘은 그대로');
    assert.equal((await admin('products', 'setIcons', [a.id], { icon: 'rocket' })).status, 400);
    assert.equal((await admin('products', 'setIcons', [], { icon: 'etc' })).status, 400);
    assert.equal((await eng('products', 'setIcons', [a.id], { icon: 'etc' })).status, 403);
    // 상품만의 이미지
    await admin.ok('drawingInfo', 'setIcon', `p${a.id}`, png('ph5'));
    await admin.ok('drawingInfo', 'setIcon', `p${other.id}`, png('other'));
    assert.equal((await admin('drawingInfo', 'setIcon', 'p99999999', png('x'))).status, 404, '없는 상품');
    const gong = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong');
    const line = (p) => ({ productId: p.id, kind: p.kind, name: p.name, detail: '', qty: 1, unitPrice: 1000 });
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '상품그림', customerPhone: '010-6161-7777', lineItems: [line(a), line(b)], schedules: [{ date: '2027-03-02', time: '09:00', assignType: 'engineer', engineerId: gong.id }] });
    await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: png('room'), icons: [{ id: 'i1', type: 'pendant', x: 10, y: 10, line: 0 }, { id: 'i2', type: 'pendant', x: 30, y: 10, line: 1 }] });
    const own = { [`p${a.id}`]: png('ph5') };
    const field = (await eng.ok('engineerApp', 'drawings', c.id))[0].icons;
    assert.deepEqual(field.map((i) => [i.iconKey, i.color]), [[`p${a.id}`, '#ef4444'], [undefined, undefined]], '기사 도면에도 색·이미지');
    const { token } = await admin.ok('contracts', 'requestSign', c.id);
    const cust = client();
    await cust.ok('customerApp', 'login', 'thegood', '상품그림', '01061617777');
    const seen = await cust.ok('customerApp', 'drawings', c.id);
    assert.deepEqual([seen.iconImages, seen.lines.map((l) => l.iconKey)], [own, [`p${a.id}`, undefined]], '도면에 있는 상품 것만');
    await admin.ok('contracts', 'setCustomerDocs', c.id, { contract: false, drawings: true, statement: false, fileIds: [] });
    const docs = await cust.ok('customerApp', 'documents', c.id);
    assert.deepEqual([docs.iconImages, docs.lines[0].drawingColor, docs.lines[0].iconKey], [own, '#ef4444', `p${a.id}`], '내려받는 그림에도');
    assert.deepEqual((await client().ok('esign', 'drawings', token))[0].iconImages, own);
    // 스위치를 끄면 원래 아이콘
    await sup.ok('companies', 'update', good.id, { features: { ...on, productIconImage: false, productIconBulk: false } });
    assert.deepEqual((await cust.ok('customerApp', 'drawings', c.id)).iconImages, {});
    assert.equal((await admin('products', 'setIcons', [a.id], { icon: 'etc' })).status, 403);
    assert.equal((await admin('drawingInfo', 'setIcon', `p${a.id}`, png('x'))).status, 403);
    await sup.ok('companies', 'update', good.id, { features: on });
    // 상품을 지우면 이미지도
    await admin.ok('products', 'remove', other.id);
    assert.deepEqual([await admin.ok('drawingInfo', 'icons'), Object.keys(await admin.ok('drawingInfo', 'list')).filter((k) => /^p\d/.test(k))], [own, [`p${a.id}`]]);
    await admin.ok('drawingInfo', 'setIcon', `p${a.id}`, '');
    assert.deepEqual(await admin.ok('drawingInfo', 'icons'), {});
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('상품 분류로 도면 아이콘 고르기 (drawingIconSmart): 이름에 종류가 없어도 분류로, 끄면 예전처럼 이름만, 새 아이콘 직부등·엣지등 저장', async () => {
  const { guessIcon } = await import('../frontend/src/utils/drawingGuess.js');
  const { hasFeature } = await import('../frontend/src/constants.js');
  assert.equal(hasFeature({ code: 'arte' }, 'drawingIconSmart'), true, '기본 켜짐');
  const d = (g) => `${g} · 100,000원 · V22-1`;
  for (const [name, detail, want] of [
    ['루씨에어+보강+설치+매입등 3" 12EA', d('실링팬 / 실링팬_루씨에어'), 'ceilingfan'],
    ['한변 4M이상인경우 추가', d('실링팬 / 도배확장형'), 'etc'],
    ['루이스폴센PH5', d('등기구단품 / 식탁등_설치포함'), 'pendant'],
    ['거실등 설치(상)', d('등기구단품 / 식탁등_고객제품설치'), 'ceiling'],
    ['6구 텀블러', d('유선스위치 / 텀블러단독'), 'switch'],
    ['640*640 5700K', d('엣지 / 대형'), 'panel'],
    ['A130 1등', d('간접조명단품 / 현관상부등'), 'ceiling'],
    ['거실 우물천정(실크)', d('도배 / 구역도배_일반화이트실크'), 'etc'],
    ['거실 우물천장 T5 한줄 추가', d('우물천정 / 조명추가'), 'indirect'],
    ['A세트[매입등(아트월3)]', d('옵션상품 / 조명실링팬옵션'), 'recessed'],
    ['팬던트 2등', '', 'pendant'],
    ['다운라이트 3인치', '거실 / 주방 사용', 'downlight'],
  ]) assert.equal(guessIcon(name, detail, true), want, name);
  assert.deepEqual([guessIcon('루이스폴센PH5', d('등기구단품 / 식탁등_설치포함'), false), guessIcon('실링팬', '', false)], ['etc', 'ceilingfan'], '끄면 이름만');

  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '직부고객', customerPhone: '010-6161-4444' });
  await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: 'data:image/png;base64,' + Buffer.from('room').toString('base64'), icons: [{ id: 'a', type: 'ceiling', x: 10, y: 10 }, { id: 'b', type: 'panel', x: 20, y: 10 }] });
  assert.deepEqual((await admin.ok('contracts', 'drawings', c.id))[0].icons.map((i) => i.type), ['ceiling', 'panel']);
});

test('아르떼 예전 기능 한 번 켜기 (featureOnce): 꺼짐으로 저장된 것도 켬, 뺀 기능·다른 업체는 그대로, 두 번째부터는 운영자가 끈 것 유지', async () => {
  const { turnOnOnce, ONCE_FEATURES, ONCE_KEY } = await import('../server/featureOnce.js');
  const { hasFeature, FEATURES } = await import('../frontend/src/constants.js');
  for (const k of ONCE_FEATURES) assert.ok(FEATURES.some((f) => f.key === k), `${k}: 있는 기능`);
  for (const k of ['easyLogin', 'customerLinkExpiry', 'customerLinkOnly', 'photoDriveClean']) assert.ok(!ONCE_FEATURES.includes(k), `${k}: 뺌`);
  const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
  const read = async (code) => (await db.query(`SELECT data FROM companies WHERE data->>'code' = $1`, [code])).rows[0].data;
  const id = 990001;
  const rename = (from, to) => db.query(`UPDATE companies SET data = jsonb_set(data, '{code}', to_jsonb($2::text)) WHERE data->>'code' = $1`, [from, to]);
  await rename('arte', 'arte-hold'); // 앞 시험이 만든 아르떼는 잠시 비켜 둠
  try {
    assert.equal(await turnOnOnce(db), false, '아르떼가 없으면 아무것도 안 함');
    const goodBefore = await read('thegood');
    const saved = { engineerSettle: false, settleInContract: false, easyLogin: false, customerLinkExpiry: false, estimate: false };
    await db.query('INSERT INTO companies (id, company_id, data) VALUES ($1, NULL, $2)', [id, JSON.stringify({ id, code: 'arte', name: '시험아르떼', brands: ['가'], features: saved })]);
    assert.equal(await turnOnOnce(db), true);
    const co = await read('arte');
    assert.equal(co.name, '시험아르떼');
    for (const k of ONCE_FEATURES) assert.equal(hasFeature(co, k), true, `${k}: 켜짐`);
    assert.deepEqual(['easyLogin', 'customerLinkExpiry', 'estimate'].map((k) => co.features[k]), [false, false, false], '나머지는 그대로');
    assert.deepEqual(await read('thegood'), goodBefore, '다른 업체는 그대로');
    assert.deepEqual((await db.query('SELECT value FROM meta WHERE key = $1', [ONCE_KEY])).rows[0].value.before, saved, '바꾸기 전 값 보관');
    // 운영자가 다시 끈 뒤에는 켜지 않음
    await db.query(`UPDATE companies SET data = jsonb_set(data, '{features,engineerSettle}', 'false') WHERE id = $1`, [id]);
    assert.equal(await turnOnOnce(db), false);
    assert.equal((await read('arte')).features.engineerSettle, false);
  } finally {
    await db.query('DELETE FROM companies WHERE id = $1', [id]);
    await db.query('DELETE FROM meta WHERE key = $1', [ONCE_KEY]);
    await rename('arte-hold', 'arte');
    await db.end();
  }
});

test('고객 문서 내려받기 (customerDocs): 사무실이 고른 문서만 고객에게, 파일 올리기·지우기, 거래명세서 자료, 다른 고객 불가, 기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '문서고객', customerPhone: '010-6262-1111', lineItems: [{ name: '펜던트', qty: 1, unitPrice: 150000 }] });
  const img = 'data:image/png;base64,' + Buffer.from('room').toString('base64');
  const d = (await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: img, icons: [] })).drawing;
  // 파일 올리기 (시험은 가짜 저장소)
  const up = await admin.ok('contracts', 'addFile', c.id, { name: '견적서.pdf', size: 1234, type: 'application/pdf' });
  assert.ok(up.uploadUrl.startsWith('fake://upload/cfiles/'));
  await admin.ok('contracts', 'confirmFile', c.id, up.fileId);
  const up2 = await admin.ok('contracts', 'addFile', c.id, { name: '내부메모.xlsx', size: 10, type: '' });
  await admin.ok('contracts', 'confirmFile', c.id, up2.fileId);
  assert.equal((await admin('contracts', 'addFile', c.id, { name: 'big.pdf', size: 60 * 1024 * 1024 })).status, 400, '50MB 까지');
  let docs = await admin.ok('contracts', 'customerDocs', c.id);
  assert.deepEqual(docs.files.map((f) => f.name), ['견적서.pdf', '내부메모.xlsx']);
  assert.deepEqual(docs.docs, { contract: false, drawings: false, statement: false, fileIds: [] }, '처음엔 아무것도 공개 안 함');
  const cust = client();
  await cust.ok('customerApp', 'login', 'thegood', '문서고객', '01062621111');
  assert.equal((await cust.ok('customerApp', 'me')).contracts.find((x) => x.id === c.id).docCount, 0);
  // 공개할 문서 고르기: 계약서·도면·거래명세서·견적서만 (없는 파일 번호는 빠짐)
  await admin.ok('contracts', 'requestSign', c.id);
  await admin.ok('contracts', 'confirmDrawing', c.id, d.id);
  docs = await admin.ok('contracts', 'setCustomerDocs', c.id, { contract: true, drawings: true, statement: true, fileIds: [up.fileId, 999] });
  assert.deepEqual(docs.docs.fileIds, [up.fileId]);
  let r = await cust.ok('customerApp', 'documents', c.id);
  assert.ok(r.contract.token, '계약서 링크');
  assert.deepEqual(r.drawings.map((x) => x.name), ['거실']);
  assert.equal(r.drawings[0].image, img, '도면 그림까지 (그림 파일로 내려받기)');
  assert.equal(r.statement, null, '거래명세서 기능이 꺼진 업체는 없음');
  assert.deepEqual(r.files.map((f) => f.name), ['견적서.pdf'], '고른 파일만');
  assert.ok(r.files[0].url.startsWith('fake://download/'));
  // 거래명세서 기능을 켜면 인쇄용 자료
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { statement: true } });
  try {
    r = await cust.ok('customerApp', 'documents', c.id);
    assert.equal(r.statement.contract.lineItems[0].unitPrice, 150000);
    assert.equal(r.statement.contract.customerName, '문서고객');
    assert.equal(r.statement.contract.memo, undefined, '내부 메모는 안 감');
    assert.equal((await cust.ok('customerApp', 'me')).contracts.find((x) => x.id === c.id).docCount, 4);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
  // 파일을 지우면 공개 목록에서도 빠짐
  await admin.ok('contracts', 'removeFile', c.id, up.fileId);
  assert.deepEqual((await cust.ok('customerApp', 'documents', c.id)).files, []);
  // 계약 목록에는 파일 목록을 싣지 않음
  assert.equal((await admin.ok('contracts', 'list', {})).find((x) => x.id === c.id).contractFiles, undefined);
  // 다른 고객의 계약은 불가, 기사는 파일 못 올림
  const other = await admin.ok('contracts', 'create', { ...base, customerName: '남의문서고객', customerPhone: '010-6262-2222' });
  assert.equal((await cust('customerApp', 'documents', other.id)).status, 404);
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  assert.notEqual((await eng('contracts', 'addFile', c.id, { name: 'a.pdf', size: 1 })).status, 200);
  // 기능 끄기
  await sup.ok('companies', 'update', good.id, { features: { customerDocs: false } });
  try {
    assert.equal((await cust('customerApp', 'documents', c.id)).status, 403);
    assert.equal((await admin('contracts', 'customerDocs', c.id)).status, 403);
    assert.equal((await cust.ok('customerApp', 'me')).contracts.find((x) => x.id === c.id).docCount, 0);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('최근 1년만 받기 (recentList): 1년 지난 끝난 계약은 목록에서 숨김(번호는 그대로), 진행 중·검색·기간·전체 보기는 보임, 기능 끄면 전체', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const mk = (name, extra) => admin.ok('contracts', 'create', { ...base, customerName: name, customerPhone: '010-7070-' + String(Math.floor(Math.random() * 9000) + 1000), contractDate: '2023-03-01', ...extra });
  const oldDone = await mk('옛완료고객', { status: '시공완료', completedDate: '2023-03-10' });
  const oldOpen = await mk('옛진행고객', {});
  const fresh = await mk('새고객', { contractDate: new Date().toISOString().slice(0, 10) });
  // 마지막 수정일을 2년 전으로 (실제로 오래된 계약처럼)
  const pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  try {
    await pgc.query(`UPDATE contracts SET data = data || '{"updatedAt":"2023-03-10T00:00:00.000Z","createdAt":"2023-03-01T00:00:00.000Z"}'::jsonb WHERE id = ANY($1)`, [[oldDone.id, oldOpen.id]]);
  } finally {
    await pgc.end();
  }
  const ids = (rows) => rows.map((x) => x.id);
  const r = await admin.ok('contracts', 'listCached', {}, '');
  assert.ok(!ids(r.rows).includes(oldDone.id), '1년 지난 끝난 계약은 숨김');
  assert.ok(ids(r.rows).includes(oldOpen.id), '진행 중인 계약은 오래돼도 보임');
  assert.ok(ids(r.rows).includes(fresh.id));
  assert.ok(r.hiddenOld >= 1);
  assert.equal(r.recentOnly, true);
  // 이름 검색 · 기간 · 전체 보기는 전체에서
  assert.ok(ids((await admin.ok('contracts', 'listCached', { customerName: '옛완료' }, '')).rows).includes(oldDone.id), '이름 검색은 전체');
  assert.ok(ids((await admin.ok('contracts', 'listCached', { startDate: '2023-01-01', endDate: '2023-12-31' }, '')).rows).includes(oldDone.id), '기간 지정은 전체');
  const all = await admin.ok('contracts', 'listCached', { allYears: true }, '');
  assert.ok(ids(all.rows).includes(oldDone.id));
  assert.equal(all.hiddenOld, 0);
  // 번호는 전체 기준 그대로
  const noAll = all.rows.find((x) => x.id === fresh.id).no;
  assert.equal(r.rows.find((x) => x.id === fresh.id).no, noAll, '숨겨도 번호는 그대로');
  // 기능을 끄면 전체
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await sup.ok('companies', 'update', good.id, { features: { recentList: false } });
  try {
    const off = await admin.ok('contracts', 'listCached', {}, '');
    assert.ok(ids(off.rows).includes(oldDone.id));
    assert.equal(off.hiddenOld, 0);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('전체 자료 내려받기 (dataExport): 관리자만, 표마다 나눠 받기, 비밀번호·서명·링크 값은 빠짐, 다른 업체 자료 없음, 기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '백업고객', customerPhone: '010-8080-1111' });
  await admin.ok('contracts', 'requestSign', c.id);
  const info = await admin.ok('backup', 'info');
  const ct = info.tables.find((t) => t.table === 'contracts');
  assert.ok(ct.count >= 1);
  assert.equal(ct.partSize, 200);
  // 계약을 나눠서 모두 받기
  let rows = [];
  for (let off = 0; off < ct.count; off += ct.partSize) rows = rows.concat((await admin.ok('backup', 'part', 'contracts', off)).rows);
  assert.equal(rows.length, ct.count);
  const mine = rows.find((r) => r.id === c.id);
  assert.ok(mine.no, '계약 번호 포함');
  assert.equal(mine.customerName, '백업고객');
  assert.equal(mine.esign.token, undefined, '서명 링크 값 빠짐');
  assert.equal(mine.customerToken, undefined);
  const users = (await admin.ok('backup', 'part', 'users', 0)).rows;
  assert.ok(users.length >= 1);
  assert.ok(users.every((u) => u.passwordHash === undefined), '비밀번호 빠짐');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const companies = await sup.ok('companies', 'list');
  const good = companies.find((x) => x.code === 'thegood');
  assert.ok(users.every((u) => u.companyId === good.id), '우리 업체 직원만');
  assert.equal((await admin.ok('backup', 'part', 'company', 0)).rows[0].id, good.id);
  assert.equal((await admin('backup', 'part', 'paymentReceipts', 0)).status, 400, '사진 표는 없음');
  // 실장·기사는 불가
  const mgr = client();
  await mgr.ok('auth', 'login', 'manager', 'manager1234');
  assert.equal((await mgr('backup', 'info')).status, 403);
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  assert.notEqual((await eng('backup', 'info')).status, 200);
  // 운영자가 기능을 끄면 막힘
  await sup.ok('companies', 'update', good.id, { features: { dataExport: false } });
  try {
    assert.equal((await admin('backup', 'info')).status, 403);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('고객 링크 한 달 (customerLinkExpiry) · 링크로만 (customerLinkOnly) · 조명 시공일만 (customerScheduleText): 30일 지나면 안 열림, 다시 보낼 때 새 링크, 이름·전화 로그인 막힘', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '링크고객', customerPhone: '010-8181-1111', category: '줄눈' });
  try {
    // 기능 끔: 기간 없음 · 이름 로그인 됨
    let link = await admin.ok('contracts', 'customerLink', c.id);
    assert.equal(link.expiresAt, '');
    assert.equal((await client().ok('companies', 'publicInfo', 'thegood')).linkOnly, false);
    await client().ok('customerApp', 'login', 'thegood', '링크고객', '01081811111');

    await sup.ok('companies', 'update', good.id, { features: { customerLinkExpiry: true, customerLinkOnly: true, customerScheduleText: true } });
    assert.equal((await client().ok('companies', 'publicInfo', 'thegood')).linkOnly, true);
    const blocked = await client()('customerApp', 'login', 'thegood', '링크고객', '01081811111');
    assert.equal(blocked.status, 400);
    assert.equal(blocked.error.code, 'LINK_ONLY');
    link = await admin.ok('contracts', 'customerLink', c.id);
    assert.ok(link.expiresAt, '만료일 표시');
    assert.equal(link.days, 30);
    const me = await client().ok('customerApp', 'linkLogin', link.token);
    const mine = me.contracts.find((x) => x.id === c.id);
    assert.equal(me.company.scheduleText, true);
    assert.equal(mine.scheduleHidden, true, '조명이 아닌 시공은 날짜 대신 안내');
    assert.deepEqual(mine.schedules, []);

    // 31일 전에 만든 링크 → 안 열림, /e 로도 안 열림
    const pgc = new pg.Client({ connectionString: url });
    await pgc.connect();
    try {
      const old = new Date(Date.now() - 31 * 86400000).toISOString();
      await pgc.query(`UPDATE contracts SET data = data || jsonb_build_object('customerTokenAt', $2::text) WHERE id = $1`, [c.id, old]);
    } finally {
      await pgc.end();
    }
    const expired = await client()('customerApp', 'linkLogin', link.token);
    assert.equal(expired.error.code, 'LINK_EXPIRED');
    assert.match(expired.error.message, /30일/);
    assert.equal((await client()('esign', 'getByToken', link.token)).error.code, 'LINK_EXPIRED');
    // 다시 보내기(링크 요청) → 새 링크, 예전 링크는 계속 안 열림
    const again = await admin.ok('contracts', 'customerLink', c.id);
    assert.notEqual(again.token, link.token);
    await client().ok('customerApp', 'linkLogin', again.token);
    assert.notEqual((await client()('customerApp', 'linkLogin', link.token)).status, 200);
    // [새 링크 만들기]: 지금 링크도 끊김
    const renewed = await admin.ok('contracts', 'customerLink', c.id, { renew: true });
    assert.notEqual(renewed.token, again.token);
    assert.notEqual((await client()('customerApp', 'linkLogin', again.token)).status, 200);
    await client().ok('customerApp', 'linkLogin', renewed.token);

    // 조명 계약: 시공일만 글자로 (기사 이름 없음)
    const l = await admin.ok('contracts', 'create', { ...base, customerName: '조명고객', customerPhone: '010-8181-2222', schedules: [{ date: '2026-12-01', ampm: '오전' }] });
    const pg2 = new pg.Client({ connectionString: url });
    await pg2.connect();
    try {
      await pg2.query(`UPDATE contracts SET data = data || '{"category":"조명"}'::jsonb WHERE id = $1`, [l.id]); // 시험 업체 구분에는 조명이 없어서 직접
    } finally {
      await pg2.end();
    }
    const lt = (await admin.ok('contracts', 'customerLink', l.id)).token;
    const lm = (await client().ok('customerApp', 'linkLogin', lt)).contracts.find((x) => x.id === l.id);
    assert.equal(lm.scheduleHidden, false);
    assert.equal(lm.scheduleText, true);
    assert.ok(lm.schedules.every((s) => s.assigneeName === '' && s.date), '날짜 있는 회차만, 기사 이름 없음');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('고객 현금영수증·세금계산서 요청 (taxRequest): 고객 요청 → 계약 칸 발행요청 · 목록 표시 → 사업자등록증 사진 → 발급 완료 → 고객 화면, 다른 고객 불가, 기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '영수증고객', customerPhone: '010-9292-1111', totalAmount: 500000 });
  const other = await admin.ok('contracts', 'create', { ...base, customerName: '남의고객', customerPhone: '010-9292-2222' });
  const cust = client();
  await cust.ok('customerApp', 'login', 'thegood', '영수증고객', '01092921111');
  try {
    assert.equal((await cust.ok('customerApp', 'me')).contracts[0].tax, null, '기능 꺼지면 없음');
    assert.equal((await cust('customerApp', 'requestTax', c.id, { kind: '현금영수증', number: '01092921111' })).status, 403);
    await sup.ok('companies', 'update', good.id, { features: { taxRequest: true } });
    // 잘못된 입력
    assert.equal((await cust('customerApp', 'requestTax', c.id, { kind: '현금영수증', number: '123' })).status, 400);
    assert.equal((await cust('customerApp', 'requestTax', c.id, { kind: '세금계산서', number: '1234567890', name: '상호', email: 'a@b.co' })).status, 400, '세금계산서는 사업자등록증 사진 필요');
    assert.equal((await cust('customerApp', 'requestTax', other.id, { kind: '현금영수증', number: '01092921111' })).status, 404, '남의 계약 불가');
    // 현금영수증 요청 → 세금계산서로 바꿈 (사진 포함)
    let v = await cust.ok('customerApp', 'requestTax', c.id, { kind: '현금영수증', number: '010-9292-1111' });
    assert.equal(v.tax.request.state, '요청');
    assert.equal((await admin.ok('contracts', 'get', c.id)).cashReceipt, '발행요청');
    const photo = 'data:image/png;base64,' + Buffer.from('bizcert').toString('base64');
    v = await cust.ok('customerApp', 'requestTax', c.id, { kind: '세금계산서', number: '123-45-67890', name: '(주)고객상사', email: 'tax@example.com', memo: '월말 발행', photo });
    assert.equal(v.tax.request.kind, '세금계산서');
    let full = await admin.ok('contracts', 'get', c.id);
    assert.equal(full.taxInvoice, '발행요청');
    assert.equal(full.cashReceipt, '', '바꾼 종류의 예전 요청은 비움');
    // 사무실: 목록 표시 · 요청 목록 · 사진
    const row = (await admin.ok('contracts', 'list', {})).find((x) => x.id === c.id);
    assert.equal(row.taxReq, '세금계산서 요청');
    let reqs = await admin.ok('contracts', 'taxRequests', { state: '요청' });
    const r = reqs.find((x) => x.contractId === c.id);
    assert.equal(r.number, '1234567890');
    assert.equal(r.name, '(주)고객상사');
    assert.equal(r.amount, 500000);
    assert.deepEqual((await admin.ok('contracts', 'taxPhoto', c.id)).map((x) => x.image), [photo]);
    // 발급 완료 → 고객 화면 · 더는 못 고침
    await admin.ok('contracts', 'setTaxDone', c.id, true);
    full = await admin.ok('contracts', 'get', c.id);
    assert.equal(full.taxInvoice, '발행완료');
    assert.ok(full.history.some((h) => h.action === '세금계산서 발급 완료'));
    assert.ok(full.history.some((h) => h.action === '고객 세금계산서 요청'));
    assert.equal((await cust.ok('customerApp', 'me')).contracts.find((x) => x.id === c.id).tax.request.state, '완료');
    assert.equal((await cust('customerApp', 'requestTax', c.id, { kind: '현금영수증', number: '01092921111' })).status, 400);
    reqs = await admin.ok('contracts', 'taxRequests', { state: '요청' });
    assert.ok(!reqs.some((x) => x.contractId === c.id));
    assert.ok((await admin.ok('contracts', 'taxRequests', { state: '완료' })).some((x) => x.contractId === c.id));
    // 기사·고객은 사무실 목록 불가
    assert.notEqual((await cust('contracts', 'taxRequests', {})).status, 200);
    await sup.ok('companies', 'update', good.id, { features: { taxRequest: false } });
    assert.equal((await admin('contracts', 'taxRequests', {})).status, 403);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('일정 달력 개선 (scheduleBoard): 팀 색 저장, 일정 메모 저장·달력에 보임·변경이력, 권한·기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '메모고객', customerPhone: '010-5353-1111', schedules: [{ date: '2026-11-05', ampm: '오전' }] });
  try {
    assert.equal((await admin('contracts', 'setScheduleMemo', c.id, '거실 미시공')).status, 403, '기능 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { scheduleBoard: true, scheduleMemoNote: false } }); // 메모 따로 (연동은 아래 시험)
    // 팀 색: 올바른 색만 저장
    const t = await admin.ok('teams', 'save', { name: '색팀', kind: '시공팀', color: '#FF0000' });
    assert.equal(t.color, '#ff0000');
    assert.equal((await admin.ok('teams', 'save', { id: t.id, name: '색팀', kind: '시공팀', color: 'red' })).color, '', '잘못된 값은 자동 색');
    // 일정 메모
    await admin.ok('contracts', 'setScheduleMemo', c.id, '  거실 미시공 — 다음 방문 때 처리  ');
    const row = (await admin.ok('schedules', 'list', { from: '2026-11-01', to: '2026-11-30' })).find((x) => x.contract.id === c.id);
    assert.equal(row.contract.scheduleMemo, '거실 미시공 — 다음 방문 때 처리');
    const full = await admin.ok('contracts', 'get', c.id);
    assert.ok(full.history.some((h) => h.action === '일정 메모'));
    const eng = client();
    await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
    assert.notEqual((await eng('contracts', 'setScheduleMemo', c.id, 'x')).status, 200, '기사는 못 고침');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('자재 요청 (materialRequest): 기사 요청 → 자재 담당(권한)이 상태·답글 → 기사 화면 새 답글, 사무실 요청, 배정 안 된 기사 불가, 기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const gongId = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong').id;
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '자재고객', customerPhone: '010-6464-1111', schedules: [{ date: '2026-12-20', time: '09:00', assignType: 'engineer', engineerId: gongId }] });
  const other = await admin.ok('contracts', 'create', { ...base, customerName: '남의현장', customerPhone: '010-6464-2222' });
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  await admin.ok('users', 'create', { loginId: 'matstaff', password: 'mat12345', name: '자재담당', permissions: ['material.manage'] });
  const staff = client();
  await staff.ok('auth', 'login', 'matstaff', 'mat12345');
  try {
    assert.equal((await eng('engineerApp', 'requestMaterial', c.id, { items: '실링팬' })).status, 403, '기능 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { materialRequest: true } });
    assert.equal((await eng('engineerApp', 'requestMaterial', c.id, { items: '' })).status, 400, '자재 내용 필요');
    assert.equal((await eng('engineerApp', 'requestMaterial', other.id, { items: '실링팬' })).status, 403, '내 현장만');
    const r = await eng.ok('engineerApp', 'requestMaterial', c.id, { items: '실링팬 코타 화이트 1개', needDate: '2026-12-19', note: '고객 지정 색' });
    assert.equal(r.status, '요청');
    assert.equal(r.workDate, '2026-12-20');
    // 자재 담당: 목록·숫자 → 준비 중 + 답글
    assert.ok((await staff.ok('materials', 'count')).count >= 1);
    const open = await staff.ok('materials', 'list', { state: 'open' });
    assert.ok(open.some((x) => x.contractId === c.id && x.items.startsWith('실링팬')));
    const up = await staff.ok('materials', 'update', c.id, r.id, { status: '준비 중', reply: '19일 오전 발송' });
    assert.equal(up.status, '준비 중');
    assert.equal(up.engNew, true);
    // 계약 조회만 있는 실장은 답글만, 상태는 못 바꿈
    await admin.ok('users', 'create', { loginId: 'matview', password: 'mat12345', name: '보기실장', permissions: ['contract.view'] });
    const viewer = client();
    await viewer.ok('auth', 'login', 'matview', 'mat12345');
    assert.equal((await viewer('materials', 'update', c.id, r.id, { status: '발송 완료' })).status, 403);
    await viewer.ok('materials', 'update', c.id, r.id, { reply: '확인 부탁' });
    // 기사: 새 답글 보임 → 답글 달면 사무실 쪽 새 표시
    let mine = await eng.ok('engineerApp', 'materialRequests', {});
    const m = mine.find((x) => x.contractId === c.id);
    assert.equal(m.engNew, true);
    assert.deepEqual(m.replies.filter((x) => !x.system).map((x) => x.text), ['19일 오전 발송', '확인 부탁']);
    const seen = await eng.ok('engineerApp', 'replyMaterial', c.id, r.id, '감사합니다');
    assert.equal(seen.engNew, false);
    assert.equal(seen.officeNew, true);
    await staff.ok('materials', 'update', c.id, r.id, { status: '발송 완료' });
    assert.ok(!(await staff.ok('materials', 'list', { state: 'open' })).some((x) => x.contractId === c.id));
    assert.ok((await staff.ok('materials', 'list', { state: 'done' })).some((x) => x.contractId === c.id));
    // 사무실이 남긴 요청도 기사 화면에
    await admin.ok('materials', 'create', c.id, { items: '식탁등 2개' });
    mine = await eng.ok('engineerApp', 'materialRequests', { contractId: c.id });
    assert.equal(mine.length, 2);
    assert.equal((await eng('materials', 'list', {})).status, 403, '기사는 사무실 목록 불가');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('기사 정산 (engineerSettle): 도급가 × 수량, 품목 완료 사진 → 정산 대기 → 사무실 정산 완료(추가·차감)·취소, 사진 지우기 제한, 권한·기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const gongId = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong').id;
  const p1 = await admin.ok('products', 'save', { name: '다운라이트', category: '줄눈', price: 30000, contractPrice: 8000 });
  const p2 = await admin.ok('products', 'save', { name: '실링팬', category: '줄눈', price: 300000, contractPrice: 50000 });
  assert.equal(p1.contractPrice, 8000, '상품에 도급가 저장');
  const c = await admin.ok('contracts', 'create', {
    ...base,
    customerName: '정산고객',
    customerPhone: '010-7272-1111',
    lineItems: [
      { productId: p1.id, name: '다운라이트', qty: 10, unitPrice: 30000 },
      { productId: p2.id, name: '실링팬', qty: 1, unitPrice: 300000 },
      { name: '직접입력 품목', qty: 1, unitPrice: 10000 },
    ],
    schedules: [{ date: '2026-12-01', time: '09:00', assignType: 'engineer', engineerId: gongId }],
  });
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  const img = (ch) => `data:image/png;base64,${ch.repeat(400)}`;
  try {
    assert.equal((await eng('engineerApp', 'lineWork', c.id)).status, 403, '기능 꺼지면 막힘');
    assert.equal((await admin('settlements', 'list', {})).status, 403, '기능 꺼지면 막힘 (사무실)');
    await sup.ok('companies', 'update', good.id, { features: { engineerSettle: true } });
    let lw = await eng.ok('engineerApp', 'lineWork', c.id);
    assert.deepEqual(lw.lines.map((l) => [l.key, l.done, l.amount]), [['다운라이트#1', false, 80000], ['실링팬#1', false, 50000], ['직접입력 품목#1', false, 0]]);
    // 사진 2줄 → 진행 중
    await eng.ok('engineerApp', 'addLinePhotos', c.id, '다운라이트#1', [img('A'), img('B')]);
    lw = await eng.ok('engineerApp', 'addLinePhotos', c.id, '실링팬#1', [img('C')]);
    assert.deepEqual(lw.lines.map((l) => [l.done, l.mine, l.count]), [[true, true, 2], [true, true, 1], [false, false, 0]]);
    assert.equal((await eng('engineerApp', 'addLinePhotos', c.id, '없는품목#1', [img('D')])).status, 404);
    let mine = await eng.ok('engineerApp', 'mySettlements', {});
    assert.equal(mine.length, 1);
    assert.equal(mine[0].state, '진행 중');
    assert.deepEqual(mine[0].missingNames, ['직접입력 품목']);
    assert.equal((await admin('settlements', 'confirm', c.id, gongId, {})).status, 400, '진행 중은 정산 완료 불가');
    // 마지막 줄 → 정산 대기 (합계 80,000 + 50,000 + 0)
    await eng.ok('engineerApp', 'addLinePhotos', c.id, '직접입력 품목#1', [img('E')]);
    const day = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    let rows = await admin.ok('settlements', 'list', { from: day, to: day });
    let r = rows.find((x) => x.contractId === c.id);
    assert.equal(r.state, '정산 대기');
    assert.equal(r.amount, 130000);
    assert.equal(r.noPrice, 1, '도급가 없는 줄 표시');
    assert.equal(r.finishedDate, day);
    assert.equal((await admin.ok('settlements', 'list', { from: '2020-01-01', to: '2020-01-15' })).some((x) => x.contractId === c.id), false, '다른 보름에는 안 보임');
    assert.equal((await admin.ok('settlements', 'photos', c.id, gongId)).length, 4);
    // 권한 없는 실장 불가, 기사는 사무실 목록 불가
    await admin.ok('users', 'create', { loginId: 'settleview', password: 'set12345', name: '보기실장', permissions: ['contract.view'] });
    const viewer = client();
    await viewer.ok('auth', 'login', 'settleview', 'set12345');
    assert.equal((await viewer('settlements', 'list', {})).status, 403);
    assert.equal((await eng('settlements', 'list', {})).status, 403);
    // 정산 완료 (추가 +20,000) → 금액 고정, 그 뒤 도급가를 바꿔도 그대로
    r = await admin.ok('settlements', 'confirm', c.id, gongId, { adjust: 20000, memo: '추가 타공' });
    assert.equal(r.state, '정산 완료');
    assert.equal(r.amount, 150000);
    await admin.ok('products', 'save', { ...p1, contractPrice: 9000 });
    rows = await admin.ok('settlements', 'list', { from: day, to: day, state: '정산 완료' });
    assert.equal(rows.find((x) => x.contractId === c.id).amount, 150000, '정산 완료 금액은 고정');
    mine = await eng.ok('engineerApp', 'mySettlements', { from: day, to: day });
    assert.equal(mine[0].state, '정산 완료');
    assert.equal(mine[0].amount, 150000);
    // 정산 끝난 품목 사진은 못 지움 / 새로 못 올림
    const photos = await eng.ok('engineerApp', 'linePhotos', c.id, '다운라이트#1');
    assert.equal(photos.length, 2);
    assert.equal((await eng('engineerApp', 'removeLinePhoto', c.id, photos[0].id)).status, 400);
    assert.equal((await eng('engineerApp', 'addLinePhotos', c.id, '다운라이트#1', [img('F')])).status, 400);
    // 정산 취소 → 정산 대기 (새 도급가로 다시 계산), 사진 다 지우면 그 줄은 다시 사진 없음 → 진행 중
    await admin.ok('settlements', 'cancel', c.id, gongId);
    rows = await admin.ok('settlements', 'list', { from: day, to: day });
    assert.equal(rows.find((x) => x.contractId === c.id).amount, 140000);
    const sp = await eng.ok('engineerApp', 'linePhotos', c.id, '실링팬#1');
    lw = await eng.ok('engineerApp', 'removeLinePhoto', c.id, sp[0].id);
    assert.equal(lw.lines[1].done, false);
    mine = await eng.ok('engineerApp', 'mySettlements', {});
    assert.equal(mine.find((x) => x.contractId === c.id).state, '진행 중');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('도면 도우미 (drawingTools): 상품 아이콘·색 → 고객 도면 줄, ★스펙 도면, 같은 아파트 도면 목록·불러오기(아이콘 제품 연결 이름으로 이어짐), 기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const fan = await admin.ok('products', 'save', { name: '도우미 실링팬', category: '줄눈', price: 250000, drawingIcon: 'ceilingfan', drawingColor: '#EF4444' });
  assert.equal(fan.drawingColor, '#ef4444');
  assert.equal((await admin.ok('products', 'save', { name: '이상한값', category: '줄눈', drawingIcon: 'rocket', drawingColor: 'red' })).drawingIcon, '');
  const apt = { ...base, aptName: '도우미 아파트', aptType: '84A' };
  const a = await admin.ok('contracts', 'create', {
    ...apt,
    customerName: '스펙고객',
    customerPhone: '010-8181-1111',
    contractDate: '2026-10-01',
    lineItems: [
      { name: '다운라이트', qty: 4, unitPrice: 30000 },
      { productId: fan.id, name: '도우미 실링팬', qty: 1, unitPrice: 250000 },
    ],
  });
  const b = await admin.ok('contracts', 'create', {
    ...apt,
    customerName: '새고객',
    customerPhone: '010-8181-2222',
    lineItems: [{ productId: fan.id, name: '도우미 실링팬', qty: 1, unitPrice: 250000 }],
  });
  const img = 'data:image/png;base64,' + Buffer.from('spec-plan').toString('base64');
  try {
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingTools: true, drawingCopy: false } }); // 세부 기능(같은 아파트 불러오기)만 끔
    const d = (await admin.ok('contracts', 'saveDrawing', a.id, { name: '거실', image: img, w: 1000, h: 700, icons: [] })).drawing;
    await admin.ok('contracts', 'saveDrawing', a.id, {
      drawingId: d.id,
      spec: true,
      icons: [
        { id: 'a', type: 'downlight', x: 10, y: 10, line: 0 },
        { id: 'b', type: 'ceilingfan', x: 50, y: 50, line: 1 },
      ],
      shapes: [{ id: 's', kind: 'rect', x: 1, y: 1, x2: 20, y2: 20, color: '#2563eb' }],
    });
    assert.equal((await admin('contracts', 'drawingSources', b.id, {})).status, 403, '기능 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { drawings: true } });
    assert.equal((await admin('contracts', 'drawingSources', b.id, {})).status, 403, '큰 기능 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingTools: true } });
    const src = await admin.ok('contracts', 'drawingSources', b.id, {});
    const row = src.find((x) => x.contractId === a.id);
    assert.ok(row, '같은 아파트 계약의 도면');
    assert.equal(row.spec, true);
    assert.equal(row.sameType, true);
    assert.deepEqual(row.drawings.map((x) => [x.name, x.icons, x.spec]), [['거실', 2, true]]);
    assert.equal((await admin.ok('contracts', 'drawingSources', b.id, { q: '없는아파트' })).length, 0);
    // 불러오기: 그림·도형·아이콘 복사, 실링팬은 b 의 0번 줄로, 다운라이트(b 에 없음)는 연결 없음
    const list = await admin.ok('contracts', 'copyDrawings', b.id, a.id, { icons: true });
    assert.equal(list.length, 1);
    assert.equal(list[0].name, '거실');
    assert.equal(list[0].image, img);
    assert.equal(list[0].shapes.length, 1);
    assert.deepEqual(list[0].icons.map((ic) => [ic.type, ic.line]), [['downlight', null], ['ceilingfan', 0]]);
    assert.ok(!list[0].spec, '불러온 도면은 스펙 표시 없이');
    // 한 번 더 불러오면 이름이 겹치지 않게, 아이콘 빼고
    const again = await admin.ok('contracts', 'copyDrawings', b.id, a.id, { icons: false });
    assert.deepEqual(again.map((x) => [x.name, x.icons.length]), [['거실', 2], ['거실 2', 0]]);
    // 원본은 그대로
    assert.equal((await admin.ok('contracts', 'drawings', a.id)).length, 1);
    // 고객 화면 도면 줄에 상품 아이콘·색
    const tk = (await admin.ok('contracts', 'customerLink', b.id)).token;
    const cust = client();
    await cust.ok('customerApp', 'linkLogin', tk);
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingTools: true, customerDrawings: true } });
    const view = await cust.ok('customerApp', 'drawings', b.id);
    assert.equal(view.lines[0].drawingIcon, 'ceilingfan');
    assert.equal(view.lines[0].drawingColor, '#ef4444');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('아파트 타입 기본 도면 (aptTypePlans): 타입 등록 → 평면도 올리기 → 같은 아파트·타입 계약에서 목록·불러오기, 계약 도면을 기본 도면으로 저장(아이콘 품목 이름), 타입 지우면 도면도, 기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const apt = await admin.ok('apartments', 'save', { sido: '', sigungu: '', name: '타입도면 아파트' });
  const img = 'data:image/png;base64,' + Buffer.from('type-plan').toString('base64');
  const c = await admin.ok('contracts', 'create', {
    ...base,
    aptName: '타입도면  아파트',
    aptType: '84a타입',
    customerName: '타입고객',
    customerPhone: '010-7272-1111',
    lineItems: [{ name: '다운라이트', qty: 2, unitPrice: 30000 }],
  });
  try {
    await sup.ok('companies', 'update', good.id, { features: { drawings: true } });
    assert.equal((await admin('apartments', 'saveTypes', apt.id, [{ name: '84A' }])).status, 403, '기능 꺼지면 막힘');
    assert.equal((await admin('contracts', 'typePlans', c.id)).status, 403);
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, aptTypePlans: true } });
    let types = await admin.ok('apartments', 'saveTypes', apt.id, [{ name: '84A 타입', area: '34평' }, { name: '59B' }, { name: '84a' }, { name: ' ' }]);
    assert.deepEqual(types.map((t) => [t.name, t.area]), [['84A', '34평'], ['59B', '']], '타입 이름 정리 · 겹침 · 빈 칸 빼기');
    const t84 = types[0];
    const p = await admin.ok('apartments', 'addPlan', apt.id, t84.id, { name: '84A 평면도', image: img, w: 1200, h: 800 });
    assert.equal(p.name, '84A 평면도');
    assert.equal((await admin('apartments', 'addPlan', apt.id, t84.id, { image: 'data:text/plain;base64,AAAA' })).status, 400);
    const imgs = await admin.ok('apartments', 'planImages', apt.id, t84.id);
    assert.equal(imgs[0].image, img);
    // 계약 쪽: 아파트 이름(띄어쓰기 무시)·타입('타입' 글자·대소문자 무시)이 맞는 타입이 맨 위
    const info = await admin.ok('contracts', 'typePlans', c.id);
    assert.equal(info.apartmentId, apt.id);
    assert.equal(info.matchTypeId, t84.id);
    assert.deepEqual(info.types.map((t) => [t.name, t.plans.length]), [['84A', 1], ['59B', 0]]);
    const list = await admin.ok('contracts', 'copyTypePlans', c.id, apt.id, t84.id, {});
    assert.equal(list.length, 1);
    assert.equal(list[0].image, img);
    assert.equal(list[0].w, 1200);
    // 계약 도면(아이콘 포함) → 59B 기본 도면으로 저장: 아이콘은 품목 이름으로 남아 다른 계약에서 이어짐
    await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: list[0].id, icons: [{ id: 'a', type: 'downlight', x: 5, y: 5, line: 0 }, { id: 'b', type: 'spot', x: 9, y: 9, line: null }] });
    const saved = await admin.ok('contracts', 'saveAsTypePlan', c.id, list[0].id, { typeName: '59B', icons: true });
    assert.equal(saved.typeName, '59B');
    assert.equal(saved.plan.icons, 2);
    const c2 = await admin.ok('contracts', 'create', {
      ...base,
      aptName: '타입도면 아파트',
      aptType: '59B',
      customerName: '타입고객2',
      customerPhone: '010-7272-2222',
      lineItems: [{ name: '간접조명', qty: 1, unitPrice: 1 }, { name: '다운라이트', qty: 2, unitPrice: 30000 }],
    });
    const info2 = await admin.ok('contracts', 'typePlans', c2.id);
    assert.equal(info2.types[0].name, '59B');
    const l2 = await admin.ok('contracts', 'copyTypePlans', c2.id, apt.id, info2.matchTypeId, { icons: true });
    assert.deepEqual(l2[0].icons.map((ic) => [ic.type, ic.line]), [['downlight', 1], ['spot', null]], '같은 이름 품목 줄로 이어짐');
    // 아파트관리에 없는 현장에서 저장하면 아파트·타입이 새로 생김
    const c3 = await admin.ok('contracts', 'create', { ...base, aptName: '새로생긴 아파트', aptType: '', customerName: '타입고객3', customerPhone: '010-7272-3333' });
    const d3 = (await admin.ok('contracts', 'saveDrawing', c3.id, { name: '거실', image: img, w: 10, h: 10, icons: [] })).drawing;
    assert.equal((await admin('contracts', 'saveAsTypePlan', c3.id, d3.id, {})).status, 400, '타입이 없으면 물어봄');
    const s3 = await admin.ok('contracts', 'saveAsTypePlan', c3.id, d3.id, { typeName: '101' });
    assert.equal(s3.aptName, '새로생긴 아파트');
    assert.ok((await admin.ok('apartments', 'list')).some((a) => a.id === s3.apartmentId && a.types[0].name === '101'));
    // 타입 지우기 → 그 타입 도면 그림도 지움 / 다른 업체 아파트는 못 건드림
    types = await admin.ok('apartments', 'saveTypes', apt.id, [{ id: t84.id, name: '84A', area: '34평' }]);
    assert.deepEqual(types.map((t) => [t.name, t.plans.length]), [['84A', 1]]);
    await admin.ok('apartments', 'removePlan', apt.id, t84.id, p.id);
    assert.equal((await admin.ok('apartments', 'planImages', apt.id, t84.id)).length, 0);
    assert.equal((await admin.ok('contracts', 'drawings', c.id)).length, 1, '불러온 계약 도면은 그대로');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('세부 기능 스위치 (parent): 큰 기능이 꺼지면 세부도 꺼짐, 큰 기능만 켜면 세부 모두 켜짐, 세부만 끄기 — 도면 도우미·일정 달력·영수증 요청', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const apt = { ...base, aptName: '세부기능 아파트' };
  const a = await admin.ok('contracts', 'create', { ...apt, customerName: '세부고객1', customerPhone: '010-6464-1111', schedules: [{ date: '2026-11-05', ampm: '오전' }] });
  const b = await admin.ok('contracts', 'create', { ...apt, customerName: '세부고객2', customerPhone: '010-6464-2222' });
  const img = 'data:image/png;base64,' + Buffer.from('sub-plan').toString('base64');
  try {
    // 세부 기능만 켜 두어도 큰 기능이 꺼져 있으면 막힘
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingCopy: true, scheduleMemo: true } });
    assert.equal((await admin('contracts', 'drawingSources', b.id, {})).status, 403);
    assert.equal((await admin('contracts', 'setScheduleMemo', a.id, '메모')).status, 403);
    // 큰 기능만 켜면 세부 모두 동작 (예전과 같음)
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingTools: true, scheduleBoard: true, taxRequest: true } });
    const d = (await admin.ok('contracts', 'saveDrawing', a.id, { name: '거실', image: img, w: 10, h: 10, icons: [] })).drawing;
    await admin.ok('contracts', 'saveDrawing', a.id, { drawingId: d.id, spec: true });
    assert.ok((await admin.ok('contracts', 'drawingSources', b.id, {})).some((x) => x.contractId === a.id));
    await admin.ok('contracts', 'setScheduleMemo', a.id, '메모');
    // 세부만 끄기: 같은 아파트 불러오기 · ★스펙 · 일정 메모 · 세금계산서 요청 · 사업자등록증 사진
    await sup.ok('companies', 'update', good.id, {
      features: { drawings: true, drawingTools: true, drawingCopy: false, drawingSpec: false, scheduleBoard: true, scheduleMemo: false, taxRequest: true, taxReqInvoice: false, taxReqCert: false },
    });
    assert.equal((await admin('contracts', 'drawingSources', b.id, {})).status, 403);
    assert.equal((await admin('contracts', 'copyDrawings', b.id, a.id, {})).status, 403);
    assert.equal((await admin('contracts', 'saveDrawing', a.id, { drawingId: d.id, spec: false })).status, 403);
    await admin.ok('contracts', 'saveDrawing', a.id, { drawingId: d.id, icons: [] }); // 스펙 말고 그리기는 그대로
    assert.equal((await admin('contracts', 'setScheduleMemo', a.id, '메모2')).status, 403);
    const cust = client();
    await cust.ok('customerApp', 'login', 'thegood', '세부고객1', '01064641111');
    const tax = (await cust.ok('customerApp', 'me')).contracts.find((x) => x.id === a.id).tax;
    assert.deepEqual(tax.kinds, ['현금영수증']);
    assert.equal(tax.cert, false);
    assert.equal((await cust('customerApp', 'requestTax', a.id, { kind: '세금계산서', number: '1234567890', name: '상호', email: 'a@b.co' })).status, 403);
    await cust.ok('customerApp', 'requestTax', a.id, { kind: '현금영수증', number: '01064641111' });
    // 세금계산서만 켜고 사진 끄기 → 사진 없이도 요청됨
    await sup.ok('companies', 'update', good.id, { features: { taxRequest: true, taxReqCash: false, taxReqCert: false } });
    await cust.ok('customerApp', 'requestTax', a.id, { kind: '세금계산서', number: '1234567890', name: '상호', email: 'a@b.co' });
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('도면 편집 고급 (drawingPro): 기본 꺼짐, 켜면 세부(되돌리기·여러 개 선택·한 번에 놓기·격자·손가락 확대) 모두 켜짐, 세부만 끄기', async () => {
  const subs = ['drawingUndo', 'drawingMulti', 'drawingArray', 'drawingSnap', 'drawingTouch'];
  assert.equal(hasFeature({ features: {} }, 'drawingPro'), false, '기본 꺼짐');
  for (const k of subs) assert.equal(hasFeature({ features: { [k]: true } }, k), false, `${k}: 큰 기능 꺼지면 꺼짐`);
  for (const k of subs) assert.equal(hasFeature({ features: { drawingPro: true } }, k), true, `${k}: 큰 기능만 켜면 켜짐`);
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  try {
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingPro: true, drawingArray: false } });
    const co = (await admin.ok('auth', 'me')).company;
    assert.equal(hasFeature(co, 'drawingPro'), true);
    assert.equal(hasFeature(co, 'drawingUndo'), true);
    assert.equal(hasFeature(co, 'drawingArray'), false, '세부만 끄기');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('도면 2단계 (drawingPlus): 기본 꺼짐, 세부 5개 · 치수선(dim)·회로(circuit)는 켠 업체만 새로 저장(기존 것은 유지) · 고객에겐 회로 안 보임 · 자주 쓰는 배치 저장·지우기·기능 스위치', async () => {
  const subs = ['drawingScale', 'drawingCircuit', 'drawingLayers', 'drawingSheet', 'drawingPresets', 'drawingQuote'];
  assert.equal(hasFeature({ features: {} }, 'drawingPlus'), false, '기본 꺼짐');
  for (const k of subs) assert.equal(hasFeature({ features: { [k]: true } }, k), false, `${k}: 큰 기능 꺼지면 꺼짐`);
  for (const k of subs) assert.equal(hasFeature({ features: { drawingPlus: true } }, k), true, `${k}: 큰 기능만 켜면 켜짐`);
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const img = 'data:image/png;base64,' + Buffer.from('plus-plan').toString('base64');
  const dim = { id: 'd1', kind: 'dim', x: 10, y: 50, x2: 60, y2: 50, text: '3,600mm', color: '#111827', size: 2 };
  const icons = [
    { id: 'a', type: 'downlight', x: 10, y: 10, line: null, note: '', circuit: '  거실 1  ' },
    { id: 'b', type: 'switch', x: 5, y: 5, line: null, note: '', circuit: '거실 1' },
  ];
  try {
    // 꺼진 업체: 새 치수선·회로는 저장 안 됨, 배치 함수는 막힘
    await sup.ok('companies', 'update', good.id, { features: { drawings: true } });
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '도면2단계', customerPhone: '010-7474-1111' });
    let d = (await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: img, w: 1000, h: 700, icons, shapes: [dim] })).drawing;
    assert.equal(d.shapes.length, 0, '기능 꺼짐: 새 치수선 저장 안 됨');
    assert.equal('circuit' in d.icons[0], false, '기능 꺼짐: 새 회로 저장 안 됨');
    assert.equal((await admin('companies', 'drawingPresets')).status, 403);
    assert.equal((await admin('companies', 'saveDrawingPreset', { name: 'x', icons: [{ type: 'downlight', x: 0, y: 0 }] })).status, 403);

    // 켠 업체: 치수선(mm 숫자만)·회로(앞뒤 빈칸 정리) 저장
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingPlus: true } });
    d = (await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: d.id, icons, shapes: [dim, { id: 'd2', kind: 'dim', x: 1, y: 1, x2: 2, y2: 2, text: 'abc', color: '#111827', size: 2 }] })).drawing;
    assert.equal(d.shapes[0].kind, 'dim');
    assert.equal(d.shapes[0].text, '3600', 'mm 는 숫자만');
    assert.equal(d.shapes[1].text, '', '숫자가 없으면 빈칸 (축척으로 계산)');
    assert.equal(d.icons[0].circuit, '거실 1');
    assert.equal(d.icons[1].circuit, '거실 1');

    // 다시 끄면: 이미 있던 치수선·회로는 그대로, 새 것만 막힘
    await sup.ok('companies', 'update', good.id, { features: { drawings: true } });
    d = (await admin.ok('contracts', 'saveDrawing', c.id, {
      drawingId: d.id,
      icons: [{ ...icons[0], circuit: '' }, { ...icons[1], circuit: '새 회로' }, { id: 'c', type: 'spot', x: 30, y: 30, line: null, circuit: '주방' }],
      shapes: [{ ...dim, x2: 70 }, { id: 'd3', kind: 'dim', x: 1, y: 1, x2: 9, y2: 9, color: '#111827', size: 2 }],
    })).drawing;
    assert.deepEqual(d.icons.map((x) => x.circuit), ['거실 1', '거실 1', undefined], '꺼진 동안엔 회로를 바꾸거나 새로 못 넣음');
    assert.deepEqual(d.shapes.map((x) => x.id), ['d1'], '꺼진 동안 새 치수선은 빠지고 있던 것은 남음');
    assert.equal(d.shapes[0].x2, 70, '있던 치수선은 옮길 수 있음');

    // 고객 화면: 회로·메모는 안 보임
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingPlus: true } });
    await admin.ok('contracts', 'confirmDrawing', c.id, d.id);
    const cust = client();
    await cust.ok('customerApp', 'login', 'thegood', '도면2단계', '01074741111');
    const cd = await cust.ok('customerApp', 'drawings', c.id);
    assert.equal(cd.drawings[0].icons.length, 3);
    assert.ok(cd.drawings[0].icons.every((x) => !('circuit' in x)), '고객에게 회로 안 보임');
    assert.equal(cd.drawings[0].shapes[0].kind, 'dim', '치수선은 고객에게도 보임');

    // 자주 쓰는 배치: 저장 → 목록 → 고치기 → 지우기
    assert.deepEqual(await admin.ok('companies', 'drawingPresets'), []);
    assert.equal((await admin('companies', 'saveDrawingPreset', { name: '', icons: [{ type: 'downlight', x: 0, y: 0 }] })).status, 400, '이름 필수');
    assert.equal((await admin('companies', 'saveDrawingPreset', { name: '빈것' })).status, 400, '아이콘·도형 필수');
    let list = await admin.ok('companies', 'saveDrawingPreset', {
      name: ' 거실 3×2 ',
      icons: [{ type: 'downlight', x: 0, y: 0, productId: 5, lineName: '다운라이트' }, { type: 'nope', x: 500, y: -3 }],
      shapes: [{ kind: 'rect', x: 0, y: 0, x2: 10, y2: 5, color: '#ef4444', size: 2, lock: true }],
    });
    assert.equal(list.length, 1);
    assert.equal(list[0].name, '거실 3×2');
    assert.deepEqual(list[0].icons[1], { type: 'etc', x: 100, y: 0, note: '', productId: null, lineName: '' }, '잘못된 값 정리');
    assert.equal('lock' in list[0].shapes[0], false, '배치 도형엔 잠금 안 남김');
    assert.equal(list[0].byName, '장경국');
    list = await admin.ok('companies', 'saveDrawingPreset', { id: list[0].id, name: '거실 세트', icons: [{ type: 'pendant', x: 1, y: 1 }] });
    assert.equal(list.length, 1, '같은 id 면 고침');
    assert.equal(list[0].name, '거실 세트');
    assert.deepEqual(await admin.ok('companies', 'drawingPresets'), list);
    assert.deepEqual(await admin.ok('companies', 'removeDrawingPreset', list[0].id), []);
    // 세부만 끄면 막힘
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingPlus: true, drawingPresets: false } });
    assert.equal((await admin('companies', 'drawingPresets')).status, 403);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('도면 업데이트 (drawingUx): 기본 꺼짐, 켜면 세부 6개 켜짐 · 잠금(lock)은 켠 것만 저장되고 기존 도면 확정은 그대로', async () => {
  const subs = ['drawingUxLayout', 'drawingUxPlace', 'drawingUxView', 'drawingUxSafe', 'drawingUxHelp', 'drawingUxMobile'];
  assert.equal(hasFeature({ features: {} }, 'drawingUx'), false, '기본 꺼짐');
  for (const k of subs) assert.equal(hasFeature({ features: { [k]: true } }, k), false, `${k}: 큰 기능 꺼지면 꺼짐`);
  for (const k of subs) assert.equal(hasFeature({ features: { drawingUx: true } }, k), true, `${k}: 큰 기능만 켜면 켜짐`);
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const img = 'data:image/png;base64,' + Buffer.from('ux-plan').toString('base64');
  try {
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingConfirm: true, drawingUx: true } });
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '도면새화면', customerPhone: '010-7373-1111' });
    const icons = [{ id: 'a', type: 'downlight', x: 10, y: 10, line: null, note: '' }];
    const d = (await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: img, w: 10, h: 10, icons, shapes: [] })).drawing;
    assert.equal('lock' in d.icons[0], false, '잠금 안 한 것은 lock 칸 없음');
    await admin.ok('contracts', 'confirmDrawing', c.id, d.id, true);
    // 같은 내용 다시 저장(자동 저장) → 확정 그대로
    const again = (await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: d.id, icons, shapes: [] })).drawing;
    assert.ok(again.confirmedAt, '내용이 같으면 확정 유지');
    // 잠그면 저장되고 (내용이 바뀌었으니 확정은 풀림)
    const locked = (await admin.ok('contracts', 'saveDrawing', c.id, {
      drawingId: d.id,
      icons: [{ ...icons[0], lock: true }],
      shapes: [{ id: 's', kind: 'rect', x: 1, y: 1, x2: 5, y2: 5, color: '#ef4444', size: 2, lock: true }],
    })).drawing;
    assert.equal(locked.icons[0].lock, true);
    assert.equal(locked.shapes[0].lock, true);
    assert.equal(locked.confirmedAt, null);
    const unlocked = (await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: d.id, icons: [{ ...icons[0], lock: false }], shapes: [] })).drawing;
    assert.equal('lock' in unlocked.icons[0], false, '잠금 풀면 lock 칸 지움');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('바로가기 링크 (quickLinks): 설정 권한으로 저장·정리, 내 정보(me)에 실림, 기사는 기사용만, 기능 끄면 빈 목록 / 세대 링크 30개까지', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  try {
    assert.equal((await admin('companies', 'saveQuickLinks', [{ title: 'a', url: 'https://a.example' }])).status, 403, '기능 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { quickLinks: true, householdLinks: true } });
    assert.equal((await admin('companies', 'saveQuickLinks', [{ title: '나쁜', url: 'javascript:alert(1)' }])).status, 400, 'http(s) 주소만');
    assert.equal((await eng('companies', 'saveQuickLinks', [])).status, 403, '기사는 저장 불가');
    const saved = await admin.ok('companies', 'saveQuickLinks', [
      { title: '이슈 체커', url: 'https://issues.example/teams' },
      { title: '', url: 'https://manual.example/cs', forEngineer: true },
      { title: '빈 줄', url: '' },
    ]);
    assert.deepEqual(saved, [
      { id: 1, title: '이슈 체커', url: 'https://issues.example/teams', forEngineer: false },
      { id: 2, title: 'manual.example/cs', url: 'https://manual.example/cs', forEngineer: true },
    ]);
    assert.equal((await admin.ok('auth', 'me')).company.quickLinks.length, 2);
    assert.deepEqual((await eng.ok('auth', 'me')).company.quickLinks.map((l) => l.title), ['manual.example/cs'], '기사는 기사용 링크만');
    assert.equal((await admin('companies', 'saveQuickLinks', Array.from({ length: 31 }, (_, i) => ({ url: `https://x.example/${i}` })))).status, 400, '30개까지');
    // 세대 참고 링크 30개까지
    const links = Array.from({ length: 35 }, (_, i) => ({ title: `링크${i}`, url: `https://h.example/${i}` }));
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '링크고객', customerPhone: '010-9191-1111', links });
    assert.equal((await admin.ok('contracts', 'get', c.id)).links.length, 30);
    await sup.ok('companies', 'update', good.id, { features: {} });
    assert.deepEqual((await admin.ok('auth', 'me')).company.quickLinks, [], '기능 끄면 빈 목록');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('일정 메모 = 기사전달사항 (scheduleMemoNote): 달력에서 고치면 계약의 기사전달사항·기사 화면에, 계약서에서 고친 기사전달사항이 달력 메모로, 끄면 따로', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const gongId = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong').id;
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '연동고객', customerPhone: '010-7171-1111', engineerNote: '처음 전달', schedules: [{ date: '2026-11-07', time: '09:00', assignType: 'engineer', engineerId: gongId }] });
  try {
    await sup.ok('companies', 'update', good.id, { features: { scheduleBoard: true } }); // 세부 scheduleMemoNote 는 기본 켜짐
    const rowOf = async () => (await admin.ok('schedules', 'list', { from: '2026-11-01', to: '2026-11-30' })).find((x) => x.contract.id === c.id);
    assert.equal((await rowOf()).contract.scheduleMemo, '처음 전달', '달력 메모 = 기사전달사항');
    await admin.ok('contracts', 'setScheduleMemo', c.id, '현관 비번 1234 · 거실 미시공');
    const full = await admin.ok('contracts', 'get', c.id);
    assert.equal(full.engineerNote, '현관 비번 1234 · 거실 미시공');
    assert.ok(full.history.some((h) => h.action === '기사전달사항 (일정 메모)'));
    const eng = client();
    await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
    const mine = await eng.ok('engineerApp', 'mySchedules', { from: '2026-11-01', to: '2026-11-30' });
    assert.equal(mine.find((x) => x.contractId === c.id).engineerNote, '현관 비번 1234 · 거실 미시공', '기사 화면에도');
    await admin.ok('contracts', 'update', c.id, { ...full, engineerNote: '계약서에서 고침' });
    assert.equal((await rowOf()).contract.scheduleMemo, '계약서에서 고침');
    await sup.ok('companies', 'update', good.id, { features: { scheduleBoard: true, scheduleMemoNote: false } });
    await admin.ok('contracts', 'setScheduleMemo', c.id, '따로 메모');
    assert.equal((await admin.ok('contracts', 'get', c.id)).engineerNote, '계약서에서 고침', '끄면 기사전달사항은 그대로');
    assert.equal((await rowOf()).contract.scheduleMemo, '따로 메모');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('자재 담당 주소 (materialApp): /업체/material 로그인 칸 따로, 자재 처리 권한 있는 직원만, 기사·권한 없는 직원·기능 끄면 막힘', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await admin.ok('users', 'create', { loginId: 'matapp', password: 'mat12345', name: '자재앱', permissions: ['material.manage'] });
  await admin.ok('users', 'create', { loginId: 'matno', password: 'mat12345', name: '권한없음', permissions: ['contract.view'] });
  const mat = client({ 'x-vb-app': 'material', 'x-vb-co': 'thegood' });
  try {
    assert.notEqual((await mat('auth', 'login', 'matapp', 'mat12345', 'thegood', 'material')).status, 200, '기능 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { materialRequest: true } }); // 세부 materialApp 기본 켜짐
    assert.equal((await mat('auth', 'login', 'gong', 'gong1234', 'thegood', 'material')).status, 400, '기사 계정은 안 됨');
    assert.equal((await mat('auth', 'login', 'matno', 'mat12345', 'thegood', 'material')).status, 403, '자재 처리 권한 필요');
    const me = await mat.ok('auth', 'login', 'matapp', 'mat12345', 'thegood', 'material');
    assert.equal(me.user.name, '자재앱');
    await mat.ok('materials', 'list', { state: 'open' });
    // 같은 브라우저(쿠키)의 일반 화면 칸은 로그인 안 된 그대로
    const sameCookieStaff = async (method) => handleRpc({ body: { service: 'auth', method, args: [] }, headers: { cookie: mat.lastCookie.split(';')[0], host: 'test.local', 'x-vb-co': 'thegood' } });
    assert.equal((await sameCookieStaff('me')).status, 401, '자재 담당 로그인은 자재 칸에만');
    await sup.ok('companies', 'update', good.id, { features: { materialRequest: true, materialApp: false } });
    assert.equal((await client({ 'x-vb-app': 'material' })('auth', 'login', 'matapp', 'mat12345', 'thegood', 'material')).status, 403, '세부 끄면 막힘');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('특이 자재 달력 (materialCalendar): 특이 자재 상품이 든 계약만 시공일 달력에, 발송 체크는 처리 권한만, 기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const fan = await admin.ok('products', 'save', { name: '실링팬 코타', kind: '추가', category: '기타', price: 300000, special: true });
  const lamp = await admin.ok('products', 'save', { name: '다운라이트', kind: '추가', category: '기타', price: 10000 });
  assert.equal(fan.special, true);
  assert.equal(lamp.special, false);
  const withFan = await admin.ok('contracts', 'create', { ...base, customerName: '팬고객', customerPhone: '010-8181-1111', lineItems: [{ name: '실링팬 코타', productId: fan.id, qty: 2, unitPrice: 300000 }], schedules: [{ date: '2026-12-03', time: '10:00' }] });
  await admin.ok('contracts', 'create', { ...base, customerName: '등만고객', customerPhone: '010-8181-2222', lineItems: [{ name: '다운라이트', productId: lamp.id, qty: 5, unitPrice: 10000 }], schedules: [{ date: '2026-12-03', time: '10:00' }] });
  await admin.ok('users', 'create', { loginId: 'matcal', password: 'mat12345', name: '달력보기', permissions: ['contract.view'] });
  const viewer = client();
  await viewer.ok('auth', 'login', 'matcal', 'mat12345');
  try {
    assert.equal((await admin('specialMaterials', 'calendar', { from: '2026-12-01', to: '2026-12-31' })).status, 403, '기능 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { materialRequest: true } });
    const list = await admin.ok('specialMaterials', 'calendar', { from: '2026-12-01', to: '2026-12-31' });
    const mine = list.filter((r) => r.customerName === '팬고객' || r.customerName === '등만고객');
    assert.deepEqual(mine.map((r) => r.customerName), ['팬고객'], '특이 자재 든 계약만');
    assert.deepEqual(mine[0].items, [{ name: '실링팬 코타', qty: 2 }]);
    assert.equal(mine[0].shipped, false);
    assert.equal((await viewer('specialMaterials', 'setShipped', withFan.id, 0, true)).status, 403, '처리 권한 필요');
    await admin.ok('specialMaterials', 'setShipped', withFan.id, 0, true);
    const after = (await viewer.ok('specialMaterials', 'calendar', { from: '2026-12-01', to: '2026-12-31' })).find((r) => r.contractId === withFan.id);
    assert.equal(after.shipped, true);
    assert.equal(after.shippedBy, (await admin.ok('auth', 'me')).user.name);
    await admin.ok('specialMaterials', 'setShipped', withFan.id, 0, false);
    assert.equal((await admin.ok('specialMaterials', 'calendar', { from: '2026-12-01', to: '2026-12-31' })).find((r) => r.contractId === withFan.id).shipped, false);
    assert.equal((await admin('specialMaterials', 'setShipped', withFan.id, 5, true)).status, 404, '없는 회차');
    assert.equal((await admin.ok('specialMaterials', 'calendar', { from: '2027-01-01', to: '2027-01-31' })).filter((r) => r.contractId === withFan.id).length, 0, '기간 밖');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('계약 대비 재고 부족 (stockShortage): 재고 품목에 상품 연결 → 오늘 이후 시공일 잡힌 계약 수량 합계와 재고 비교, 끝난 계약 빼기, 기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const fan = await admin.ok('products', 'save', { name: '실링팬 재고시험', kind: '추가', category: '기타', price: 300000 });
  const future = (d) => { const t = new Date(Date.now() + 9 * 3600000 + d * 86400000); // 한국 날짜
    return t.toISOString().slice(0, 10); };
  const mk = (name, phone, qty, date, status) => admin.ok('contracts', 'create', { ...base, customerName: name, customerPhone: phone, ...(status ? { status } : {}), lineItems: [{ name: '실링팬 재고시험', productId: fan.id, qty, unitPrice: 300000 }], schedules: [{ date, time: '10:00' }] });
  const a = await mk('재고고객1', '010-8282-1111', 2, future(3));
  await mk('재고고객2', '010-8282-2222', 3, future(10));
  await mk('지난고객', '010-8282-3333', 4, future(-5));
  const done = await mk('끝난고객', '010-8282-4444', 6, future(5));
  await admin.ok('contracts', 'update', done.id, { ...(await admin.ok('contracts', 'get', done.id)), status: '시공완료' });
  const item = await admin.ok('stocks', 'saveItem', { name: '실링팬 코타 재고', unit: '개', startQty: 4, productIds: [fan.id, 999999] });
  try {
    await sup.ok('companies', 'update', good.id, { features: { stockShortage: false } });
    assert.equal((await admin('stocks', 'shortage')).status, 403, '기능 끄면 막힘');
    await sup.ok('companies', 'update', good.id, { features: {} }); // 재고(stocks)·세부 기본 켜짐
    const saved = await admin.ok('stocks', 'saveItem', { ...item, productIds: [fan.id, 999999] });
    assert.deepEqual(saved.productIds, [fan.id], '우리 업체 상품만');
    const row = (await admin.ok('stocks', 'shortage')).find((x) => x.id === item.id);
    assert.equal(row.need, 5, '앞으로 시공할 계약만 (지난·끝난 계약 빼고)');
    assert.equal(row.short, 1, '재고 4 < 필요 5');
    assert.deepEqual(row.contracts.map((x) => x.id)[0], a.id, '시공일 순');
    await admin.ok('stocks', 'addMove', item.id, { date: future(0), type: '입고', qty: 3 });
    assert.equal((await admin.ok('stocks', 'shortage')).find((x) => x.id === item.id).short, 0);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('사내 도구 화면 안에서 열기 (toolEmbed): 화면 안에서 열기 표시, HTML 파일 올리기 → 바로가기 줄 → 받을 주소, 다른 경로는 거부, 기사는 기사용만, 기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  try {
    await sup.ok('companies', 'update', good.id, { features: { quickLinks: true, toolEmbed: false } });
    assert.equal((await admin('companies', 'toolUpload', { name: 'a.html', size: 100 })).status, 403, '세부 끄면 막힘');
    let saved = await admin.ok('companies', 'saveQuickLinks', [{ title: '매뉴얼', url: 'https://m.example', embed: true }]);
    assert.equal(saved[0].embed, undefined, '끄면 화면 안 열기 저장 안 함');
    await sup.ok('companies', 'update', good.id, { features: { quickLinks: true } });
    assert.equal((await admin('companies', 'toolUpload', { name: 'a.exe', size: 100 })).status, 400, 'HTML 만');
    assert.equal((await admin('companies', 'toolUpload', { name: 'big.html', size: 50 * 1024 * 1024 })).status, 400, '크기 제한');
    const up = await admin.ok('companies', 'toolUpload', { name: '이슈체커.html', size: 2048 });
    assert.ok(up.path.startsWith(`tools/${good.id}/`) && up.uploadUrl);
    saved = await admin.ok('companies', 'saveQuickLinks', [
      { title: '매뉴얼', url: 'https://m.example', embed: true },
      { title: '이슈 체커', htmlPath: up.path, forEngineer: true },
      { title: '남의 파일', htmlPath: 'tools/999/x.html' },
    ]);
    assert.equal(saved.length, 2, '모르는 HTML 경로는 빈 줄로 빠짐');
    assert.equal(saved[0].embed, true);
    assert.deepEqual([saved[1].htmlName, saved[1].embed, saved[1].url], ['이슈체커.html', true, '']);
    const { url } = await eng.ok('companies', 'toolHtml', saved[1].id);
    assert.ok(url.includes(up.path), '기사용 도구는 기사도 열기');
    assert.equal((await eng('companies', 'toolHtml', saved[0].id)).status, 404, 'HTML 파일 없는 링크');
    // 다시 저장해도 파일 유지 (id 그대로)
    const again = await admin.ok('companies', 'saveQuickLinks', saved.map((l) => ({ ...l, forEngineer: false })));
    assert.deepEqual(again.map((l) => l.id), saved.map((l) => l.id));
    assert.equal(again[1].htmlPath, up.path);
    assert.equal((await eng('companies', 'toolHtml', saved[1].id)).status, 404, '기사용을 풀면 기사는 못 엶');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('현금영수증 발급 정보 (taxIssueInfo): [발급 완료] 때 승인번호·금액·발급일 저장 → 목록·고객 화면·변경이력, 잘못된 값 거부, 완료 취소면 지움, 세부 스위치 끄면 무시', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '승인번호고객', customerPhone: '010-8383-1111', totalAmount: 330000 });
  const cust = client();
  await cust.ok('customerApp', 'login', 'thegood', '승인번호고객', '01083831111');
  try {
    await sup.ok('companies', 'update', good.id, { features: { taxRequest: true } });
    await cust.ok('customerApp', 'requestTax', c.id, { kind: '현금영수증', number: '01083831111' });
    // 잘못된 값은 거부 (아무것도 안 바뀜)
    assert.equal((await admin('contracts', 'setTaxDone', c.id, true, { issueNo: '12#34' })).status, 400);
    assert.equal((await admin('contracts', 'setTaxDone', c.id, true, { issueAmount: '-5' })).status, 400);
    assert.equal((await admin('contracts', 'setTaxDone', c.id, true, { issueDate: '2026-13-40' })).status, 400);
    assert.equal((await admin.ok('contracts', 'get', c.id)).cashReceipt, '발행요청');
    // 발급 완료 + 승인번호·금액(쉼표)·발급일
    const row = await admin.ok('contracts', 'setTaxDone', c.id, true, { issueNo: ' 1234-5678 ', issueAmount: '330,000', issueDate: '2026-12-17' });
    assert.equal(row.issueNo, '1234-5678');
    assert.equal(row.issueAmount, 330000);
    assert.equal(row.issueDate, '2026-12-17');
    const listed = (await admin.ok('contracts', 'taxRequests', { state: '완료' })).find((x) => x.contractId === c.id);
    assert.equal(listed.issueNo, '1234-5678');
    const req = (await cust.ok('customerApp', 'me')).contracts.find((x) => x.id === c.id).tax.request;
    assert.deepEqual([req.state, req.issueNo, req.issueAmount, req.issueDate], ['완료', '1234-5678', 330000, '2026-12-17'], '고객 화면에도');
    const h = (await admin.ok('contracts', 'get', c.id)).history.find((x) => x.action === '현금영수증 발급 완료');
    assert.match(h.changes[0].to, /승인번호 1234-5678/);
    // 완료 취소 → 발급 정보도 지움
    const undone = await admin.ok('contracts', 'setTaxDone', c.id, false);
    assert.equal(undone.issueNo, undefined);
    assert.equal(undone.state, '요청');
    // 세부 스위치 끄면 발급 정보는 무시 (발급 완료는 그대로 됨)
    await sup.ok('companies', 'update', good.id, { features: { taxRequest: true, taxIssueInfo: false } });
    const plain = await admin.ok('contracts', 'setTaxDone', c.id, true, { issueNo: '9999' });
    assert.equal(plain.state, '완료');
    assert.equal(plain.issueNo, undefined, '스위치 꺼지면 저장 안 함');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('기사 세금계산서 발행 알림 (settleInvoice): 기사가 보름치 정산 완료 건에 발행 알림 → 사무실 목록 표시·확인·확인 취소, 알림 취소, 권한·세부 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const gongId = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong').id;
  const p = await admin.ok('products', 'save', { name: '계산서등', category: '줄눈', price: 20000, contractPrice: 7000 });
  const c = await admin.ok('contracts', 'create', {
    ...base,
    customerName: '계산서고객',
    customerPhone: '010-8484-1111',
    lineItems: [{ productId: p.id, name: '계산서등', qty: 3, unitPrice: 20000 }],
    schedules: [{ date: '2026-12-02', time: '09:00', assignType: 'engineer', engineerId: gongId }],
  });
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  const day = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const period = { from: day, to: day };
  try {
    await sup.ok('companies', 'update', good.id, { features: { engineerSettle: true, settleInvoice: false } });
    await eng.ok('engineerApp', 'addLinePhotos', c.id, '계산서등#1', [`data:image/png;base64,${'Q'.repeat(400)}`]);
    assert.equal((await eng('engineerApp', 'invoiceIssued', period)).status, 403, '세부 스위치 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { engineerSettle: true } });
    assert.equal((await eng('engineerApp', 'invoiceIssued', period)).status, 400, '정산 완료 건이 없으면 알릴 것 없음');
    await admin.ok('settlements', 'confirm', c.id, gongId, {});
    assert.equal((await eng('engineerApp', 'invoiceIssued', {})).status, 400, '기간 필요');
    // 기사: 발행했어요 → 1건 21,000원
    const sent = await eng.ok('engineerApp', 'invoiceIssued', { ...period, memo: '승인 77' });
    assert.deepEqual(sent, { count: 1, amount: 21000 });
    assert.equal((await eng('engineerApp', 'invoiceIssued', period)).status, 400, '이미 알린 건은 다시 안 됨');
    let mine = (await eng.ok('engineerApp', 'mySettlements', period)).find((x) => x.contractId === c.id);
    assert.ok(mine.invoiceAt);
    assert.equal(mine.invoiceCheckedAt, '');
    // 사무실 목록에 표시 → [확인] → 기사는 알림 취소 불가
    let row = (await admin.ok('settlements', 'list', { ...period, state: '정산 완료' })).find((x) => x.contractId === c.id);
    assert.equal(row.invoiceMemo, '승인 77');
    assert.equal((await eng('settlements', 'checkInvoice', c.id, gongId)).status, 403, '기사는 사무실 확인 불가');
    row = await admin.ok('settlements', 'checkInvoice', c.id, gongId, true);
    assert.ok(row.invoiceCheckedAt);
    assert.equal(row.invoiceCheckedBy.length > 0, true);
    assert.equal((await eng('engineerApp', 'invoiceIssued', { ...period, send: false })).status, 400, '확인된 건은 기사가 취소 못 함');
    // 확인 취소 → 기사 알림 취소 가능 → 다시 알릴 수 있음
    await admin.ok('settlements', 'checkInvoice', c.id, gongId, false);
    assert.equal((await eng.ok('engineerApp', 'invoiceIssued', { ...period, send: false })).count, 1);
    mine = (await eng.ok('engineerApp', 'mySettlements', period)).find((x) => x.contractId === c.id);
    assert.equal(mine.invoiceAt, '');
    assert.equal((await admin('settlements', 'checkInvoice', c.id, gongId, true)).status, 404, '알림 없는 건은 확인 불가');
    assert.ok((await admin.ok('contracts', 'get', c.id)).history.some((h) => h.action === '기사 세금계산서'));
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('상담 문구 모음 (cannedMessages): 설정 권한이 문구·그림 추가·수정·삭제, 직원은 보기만, 기사 불가, 다른 업체와 섞이지 않음, 기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  await admin.ok('users', 'create', { loginId: 'cannedview', password: 'can12345', name: '상담원', permissions: ['contract.view'] });
  const viewer = client();
  await viewer.ok('auth', 'login', 'cannedview', 'can12345');
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  const img = `data:image/png;base64,${'R'.repeat(600)}`;
  try {
    assert.equal((await admin('canned', 'list')).status, 403, '기능 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { cannedMessages: true } });
    assert.deepEqual(await admin.ok('canned', 'list'), { items: [], canEdit: true });
    assert.equal((await admin('canned', 'save', { title: '  ' })).status, 400, '이름 필요');
    let list = await admin.ok('canned', 'save', { group: '시공 안내', title: '시공 전날 안내', text: '내일 오전 9시에 방문합니다.\n주차 부탁드립니다.' });
    const id = list[0].id;
    list = await admin.ok('canned', 'save', { title: '색온도 안내', text: '전구색·주백색·주광색이 있습니다.' });
    assert.equal(list[1].group, '기본', '묶음 비우면 기본');
    // 그림 붙이기·빼기
    let ims = await admin.ok('canned', 'addImage', id, img);
    assert.equal(ims.length, 1);
    assert.equal((await admin('canned', 'addImage', id, 'data:text/html;base64,AAAA')).status, 400, '그림만');
    ims = await admin.ok('canned', 'addImage', id, img);
    assert.equal((await admin.ok('canned', 'list')).items.find((x) => x.id === id).imageCount, 2);
    ims = await admin.ok('canned', 'removeImage', id, ims[0].id);
    assert.equal(ims.length, 1);
    // 직원: 보기·그림 받기만
    const seen = await viewer.ok('canned', 'list');
    assert.equal(seen.canEdit, false);
    assert.equal(seen.items.find((x) => x.id === id).text, '내일 오전 9시에 방문합니다.\n주차 부탁드립니다.');
    assert.deepEqual((await viewer.ok('canned', 'images', id)).map((x) => x.image), [img]);
    assert.equal((await viewer('canned', 'save', { title: '몰래' })).status, 403);
    assert.equal((await viewer('canned', 'addImage', id, img)).status, 403);
    assert.equal((await eng('canned', 'list')).status, 403, '기사 불가');
    // 수정 · 삭제 (그림도 같이)
    list = await admin.ok('canned', 'save', { id, group: '시공 안내', title: '시공 전날 안내 (수정)', text: '바뀐 문구' });
    assert.equal(list.find((x) => x.id === id).title, '시공 전날 안내 (수정)');
    assert.equal(list.find((x) => x.id === id).imageCount, 1, '수정해도 그림 수 유지');
    list = await admin.ok('canned', 'remove', id);
    assert.ok(!list.some((x) => x.id === id));
    assert.equal((await admin('canned', 'images', id)).status, 404);
    // 다른 업체에는 안 보임
    const other = (await sup.ok('companies', 'list')).find((x) => x.code !== 'thegood' && x.active !== false);
    if (other) assert.ok(!(other.cannedMessages || []).length);
    await sup.ok('companies', 'update', good.id, { features: { cannedMessages: false } });
    assert.equal((await viewer('canned', 'list')).status, 403);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('시공 사진 고화질 (photoHigh): 기본 꺼짐, 크게 줄이고 3장씩 — 서버가 받음', async () => {
  const { FEATURES, hasFeature } = await import('../frontend/src/constants.js');
  const f = FEATURES.find((x) => x.key === 'photoHigh');
  assert.ok(f && f.on === false, '기본 꺼짐 (업체마다 켬)');
  assert.equal(hasFeature({ features: { photoHigh: true } }, 'photoHigh'), true);
  const clean = FEATURES.find((x) => x.key === 'photoDriveClean');
  assert.ok(clean && clean.parent === 'photoDrive' && clean.on === false, '서버에서 정리는 따로 켬');
  assert.equal(hasFeature({ features: { photoDriveClean: true } }, 'photoDriveClean'), false, '드라이브 백업이 꺼져 있으면 함께 꺼짐');
  const { sitePhotoOptions, SITE_PHOTO_HIGH } = await import('../frontend/src/utils/image.js');
  assert.deepEqual(sitePhotoOptions(false, 5), { opts: undefined, perSend: 5 });
  assert.deepEqual(sitePhotoOptions(true, 5), { opts: SITE_PHOTO_HIGH, perSend: 3 });
  assert.equal(SITE_PHOTO_HIGH.maxSize, 2560);
  // 고화질 사진 3장(각 약 700KB)을 한 번에 보내도 서버가 받음
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '고화질고객', customerPhone: '010-4545-7878', schedules: [{ date: '2026-05-05', time: '09:00' }] });
  const big = 'data:image/jpeg;base64,' + Buffer.alloc(SITE_PHOTO_HIGH.maxBytes, 7).toString('base64');
  assert.equal((await admin.ok('contracts', 'addStepPhotos', c.id, 0, [big, big, big])).photoCount, 3);
});

test('화면 보기 편하게: 기능 스위치 + 화면 이름 주소(/calls·/materials)에서 로그인 칸이 안 바뀜', async () => {
  const { FEATURES, hasFeature, parseFeatures } = await import('../frontend/src/constants.js');
  const f = FEATURES.find((x) => x.key === 'uiTidy');
  assert.ok(f && f.on === true, '기본 켜짐');
  assert.equal(hasFeature({ features: {} }, 'uiTidy'), true);
  assert.equal(hasFeature({ features: { uiTidy: false } }, 'uiTidy'), false, '운영자가 업체별로 끌 수 있음');
  assert.deepEqual(parseFeatures({ uiTidy: false }), { uiTidy: false });
  // 탭의 업체 주소: 화면 이름(/calls, /materials)을 업체 코드로 읽어 로그인 칸을 바꾸면 로그인이 풀림
  const { tabCompany } = await import('../frontend/src/api/sessionSlots.js');
  const { PAGES } = await import('../frontend/src/routePages.js');
  const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };
  const saved = globalThis.window;
  try {
    globalThis.window = { location: { pathname: '/thegood/contracts' }, sessionStorage: store(), localStorage: store() };
    assert.equal(tabCompany(), 'thegood');
    for (const w of PAGES.filter((x) => !['admin', 'api', 'assets'].includes(x))) {
      window.location.pathname = `/${w}`;
      assert.equal(tabCompany(), 'thegood', `/${w} 는 업체 주소가 아님 — 기억한 업체 그대로`);
    }
  } finally {
    if (saved === undefined) delete globalThis.window;
    else globalThis.window = saved;
  }
});

test('자재 담당 주소에 관리자·운영자(super) 아이디로 로그인 (materialAppSuper): 그 업체 자재만, 다른 화면·다른 업체는 막힘', async () => {
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const other = (await sup.ok('companies', 'list')).find((x) => x.code && x.code !== 'thegood');
  try {
    await sup.ok('companies', 'update', good.id, { features: { materialRequest: true } }); // 세부 materialApp·materialAppSuper 기본 켜짐
    // 업체 관리자
    const ad = client({ 'x-vb-app': 'material', 'x-vb-co': 'thegood' });
    assert.equal((await ad.ok('auth', 'login', 'admin', 'admin1234', 'thegood', 'material')).user.role, 'ADMIN');
    await ad.ok('materials', 'list', { state: 'open' });
    // 운영자
    const sm = client({ 'x-vb-app': 'material', 'x-vb-co': 'thegood' });
    const me = await sm.ok('auth', 'login', 'super', 'super-test-1234', 'thegood', 'material');
    assert.equal(me.company.code, 'thegood', '그 업체로 들어감');
    assert.equal((await sm.ok('auth', 'me')).company.id, good.id);
    await sm.ok('materials', 'list', { state: 'open' });
    assert.equal((await sm('contracts', 'create', { ...base, customerName: '운영자자재', customerPhone: '010-1212-3434' })).status, 403, '자재 처리 외 권한 없음');
    assert.equal((await sm('users', 'list')).status, 403, '직원 관리 못 함');
    assert.equal((await sm('auth', 'login', 'super', '틀린비번', 'thegood', 'material')).status, 400, '비밀번호 확인');
    // 같은 쿠키로 일반 화면·다른 업체 주소는 로그인 안 된 것
    const raw = (h) => handleRpc({ body: { service: 'auth', method: 'me', args: [] }, headers: { cookie: sm.lastCookie.split(';')[0], host: 'test.local', ...h } });
    assert.equal((await raw({ 'x-vb-co': 'thegood' })).status, 401, '일반 화면 칸은 그대로');
    if (other) assert.equal((await raw({ 'x-vb-app': 'material', 'x-vb-co': other.code })).status, 401, '다른 업체 자재 화면 아님');
    // 운영자 일반 로그인(/admin)은 그대로
    assert.ok((await sup.ok('companies', 'list')).length > 0);
    // 세부 스위치 끄면 운영자만 막힘 (이미 로그인한 칸도)
    await sup.ok('companies', 'update', good.id, { features: { materialRequest: true, materialAppSuper: false } });
    assert.equal((await sm('materials', 'list', { state: 'open' })).status, 401, '로그인 칸도 막힘');
    assert.equal((await client({ 'x-vb-app': 'material', 'x-vb-co': 'thegood' })('auth', 'login', 'super', 'super-test-1234', 'thegood', 'material')).status, 403);
    await ad.ok('materials', 'list', { state: 'open' });
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('사진 드라이브 백업 (photoDrive): 관리자·기능 스위치, 구글·원드라이브 연결(열쇠 암호화·화면엔 안 보냄), 월별 ZIP 이어 올리기, 자동 6개월', async () => {
  const drive = await import('../server/drive.js');
  const { driveCallback, driveCron } = await import('../server/handler.js');
  const pg = (await import('pg')).default;
  process.env.GOOGLE_DRIVE_CLIENT_ID = 'g-id';
  process.env.GOOGLE_DRIVE_CLIENT_SECRET = 'g-secret';
  delete process.env.ONEDRIVE_CLIENT_ID;
  // 가짜 구글·마이크로소프트 서버
  const calls = [];
  const uploads = [];
  let refreshN = 0;
  const reply = (status, body, headers = {}) => ({ ok: status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] || null }, json: async () => body });
  drive._setHttp(async (url, opt = {}) => {
    calls.push(url);
    if (url.includes('oauth2.googleapis.com/token') || url.includes('login.microsoftonline.com')) {
      const p = new URLSearchParams(opt.body);
      if (p.get('grant_type') === 'authorization_code') return p.get('code') === 'good' ? reply(200, { access_token: 'acc1', refresh_token: 'refresh-SECRET-1' }) : reply(400, { error: 'invalid_grant' });
      refreshN += 1;
      return reply(200, { access_token: `acc-r${refreshN}`, ...(url.includes('microsoft') ? { refresh_token: `ms-rotated-${refreshN}` } : {}) });
    }
    if (url.includes('userinfo')) return reply(200, { email: 'arte@example.com' });
    if (url.includes('graph.microsoft.com/v1.0/me') && !url.includes('/drive')) return reply(200, { userPrincipalName: 'arte@outlook.com' });
    if (url.startsWith('https://www.googleapis.com/drive/v3/files')) return reply(200, { id: `folder-${calls.length}` });
    if (url.includes('uploadType=resumable')) return reply(200, {}, { location: `https://upload.example/session-${calls.length}` });
    if (url.startsWith('https://upload.example/')) {
      uploads.push({ meta: null, body: Buffer.from(opt.body) });
      return reply(200, { id: 'file' });
    }
    if (url.includes('createUploadSession')) return reply(200, { uploadUrl: `https://ms-upload.example/${decodeURIComponent(url.split('approot:/')[1])}` });
    if (url.startsWith('https://ms-upload.example/')) {
      uploads.push({ path: decodeURIComponent(url.slice('https://ms-upload.example/'.length)), body: Buffer.from(opt.body), range: opt.headers['Content-Range'] });
      return reply(201, {});
    }
    return reply(404, {});
  });
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const mgr = client();
  await mgr.ok('auth', 'login', 'manager', 'manager1234');
  try {
    assert.equal((await admin('photoDrive', 'status')).status, 403, '기능 꺼짐');
    await sup.ok('companies', 'update', good.id, { features: { photoDrive: true } });
    assert.equal((await mgr('photoDrive', 'status')).status, 403, '관리자만');
    let st = await admin.ok('photoDrive', 'status');
    assert.equal(st.available, true);
    assert.equal(st.connected, false);
    assert.deepEqual(st.providers.map((p) => [p.key, p.configured]), [['google', true], ['onedrive', false]]);
    assert.equal((await admin('photoDrive', 'connect', 'onedrive')).status, 400, '설정 없는 드라이브');
    assert.equal((await admin('photoDrive', 'start', { from: '2026-01-01', to: '2026-06-30' })).status, 400, '연결 전');

    // 연결: 주소 → 돌아옴 (code=good)
    const { url } = await admin.ok('photoDrive', 'connect', 'google');
    const u = new URL(url);
    assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(u.searchParams.get('redirect_uri'), 'http://test.local/api/drive-callback');
    assert.ok(u.searchParams.get('scope').includes('drive.file'), '좁은 권한');
    const state = u.searchParams.get('state');
    assert.match(await driveCallback({ state: state + 'x', code: 'good' }), /drive=fail/, '바꾼 state 거부');
    assert.match(await driveCallback({ state, code: 'bad' }), /^\/thegood\/settings\/drive\?drive=fail/, '열쇠 못 받으면 실패');
    assert.match(await driveCallback({ state, code: 'good' }), /^\/thegood\/settings\/drive\?drive=ok/);
    st = await admin.ok('photoDrive', 'status');
    assert.equal(st.connected, true);
    assert.equal(st.account, 'arte@example.com');
    assert.ok(!JSON.stringify(st).includes('refresh-SECRET'), '열쇠는 화면으로 안 감');
    const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
    await db.connect();
    const row = (await db.query('SELECT data FROM drive_links WHERE company_id = $1', [good.id])).rows[0].data;
    assert.ok(!JSON.stringify(row).includes('refresh-SECRET'), 'DB 에도 암호화해서만');
    assert.equal(drive.unseal(row.tokenEnc).refresh, 'refresh-SECRET-1');
    assert.ok(!JSON.stringify(await admin.ok('auth', 'me')).includes('tokenEnc'), '업체 정보에도 없음');

    // 사진: 2026-03 두 회차, 2026-04 한 회차, 기간 밖 하나
    const img = (t) => 'data:image/jpeg;base64,' + Buffer.from(`drive-photo-${t}-`.repeat(20)).toString('base64');
    const c1 = await admin.ok('contracts', 'create', { ...base, customerName: '드라이브고객', customerPhone: '010-4545-1212', schedules: [{ date: '2026-03-05', time: '09:00' }, { date: '2026-04-02', time: '09:00' }] });
    const c2 = await admin.ok('contracts', 'create', { ...base, customerName: '드라이브둘', customerPhone: '010-4545-3434', schedules: [{ date: '2026-03-20', time: '09:00' }, { date: '2026-08-01', time: '09:00' }] });
    await admin.ok('contracts', 'addStepPhotos', c1.id, 0, [img(1), img(2)]);
    await admin.ok('contracts', 'addStepPhotos', c1.id, 1, [img(3)]);
    await admin.ok('contracts', 'addStepPhotos', c2.id, 0, [img(4)]);
    await admin.ok('contracts', 'addStepPhotos', c2.id, 1, [img(5)]);

    st = await admin.ok('photoDrive', 'start', { from: '2026-03-01', to: '2026-04-30' });
    assert.equal(st.job.status, 'running');
    assert.ok(st.job.total >= 3);
    st = await admin.ok('photoDrive', 'step');
    assert.equal(st.job, null, '끝남');
    assert.equal(st.runs[0].files, 2, '3월·4월 ZIP 두 개');
    assert.ok(st.runs[0].photos >= 4);
    assert.equal(uploads.length, 2);
    // ZIP 안: 계약·회차 폴더 / 사진 — 이름 확인
    const names = (buf) => {
      const out = [];
      let at = buf.readUInt32LE(buf.length - 6);
      const n = buf.readUInt16LE(buf.length - 12);
      for (let i = 0; i < n; i++) {
        const len = buf.readUInt16LE(at + 28);
        out.push(buf.subarray(at + 46, at + 46 + len).toString('utf8'));
        at += 46 + len;
      }
      return out;
    };
    const march = names(uploads[0].body);
    assert.ok(march.some((x) => x.startsWith('2026-03-05_드라이브고객') && x.includes('_1차/001.jpg')), march.join(','));
    assert.ok(march.some((x) => x.startsWith('2026-03-20_드라이브둘')));
    assert.ok(!march.some((x) => x.includes('2026-08')), '기간 밖 제외');
    assert.ok(names(uploads[1].body).every((x) => x.startsWith('2026-04-02')));
    // 사진 내용 그대로 (압축 없이)
    assert.ok(uploads[0].body.includes(Buffer.from('drive-photo-1-drive-photo-1-')));

    // 자동: 7월이면 1~6월, 한 번 하면 다시 안 함
    await driveCron(30000); // 오늘 날짜 기준 (도는지만)
    const auto1 = await drive.runDue({ ms: 30000, todayKey: '2026-07-01' });
    assert.ok(auto1.some((d) => d.id === good.id && d.left === 0));
    st = await admin.ok('photoDrive', 'status');
    assert.equal(st.runs[0].from, '2026-01-01');
    assert.equal(st.runs[0].auto, true);
    const before = st.runs.length;
    await drive.runDue({ ms: 30000, todayKey: '2026-07-02' });
    assert.equal((await admin.ok('photoDrive', 'status')).runs.length, before, '같은 반년은 한 번만');

    // 실패 3번이면 멈춤 → 다시 시도
    drive._setHttp(async () => reply(500, {}));
    await admin.ok('photoDrive', 'start', { from: '2026-03-01', to: '2026-03-31' });
    for (let i = 0; i < 3; i++) st = await admin.ok('photoDrive', 'step');
    assert.equal(st.job.status, 'error');
    assert.ok(st.job.error);
    assert.equal(st.job.left, st.job.total, '올리기에 실패한 회차는 목록에 남음 (다시 시도 때 그 회차부터)');
    st = await admin.ok('photoDrive', 'cancel');
    assert.equal(st.job, null);

    // 원드라이브로 바꿔 연결 (열쇠가 바뀌면 새로 저장)
    process.env.ONEDRIVE_CLIENT_ID = 'm-id';
    process.env.ONEDRIVE_CLIENT_SECRET = 'm-secret';
    drive._setHttp(async (url2, opt) => {
      calls.push(url2);
      if (url2.includes('login.microsoftonline.com')) {
        const p = new URLSearchParams(opt.body);
        if (p.get('grant_type') === 'authorization_code') return reply(200, { access_token: 'm1', refresh_token: 'ms-first' });
        return reply(200, { access_token: 'm2', refresh_token: 'ms-rotated' });
      }
      if (url2.includes('graph.microsoft.com/v1.0/me') && !url2.includes('/drive')) return reply(200, { userPrincipalName: 'arte@outlook.com' });
      if (url2.includes('createUploadSession')) return reply(200, { uploadUrl: `https://ms-upload.example/${decodeURIComponent(url2.split('approot:/')[1].split(':/createUploadSession')[0])}` });
      if (url2.startsWith('https://ms-upload.example/')) {
        uploads.push({ path: decodeURIComponent(url2.slice('https://ms-upload.example/'.length)), body: Buffer.from(opt.body), range: opt.headers['Content-Range'] });
        return reply(201, {});
      }
      return reply(404, {});
    });
    const ms = new URL((await admin.ok('photoDrive', 'connect', 'onedrive')).url);
    assert.ok(ms.searchParams.get('scope').includes('Files.ReadWrite.AppFolder'));
    assert.match(await driveCallback({ state: ms.searchParams.get('state'), code: 'x' }), /drive=ok/);
    st = await admin.ok('photoDrive', 'status');
    assert.equal(st.provider, 'onedrive');
    assert.equal(st.account, 'arte@outlook.com');
    assert.ok(st.runs.length >= 2, '기록은 남음');
    uploads.length = 0;
    await admin.ok('photoDrive', 'start', { from: '2026-04-01', to: '2026-04-30' });
    st = await admin.ok('photoDrive', 'step');
    assert.equal(st.job, null);
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].path, 'VerityBase 사진 백업/2026-04-01~2026-04-30/2026-04 시공사진 (1).zip');
    assert.match(uploads[0].range, /^bytes 0-\d+\/\d+$/);
    const row2 = (await db.query('SELECT data FROM drive_links WHERE company_id = $1', [good.id])).rows[0].data;
    assert.equal(drive.unseal(row2.tokenEnc).refresh, 'ms-rotated', '바뀐 열쇠 저장');
    await db.end();

    // 서버에서 정리 (photoDriveClean): 드라이브에 올라간 사진만, 시공일이 N개월 지난 것만
    assert.equal((await admin('photoDrive', 'cleanSummary', 3)).status, 403, '정리 기능은 따로 켬');
    await sup.ok('companies', 'update', good.id, { features: { photoDrive: true, photoDriveClean: true } });
    assert.equal((await mgr('photoDrive', 'cleanSummary', 3)).status, 403, '관리자만');
    assert.equal((await admin('photoDrive', 'cleanSummary', 2)).status, 400, '고를 수 있는 개월만');
    st = await admin.ok('photoDrive', 'status');
    const backed0 = st.backedPhotos; // 다른 시험의 1~6월 사진도 자동 백업에 들어감
    assert.ok(backed0 >= 4, '드라이브에 올라간 사진 (이 시험: 3월 3장 + 4월 1장)');
    await admin.ok('contracts', 'addStepPhotos', c1.id, 0, [img(6)]); // 올린 뒤에 새로 붙인 사진
    const { cleanCutoff } = await import('../frontend/src/api/photoDrive.js');
    assert.equal(cleanCutoff(3, '2026-12-21'), '2026-09-21');
    assert.equal(cleanCutoff(1, '2026-03-31'), '2026-02-28', '달 끝 날짜');
    assert.equal(cleanCutoff(12, '2026-07-01'), '2025-07-01');
    let sm = await admin.ok('photoDrive', 'cleanSummary', 3);
    const mine = (list) => list.filter((x) => x.id === c1.id || x.id === c2.id);
    assert.deepEqual(mine(sm.contracts).map((x) => [x.id, x.steps.map((t) => [t.stepIndex, t.photoCount])]), [[c1.id, [[0, 2], [1, 1]]], [c2.id, [[0, 1]]]]);
    assert.ok(!sm.contracts.some((x) => x.steps.some((t) => t.date === '2026-08-01')), '드라이브에 안 올라간 회차는 대상 아님');
    assert.equal((await admin('photoDrive', 'clean', [1, 2, 3, 4, 5, 6], 3)).status, 400, '5건씩');
    const cr = await admin.ok('photoDrive', 'clean', [c1.id, c2.id], 3);
    assert.deepEqual(cr, { removed: 4, kept: 0 });
    const left = await admin.ok('contracts', 'stepPhotos', c1.id, 0);
    assert.equal(left.length, 1, '새로 붙인 사진은 남음');
    assert.ok(left[0].image.includes(Buffer.from('drive-photo-6-').toString('base64').slice(0, 12)));
    const d1 = await admin.ok('contracts', 'get', c1.id);
    assert.equal(d1.schedules[0].photoCount, 1);
    assert.equal(d1.schedules[1].photoCount, 0);
    assert.equal(d1.schedules[0].photosArchived.drive, true);
    assert.equal(d1.schedules[0].photosArchived.count, 2);
    assert.equal((await admin.ok('contracts', 'stepPhotos', c2.id, 1)).length, 1, '8월(안 올림) 사진은 그대로');
    assert.equal((await admin.ok('photoDrive', 'status')).backedPhotos, backed0 - 4, '지운 사진은 기록에서 빠짐');
    assert.equal(mine((await admin.ok('photoDrive', 'cleanSummary', 3)).contracts).length, 0, '다시 하면 대상 없음');

    // 연결 끊기 (기록은 남음), 관리자가 아니면 연결 마무리 안 됨
    st = await admin.ok('photoDrive', 'disconnect');
    assert.equal(st.connected, false);
    assert.ok(st.runs.length >= 3);
    const mgrState = drive.signState({ p: 'google', c: good.id, co: 'thegood', u: (await mgr.ok('auth', 'me')).user.id, r: 'http://test.local/api/drive-callback' });
    assert.match(await driveCallback({ state: mgrState, code: 'good' }), /drive=fail/, '관리자만 연결');
  } finally {
    drive._setHttp(null);
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('도면 3단계 (drawingEasy): 아이콘 각도 저장(기능 꺼지면 못 바꿈), 기사 도면 보기·설치 체크(본인 계약만, 도면을 고쳐도 체크 유지·확정 안 풀림)', async () => {
  const { FEATURES, hasFeature } = await import('../frontend/src/constants.js');
  assert.equal(FEATURES.find((x) => x.key === 'drawingEasy').on, false, '큰 기능은 기본 꺼짐');
  for (const k of ['drawingField', 'drawingRotate', 'drawingAlign']) {
    assert.equal(FEATURES.find((x) => x.key === k).parent, 'drawingEasy');
    assert.equal(hasFeature({ features: {} }, k), false, `${k}: 큰 기능이 꺼져 있으면 꺼짐`);
    assert.equal(hasFeature({ features: { drawingEasy: true } }, k), true, `${k}: 큰 기능을 켜면 켜짐`);
  }
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const eng = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong');
  const gong = client();
  await gong.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  try {
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '설치체크고객', customerPhone: '010-4848-1212', schedules: [{ date: '2027-03-03', time: '09:00', engineerId: eng.id }] });
    const other = await admin.ok('contracts', 'create', { ...base, customerName: '남의계약', customerPhone: '010-4848-3434' });
    const img = 'data:image/png;base64,' + Buffer.from('field-plan').toString('base64');
    const icons = [
      { id: 'a', type: 'downlight', x: 10, y: 10, note: '현관', rot: 405 },
      { id: 'b', type: 'indirect', x: 50, y: 50, rot: -90, circuit: '거실 1' },
      { id: 'c', type: 'downlight', x: 80, y: 20 },
    ];
    // 기능 꺼짐: 각도는 저장 안 됨 (직접 조작 drawingDirect 도 각도를 바꾸므로 함께 끔)
    await sup.ok('companies', 'update', good.id, { features: { drawingDirect: false } });
    let dr = await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: img, w: 1000, h: 500, icons, shapes: [{ kind: 'text', x: 30, y: 30, text: '거실' }] });
    const id = dr.drawing?.id ?? dr.id;
    let list = await admin.ok('contracts', 'drawings', c.id);
    assert.ok(list[0].icons.every((ic) => !ic.rot), '기능 꺼지면 각도 없음');
    assert.equal((await gong('engineerApp', 'drawings', c.id)).status, 403, '기능 꺼지면 기사 도면 보기 막힘');

    await sup.ok('companies', 'update', good.id, { features: { drawingEasy: true } });
    await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: id, icons });
    list = await admin.ok('contracts', 'drawings', c.id);
    assert.deepEqual(list[0].icons.map((ic) => ic.rot ?? 0), [45, 270, 0], '각도는 0~359 로 정리');
    await admin.ok('contracts', 'confirmDrawing', c.id, id);

    // 기사: 본인 계약만, 내부 표시(회로)는 안 보냄
    assert.equal((await gong('engineerApp', 'drawings', other.id)).status, 403, '남의 계약');
    const view = (await gong.ok('engineerApp', 'contract', c.id)).contracts.find((x) => x.id === c.id);
    assert.equal(view.drawingCount, 1);
    assert.deepEqual(view.install, { done: 0, total: 3 });
    let fd = await gong.ok('engineerApp', 'drawings', c.id);
    assert.equal(fd.length, 1);
    assert.ok(fd[0].image.startsWith('data:image/png'));
    assert.deepEqual(fd[0].texts.map((t) => t.text), ['거실']);
    assert.ok(!JSON.stringify(fd).includes('거실 1'), '회로는 기사에게 안 보냄');
    assert.equal(fd[0].icons[0].rot, 45);

    // 설치 체크 → 사무실에서도 보임, 없는 아이콘은 무시
    assert.deepEqual(await gong.ok('engineerApp', 'checkInstall', c.id, id, ['a', 'b', 'zzz'], true), { done: 2, total: 3 });
    assert.deepEqual(await gong.ok('engineerApp', 'checkInstall', c.id, id, ['b'], false), { done: 1, total: 3 });
    assert.equal((await gong('engineerApp', 'checkInstall', other.id, id, ['a'], true)).status, 403);
    list = await admin.ok('contracts', 'drawings', c.id);
    assert.deepEqual(Object.keys(list[0].installed), ['a']);
    assert.equal(list[0].installed.a.by, eng.name);

    // 사무실이 도면을 고쳐 저장해도 체크는 남음 (내용이 같으면 확정도 그대로), 지운 아이콘은 셈에서 빠짐
    await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: id, icons: list[0].icons });
    list = await admin.ok('contracts', 'drawings', c.id);
    assert.ok(list[0].confirmedAt, '설치 체크는 확정을 풀지 않음');
    assert.deepEqual(Object.keys(list[0].installed), ['a']);
    await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: id, icons: list[0].icons.filter((ic) => ic.id !== 'c') });
    fd = await gong.ok('engineerApp', 'drawings', c.id);
    assert.deepEqual([fd[0].done, fd[0].total], [1, 2]);
    await gong.ok('engineerApp', 'checkInstall', c.id, id, ['b'], true);
    assert.deepEqual((await gong.ok('engineerApp', 'contract', c.id)).contracts.find((x) => x.id === c.id).install, { done: 2, total: 2 });

    // 기능을 끄면 새 각도는 못 넣고 있던 각도만 그대로
    await sup.ok('companies', 'update', good.id, { features: { drawingEasy: true, drawingRotate: false, drawingDirect: false } });
    list = await admin.ok('contracts', 'drawings', c.id);
    await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: id, icons: list[0].icons.map((ic) => ({ ...ic, rot: 90 })) });
    list = await admin.ok('contracts', 'drawings', c.id);
    assert.deepEqual(list[0].icons.map((ic) => ic.rot ?? 0), [45, 270]);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('연결 3가지: 설치 체크 → 정산 품목 완료(installSettle), 도면 수량 → 자재 요청 글(drawingMaterial), 고객 페이지 설치 진행(customerInstall)', async () => {
  const { FEATURES } = await import('../frontend/src/constants.js');
  assert.equal(FEATURES.find((x) => x.key === 'installSettle').parent, 'engineerSettle');
  assert.equal(FEATURES.find((x) => x.key === 'drawingMaterial').parent, 'materialRequest');
  assert.equal(FEATURES.find((x) => x.key === 'customerInstall').parent, 'drawingField');
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const eng = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong');
  const gong = client();
  await gong.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  try {
    const c = await admin.ok('contracts', 'create', {
      ...base,
      customerName: '연결고객',
      customerPhone: '010-5151-6262',
      lineItems: [
        { name: '다운라이트', detail: '3인치', qty: 2, unitPrice: 30000 },
        { name: '실링팬', qty: 1, unitPrice: 300000 },
        { name: '사진만 품목', qty: 1, unitPrice: 10000 },
      ],
      schedules: [{ date: '2027-04-04', time: '09:00', engineerId: eng.id }],
    });
    const img = 'data:image/png;base64,' + Buffer.from('link-plan').toString('base64');
    const icons = [
      { id: 'a', type: 'downlight', x: 10, y: 10, line: 0 },
      { id: 'b', type: 'downlight', x: 20, y: 10, line: 0 },
      { id: 'c', type: 'ceilingfan', x: 50, y: 50, line: 1 },
      { id: 'd', type: 'switch', x: 90, y: 90 },
    ];
    const dr = await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: img, w: 1000, h: 500, icons });
    const id = dr.drawing?.id ?? dr.id;

    // 기능 꺼짐: 자재 글 못 받음, 고객 페이지에 설치 진행 없음
    assert.equal((await admin('materials', 'drawingItems', c.id)).status, 403);
    const { token } = await admin.ok('contracts', 'customerLink', c.id);
    const cust = client();
    let cv = (await cust.ok('customerApp', 'linkLogin', token)).contracts.find((x) => x.id === c.id);
    assert.equal(cv.install, null);

    await sup.ok('companies', 'update', good.id, { features: { drawingEasy: true, engineerSettle: true, materialRequest: true } });

    // ② 도면 수량 → 자재 요청 글 (품목 줄 이름 + 상세, 안 이어진 아이콘은 종류 이름)
    const m = await admin.ok('materials', 'drawingItems', c.id);
    assert.equal(m.text, '다운라이트 3인치 × 2개\n실링팬 × 1개\n스위치 × 1개');
    assert.equal(m.count, 4);
    assert.deepEqual(await gong.ok('engineerApp', 'drawingMaterialItems', c.id), m, '기사도 같은 글');

    // ③ 고객 페이지 설치 진행
    cv = (await cust.ok('customerApp', 'linkLogin', token)).contracts.find((x) => x.id === c.id);
    assert.deepEqual(cv.install, { done: 0, total: 4 });

    // ① 설치 체크 → 정산 품목 완료 (줄의 아이콘을 모두 체크해야)
    let r = await gong.ok('engineerApp', 'checkInstall', c.id, id, ['a'], true);
    assert.equal(r.lineDone, 0, '한 줄의 아이콘이 다 체크되지 않으면 그대로');
    r = await gong.ok('engineerApp', 'checkInstall', c.id, id, ['b', 'c'], true);
    assert.equal(r.lineDone, 2);
    let lw = await gong.ok('engineerApp', 'lineWork', c.id);
    assert.deepEqual(lw.lines.map((l) => [l.done, !!l.install, l.count]), [[true, true, 0], [true, true, 0], [false, false, 0]], '아이콘 없는 품목은 사진으로만');
    cv = (await cust.ok('customerApp', 'linkLogin', token)).contracts.find((x) => x.id === c.id);
    assert.deepEqual(cv.install, { done: 3, total: 4 });

    // 체크를 풀면 설치로만 완료된 줄은 다시 미완료, 사진으로 완료된 줄은 그대로
    await gong.ok('engineerApp', 'addLinePhotos', c.id, lw.lines[1].key, ['data:image/png;base64,' + 'Q'.repeat(400)]);
    r = await gong.ok('engineerApp', 'checkInstall', c.id, id, ['a', 'c'], false);
    assert.equal(r.lineDone, 1);
    lw = await gong.ok('engineerApp', 'lineWork', c.id);
    assert.deepEqual(lw.lines.map((l) => [l.done, l.count]), [[false, 0], [true, 1], [false, 0]]);

    // 세부 스위치를 끄면 정산은 안 바뀜
    await sup.ok('companies', 'update', good.id, { features: { drawingEasy: true, engineerSettle: true, materialRequest: true, installSettle: false, customerInstall: false } });
    r = await gong.ok('engineerApp', 'checkInstall', c.id, id, ['a'], true);
    assert.equal(r.lineDone, undefined);
    assert.equal((await gong.ok('engineerApp', 'lineWork', c.id)).lines[0].done, false);
    cv = (await cust.ok('customerApp', 'linkLogin', token)).contracts.find((x) => x.id === c.id);
    assert.equal(cv.install, null);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('남은 5가지: 통계 기사 정산(statsSettle), 자재 발송 → 재고(materialStock), 고객 접근 기록(customerAccessLog), 입금 계좌(bankAccount), 스캔 여러 장(contractScanPages)', async () => {
  const { FEATURES, bankText } = await import('../frontend/src/constants.js');
  const f = (k) => FEATURES.find((x) => x.key === k);
  assert.deepEqual([f('statsSettle').parent, f('materialStock').parent, f('contractScanPages').parent], ['engineerSettle', 'materialRequest', 'contractScan']);
  assert.equal(f('customerAccessLog').on, false);
  assert.equal(f('bankAccount').on, false);
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const gongId = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong').id;
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  const day = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  try {
    // ① 통계 기사 정산: 정산 완료 금액을 정산한 날로
    assert.equal((await admin('reports', 'settleCosts', { from: day, to: day })).status, 403, '정산 기능 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { engineerSettle: true, materialRequest: true, stocks: true, purchases: true } });
    const p = await admin.ok('products', 'save', { name: '통계정산등', category: '줄눈', price: 10000, contractPrice: 7000 });
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '남은다섯', customerPhone: '010-6161-7272', lineItems: [{ productId: p.id, name: '통계정산등', qty: 3, unitPrice: 10000 }], schedules: [{ date: day, time: '09:00', engineerId: gongId }] });
    await eng.ok('engineerApp', 'addLinePhotos', c.id, '통계정산등#1', ['data:image/png;base64,' + 'S'.repeat(400)]);
    let costs = await admin.ok('reports', 'settleCosts', { from: day, to: day });
    const before = costs.reduce((n, x) => n + x.amount, 0);
    await admin.ok('settlements', 'confirm', c.id, gongId, { adjust: 1000 });
    costs = await admin.ok('reports', 'settleCosts', { from: day, to: day });
    assert.equal(costs.reduce((n, x) => n + x.amount, 0) - before, 22000, '7,000 × 3 + 추가 1,000');
    assert.ok(costs.some((x) => x.date === day && x.category === c.category), '정산한 날 · 계약 구분');
    assert.deepEqual(await admin.ok('reports', 'settleCosts', { from: '2020-01-01', to: '2020-01-31' }), []);

    // ② 자재 발송 → 재고: 발송 완료 때 고른 품목을 '사용'으로, 되돌리면 재고도 되돌림
    const item = await admin.ok('stocks', 'saveItem', { name: '발송시험 다운라이트', spec: '3인치', unit: '개', startQty: 10, startDate: '2026-01-01' });
    const items = await admin.ok('materials', 'stockItems');
    assert.equal(items.find((x) => x.id === item.id).qty, 10);
    const req = await admin.ok('materials', 'create', c.id, { items: '다운라이트 4개' });
    let up = await admin.ok('materials', 'update', c.id, req.id, { status: '발송 완료', stock: [{ stockId: item.id, qty: 4 }] });
    assert.deepEqual(up.stockUsed.map((u) => [u.stockId, u.qty]), [[item.id, 4]]);
    assert.ok(up.replies.some((x) => x.system && x.text.includes('재고에서 뺌')));
    let list = await admin.ok('stocks', 'list', {});
    assert.equal(list.find((x) => x.id === item.id).qty, 6);
    assert.ok(list.find((x) => x.id === item.id).moves.some((m) => m.type === '사용' && m.memo.includes('남은다섯')));
    up = await admin.ok('materials', 'update', c.id, req.id, { status: '준비 중' });
    assert.equal(up.stockUsed, undefined);
    assert.equal((await admin.ok('stocks', 'list', {})).find((x) => x.id === item.id).qty, 10, '되돌림');
    assert.equal((await admin('materials', 'update', c.id, req.id, { status: '발송 완료', stock: [{ stockId: 999999, qty: 1 }] })).status, 404);
    // 세부 스위치 끄면 재고는 안 바뀜
    await sup.ok('companies', 'update', good.id, { features: { engineerSettle: true, materialRequest: true, stocks: true, materialStock: false } });
    up = await admin.ok('materials', 'update', c.id, req.id, { status: '발송 완료', stock: [{ stockId: item.id, qty: 2 }] });
    assert.equal(up.stockUsed, undefined);
    assert.deepEqual(await admin.ok('materials', 'stockItems'), []);
    assert.equal((await admin.ok('stocks', 'list', {})).find((x) => x.id === item.id).qty, 10);

    // ③ 고객 접근 기록: 꺼져 있으면 기록 안 함, 켜면 링크·다시 열기, 30분 안 같은 방법은 한 번
    const { token } = await admin.ok('contracts', 'customerLink', c.id);
    const cust = client();
    let me = await cust.ok('customerApp', 'linkLogin', token);
    assert.equal(me.company.logVisits, false);
    assert.deepEqual(await cust.ok('customerApp', 'recordVisit', 'link'), { recorded: 0 });
    await sup.ok('companies', 'update', good.id, { features: { customerAccessLog: true, bankAccount: true }, bankName: '국민은행', bankAccount: '123-45-6789', bankHolder: '더좋은집' });
    me = await cust.ok('customerApp', 'linkLogin', token);
    assert.equal(me.company.logVisits, true);
    assert.equal((await cust.ok('customerApp', 'recordVisit', 'link')).recorded >= 1, true);
    assert.equal((await cust.ok('customerApp', 'recordVisit', 'link')).recorded, 0, '30분 안 같은 방법');
    await cust.ok('customerApp', 'recordVisit', 'open');
    const full = await admin.ok('contracts', 'get', c.id);
    assert.deepEqual(full.customerVisits.map((v) => v.via), ['link', 'open']);
    assert.equal((await client()('customerApp', 'recordVisit', 'link')).status, 401, '로그인 안 한 고객');
    assert.equal((await client()('customerApp', 'recordVisit', 'link', 'wrong-token')).status, 404, '틀린 링크 값');
    assert.equal((await client().ok('customerApp', 'recordVisit', 'link', token)).recorded, 0, '링크 값으로도 30분 안은 한 번');
    assert.ok(!(await admin.ok('contracts', 'list', {})).find((x) => x.id === c.id).customerVisits, '목록에는 안 실음');

    // ④ 입금 계좌: 업체 정보 → 고객 화면(잔금 있을 때)
    const co = (await sup.ok('companies', 'list')).find((x) => x.id === good.id);
    assert.deepEqual([co.bankName, co.bankAccount, co.bankHolder], ['국민은행', '123-45-6789', '더좋은집']);
    assert.equal(bankText(co), '국민은행 123-45-6789 (예금주 더좋은집)');
    assert.equal(bankText({ ...co, features: {} }), '', '기능 꺼지면 안 보임');
    me = await cust.ok('customerApp', 'me');
    assert.equal(me.contracts.find((x) => x.id === c.id).bank, '국민은행 123-45-6789 (예금주 더좋은집)');

    // ⑤ 스캔 여러 장: 3장까지, 세부 스위치 꺼지면 1장만
    process.env.OCR_FAKE = '1';
    await sup.ok('companies', 'update', good.id, { features: { contractScan: true } });
    const img = 'data:image/jpeg;base64,' + Buffer.from('page').toString('base64');
    assert.equal((await admin.ok('contracts', 'scanPaper', [img, img])).customerName, '스캔고객');
    assert.equal((await admin('contracts', 'scanPaper', [img, img, img, img])).status, 400, '4장은 안 됨');
    assert.equal((await admin('contracts', 'scanPaper', [img, 'data:text/plain;base64,AAAA'])).status, 400);
    await sup.ok('companies', 'update', good.id, { features: { contractScan: true, contractScanPages: false } });
    assert.equal((await admin('contracts', 'scanPaper', [img, img])).status, 403);
    assert.equal((await admin.ok('contracts', 'scanPaper', img)).customerName, '스캔고객', '1장은 그대로');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('타입 기본 도면 자동 넣기 (aptTypeAuto): 아파트 타입 기본 도면의 세부 스위치 — 큰 기능을 켜야 동작', async () => {
  const { FEATURES, hasFeature } = await import('../frontend/src/constants.js');
  const f = FEATURES.find((x) => x.key === 'aptTypeAuto');
  assert.ok(f && f.parent === 'aptTypePlans' && f.on === true);
  assert.equal(hasFeature({ features: {} }, 'aptTypeAuto'), false, '타입 기본 도면이 꺼져 있으면 꺼짐');
  assert.equal(hasFeature({ features: { aptTypePlans: true } }, 'aptTypeAuto'), true);
  assert.equal(hasFeature({ features: { aptTypePlans: true, aptTypeAuto: false } }, 'aptTypeAuto'), false, '업체별로 끌 수 있음');
});

test('사용법 안내 버튼 (helpGuide): 기본 켜짐, 업체별로 끄기, 화면마다 안내 글', async () => {
  const { FEATURES, hasFeature, parseFeatures } = await import('../frontend/src/constants.js');
  const f = FEATURES.find((x) => x.key === 'helpGuide');
  assert.ok(f && f.on === true, '기본 켜짐');
  assert.equal(hasFeature({ features: {} }, 'helpGuide'), true);
  assert.equal(hasFeature({ features: { helpGuide: false } }, 'helpGuide'), false, '운영자가 업체별로 끌 수 있음');
  assert.deepEqual(parseFeatures({ helpGuide: false }), { helpGuide: false });
});

test('계약 안에서 기사 정산 (settleInContract): 사진 없이 완료 기사 고르기·이 계약 도급가 → 정산 완료·잠금·취소, 권한·세부 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const gongId = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong').id;
  const p1 = await admin.ok('products', 'save', { name: '계약정산 다운라이트', category: '줄눈', price: 30000, contractPrice: 8000 });
  const c = await admin.ok('contracts', 'create', {
    ...base,
    customerName: '계약정산고객',
    customerPhone: '010-7373-1111',
    lineItems: [
      { productId: p1.id, name: '계약정산 다운라이트', qty: 5, unitPrice: 30000 },
      { name: '직접 품목', qty: 2, unitPrice: 10000 },
    ],
    schedules: [{ date: '2026-12-01', time: '09:00', assignType: 'engineer', engineerId: gongId }],
  });
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  try {
    assert.equal((await admin('settlements', 'ofContract', c.id)).status, 403, '큰 기능 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { engineerSettle: true, settleInContract: false } });
    assert.equal((await admin('settlements', 'ofContract', c.id)).status, 403, '세부 기능 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { engineerSettle: true } });
    let v = await admin.ok('settlements', 'ofContract', c.id);
    assert.deepEqual(v.lines.map((l) => [l.key, l.price, l.amount, l.engineerId]), [['계약정산 다운라이트#1', 8000, 40000, null], ['직접 품목#1', 0, 0, null]]);
    assert.ok(v.engineers.some((e) => e.id === gongId));
    // 사진 없이 사무실이 완료 기사 고르기 + 이 계약만 도급가
    v = await admin.ok('settlements', 'editLine', c.id, '계약정산 다운라이트#1', { engineerId: gongId });
    assert.equal(v.lines[0].manual, true);
    assert.equal(v.rows[0].state, '진행 중');
    v = await admin.ok('settlements', 'editLine', c.id, '직접 품목#1', { engineerId: gongId, price: 15000 });
    assert.deepEqual([v.lines[1].price, v.lines[1].custom, v.lines[1].amount], [15000, true, 30000]);
    assert.equal(v.rows[0].state, '정산 대기');
    assert.equal(v.rows[0].base, 70000, '40,000 + 15,000 × 2');
    assert.equal((await admin('settlements', 'editLine', c.id, '없는#1', { engineerId: gongId })).status, 404);
    assert.equal((await admin('settlements', 'editLine', c.id, '직접 품목#1', { price: -5 })).status, 400);
    // 기사 화면에도 완료로 + 계약에서 바꾼 도급가·사무실 처리 표시
    const lw = await eng.ok('engineerApp', 'lineWork', c.id);
    assert.deepEqual(lw.lines.map((l) => l.done), [true, true]);
    assert.deepEqual(lw.lines.map((l) => [l.price, l.amount, !!l.manual]), [[8000, 40000, true], [15000, 30000, true]], '기사 화면도 계약 도급가');
    const my = (await eng.ok('engineerApp', 'mySettlements', {})).find((x) => x.contractId === c.id);
    assert.equal(my.base, 70000, '기사 [정산] 탭도 같은 금액');
    // 그 자리에서 정산 완료 → 줄 잠금 → 취소하면 다시 고침
    await admin.ok('settlements', 'confirm', c.id, gongId, { adjust: -5000, memo: '자재 차감' });
    v = await admin.ok('settlements', 'ofContract', c.id);
    assert.equal(v.rows[0].amount, 65000);
    assert.equal(v.lines[0].settled, true);
    assert.equal((await admin('settlements', 'editLine', c.id, '직접 품목#1', { price: 1 })).status, 400, '정산 완료 줄은 잠김');
    await admin.ok('settlements', 'cancel', c.id, gongId);
    v = await admin.ok('settlements', 'editLine', c.id, '직접 품목#1', { price: null, engineerId: 0 });
    assert.deepEqual([v.lines[1].price, v.lines[1].custom, v.lines[1].engineerId], [0, false, null], '지우면 상품관리 값·미완료');
    const hist = (await admin.ok('contracts', 'get', c.id)).history || [];
    assert.ok(JSON.stringify(hist).includes('계약에서 고침'), '변경이력에 남음');
    // 권한: 정산 권한 없는 직원·기사는 막힘
    assert.equal((await eng('settlements', 'editLine', c.id, '직접 품목#1', { engineerId: gongId })).status, 403);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('계약 목록 보기 칸 고르기 (listColumns): 기본 켜짐, 업체별로 끄기', async () => {
  const { FEATURES, hasFeature, parseFeatures } = await import('../frontend/src/constants.js');
  const f = FEATURES.find((x) => x.key === 'listColumns');
  assert.ok(f && f.on === true, '기본 켜짐');
  assert.equal(hasFeature({ features: {} }, 'listColumns'), true);
  assert.equal(hasFeature({ features: { listColumns: false } }, 'listColumns'), false);
  assert.deepEqual(parseFeatures({ listColumns: false }), { listColumns: false });
});

test('자재 배송 상태 (materialShipping): 발송 완료 때 택배사·송장·도착 예정 → 기사 도착 확인·취소, 사무실 고치기, 발송 완료 되돌리면 지움, 권한·세부 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const gongId = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong').id;
  const c = await admin.ok('contracts', 'create', { ...base, customerName: '배송고객', customerPhone: '010-6565-1111', schedules: [{ date: '2026-12-20', time: '09:00', assignType: 'engineer', engineerId: gongId }] });
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  try {
    await sup.ok('companies', 'update', good.id, { features: { materialRequest: true, materialShipping: false } });
    const r = await eng.ok('engineerApp', 'requestMaterial', c.id, { items: '식탁등 2개' });
    assert.equal((await admin('materials', 'update', c.id, r.id, { status: '발송 완료', ship: { carrier: 'CJ대한통운' } })).status, 403, '세부 기능 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { materialRequest: true } });
    assert.equal((await admin('materials', 'update', c.id, r.id, { ship: { carrier: 'CJ대한통운' } })).status, 400, '발송 완료 전에는 배송 정보 불가');
    assert.equal((await eng('engineerApp', 'materialArrived', c.id, r.id)).status, 400, '발송 전 도착 확인 불가');
    let up = await admin.ok('materials', 'update', c.id, r.id, { status: '발송 완료', ship: { carrier: 'CJ대한통운', trackingNo: ' 1234 5678 ', eta: '2026-12-19' } });
    assert.deepEqual([up.ship.carrier, up.ship.trackingNo, up.ship.eta, up.ship.arrivedAt || ''], ['CJ대한통운', '1234 5678', '2026-12-19', '']);
    assert.ok(up.replies.some((x) => x.system && x.text.includes('송장 1234 5678')));
    // 기사 화면에 보이고, 기사가 도착 확인 → 사무실 새 표시
    let mine = (await eng.ok('engineerApp', 'materialRequests', { contractId: c.id }))[0];
    assert.equal(mine.ship.trackingNo, '1234 5678');
    up = await eng.ok('engineerApp', 'materialArrived', c.id, r.id);
    assert.ok(up.ship.arrivedAt);
    assert.equal(up.ship.arrivedBy, '공두환');
    assert.equal(up.officeNew, true);
    up = await eng.ok('engineerApp', 'materialArrived', c.id, r.id, false);
    assert.equal(up.ship.arrivedAt, '', '도착 확인 취소');
    // 사무실이 배송 정보 고치기·도착 확인
    up = await admin.ok('materials', 'update', c.id, r.id, { ship: { carrier: '한진택배', trackingNo: '999', eta: 'x' } });
    assert.deepEqual([up.ship.carrier, up.ship.trackingNo, up.ship.eta], ['한진택배', '999', ''], '잘못된 날짜는 비움');
    up = await admin.ok('materials', 'update', c.id, r.id, { arrived: true });
    assert.ok(up.ship.arrivedAt);
    // 발송 완료에서 되돌리면 배송 정보도 지움
    up = await admin.ok('materials', 'update', c.id, r.id, { status: '준비 중' });
    assert.equal(up.ship, undefined);
    // 권한: 처리 권한 없는 직원은 배송 정보 못 넣음
    await admin.ok('materials', 'update', c.id, r.id, { status: '발송 완료' });
    await admin.ok('users', 'create', { loginId: 'shipview', password: 'ship12345', name: '보기실장2', permissions: ['contract.view'] });
    const viewer = client();
    await viewer.ok('auth', 'login', 'shipview', 'ship12345');
    assert.equal((await viewer('materials', 'update', c.id, r.id, { ship: { carrier: '화물' } })).status, 403);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('쉬운 로그인 (easyLogin): 어느 주소로도 로그인, 직원·기사 초대 링크로 비밀번호 정하기, 링크 값 숨김·한 번만·만료, 권한·스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const { FEATURES } = await import('../frontend/src/constants.js');
  assert.equal(FEATURES.find((x) => x.key === 'easyLogin')?.on, false, '기본 꺼짐 (업체 전용 — 로그인 화면을 따로 쓰는 업체는 그대로)');
  try {
    assert.equal((await client({ 'x-vb-app': 'engineer' })('auth', 'login', 'admin', 'admin1234', 'thegood', 'engineer')).status, 400, '꺼져 있으면 주소별 로그인 그대로');
    await sup.ok('companies', 'update', good.id, { features: { easyLogin: true } });
    // 주소 하나로: 기사 아이디를 일반 주소로, 직원 아이디를 기사 주소로 넣어도 로그인
    const e1 = client();
    assert.equal((await e1.ok('auth', 'login', 'gong', 'gong1234', 'thegood', 'staff')).user.role, 'ENGINEER');
    const a2 = client({ 'x-vb-app': 'engineer' });
    assert.equal((await a2.ok('auth', 'login', 'admin', 'admin1234', 'thegood', 'engineer')).user.role, 'ADMIN');
    assert.equal((await client()('auth', 'login', 'gong', 'wrong', 'thegood', 'staff')).status, 400, '틀린 비밀번호는 그대로 막힘');
    assert.equal((await companiesPublic()).easyLogin, true);
    // 직원: 비밀번호 없이 만들기 → 초대 링크
    const m = await admin.ok('users', 'create', { loginId: 'invitee1', name: '초대실장', permissions: ['contract.view'] });
    const inv = await admin.ok('users', 'invite', m.id);
    assert.ok(inv.token.length >= 16);
    assert.equal(inv.app, 'staff');
    const listed = (await admin.ok('users', 'list')).find((u) => u.id === m.id);
    assert.ok(listed.invitedAt && !listed.invite, '목록에는 링크 값 대신 보낸 때만');
    const anon = client();
    const info = await anon.ok('auth', 'inviteInfo', inv.token);
    assert.deepEqual([info.companyCode, info.name, info.loginId, info.needLoginId, info.app], ['thegood', '초대실장', 'invitee1', false, 'staff']);
    assert.equal((await anon('auth', 'acceptInvite', inv.token, { password: '12' })).status, 400, '비밀번호 규칙');
    const me = await anon.ok('auth', 'acceptInvite', inv.token, { password: 'newpw1234' });
    assert.equal(me.user.name, '초대실장');
    assert.equal((await client()('auth', 'inviteInfo', inv.token)).status, 404, '한 번 쓰면 끝');
    await client().ok('auth', 'login', 'invitee1', 'newpw1234', 'thegood');
    // 기사: 아이디 없이 등록 → 초대에서 아이디도 정함
    const eng = await admin.ok('engineers', 'save', { name: '초대기사', phone: '010-5151-2323', categories: [] });
    const ei = await admin.ok('engineers', 'invite', eng.id);
    assert.equal(ei.app, 'engineer');
    const engRow = (await admin.ok('engineers', 'list')).find((x) => x.id === eng.id);
    assert.ok(engRow.invitedAt && !engRow.invite, '기사 목록에도 링크 값 없음');
    const einfo = await client().ok('auth', 'inviteInfo', ei.token);
    assert.equal(einfo.needLoginId, true);
    assert.equal((await client()('auth', 'acceptInvite', ei.token, { loginId: 'gong', password: 'abcd1234' })).status, 400, '이미 쓰는 아이디');
    const ec = client({ 'x-vb-app': 'engineer' });
    assert.equal((await ec.ok('auth', 'acceptInvite', ei.token, { loginId: 'newgong', password: 'abcd1234' })).user.role, 'ENGINEER');
    await client({ 'x-vb-app': 'engineer' }).ok('auth', 'login', 'newgong', 'abcd1234', 'thegood', 'engineer');
    // 새 링크를 만들면 예전 링크는 못 씀, 7일 지나면 만료
    const old = await admin.ok('users', 'invite', m.id);
    const fresh = await admin.ok('users', 'invite', m.id);
    assert.equal((await client()('auth', 'inviteInfo', old.token)).status, 404);
    await client().ok('auth', 'inviteInfo', fresh.token);
    // 권한: 실장·기사는 초대 못 만듦
    const mgr = client();
    await mgr.ok('auth', 'login', 'invitee1', 'newpw1234', 'thegood');
    assert.equal((await mgr('users', 'invite', m.id)).status, 403);
    assert.equal((await mgr('engineers', 'invite', eng.id)).status, 403);
    // 스위치 끄면: 초대·링크 막힘, 비밀번호 없이 계정 못 만듦, 주소별 로그인은 예전처럼
    await sup.ok('companies', 'update', good.id, { features: { easyLogin: false } });
    assert.equal((await client()('auth', 'inviteInfo', fresh.token)).status, 404);
    assert.equal((await admin('users', 'invite', m.id)).status, 403);
    assert.equal((await admin('users', 'create', { loginId: 'nopw2', name: '비번없음' })).status, 400);
    assert.equal((await client({ 'x-vb-app': 'engineer' })('auth', 'login', 'admin', 'admin1234', 'thegood', 'engineer')).status, 400);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
  async function companiesPublic() {
    return client().ok('companies', 'publicInfo', 'thegood');
  }
});

test('도면 PPT식 직접 조작 (drawingDirect): 아이콘 크기 배율 저장·정리(0.4~4), 자유 각도, 기사 도면에도, 기능 끄면 크기 못 바꿈', async () => {
  const { FEATURES } = await import('../frontend/src/constants.js');
  assert.equal(FEATURES.find((x) => x.key === 'drawingDirect')?.on, true, '기본 켜짐 (도면 기능이 켜진 업체)');
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const eng = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong');
  const gong = client();
  await gong.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  try {
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingEasy: true, drawingField: true } });
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '직접조작고객', customerPhone: '010-4949-1212', schedules: [{ date: '2027-03-04', time: '09:00', engineerId: eng.id }] });
    const img = 'data:image/png;base64,' + Buffer.from('direct-plan').toString('base64');
    const icons = [
      { id: 'a', type: 'downlight', x: 10, y: 10, scale: 1.5, rot: 37 },
      { id: 'b', type: 'indirect', x: 50, y: 50, scale: 9 },
      { id: 'c', type: 'spot', x: 60, y: 60, scale: 0.1 },
      { id: 'd', type: 'spot', x: 70, y: 70, scale: 1 },
    ];
    const dr = await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: img, w: 1000, h: 500, icons });
    let list = await admin.ok('contracts', 'drawings', c.id);
    assert.deepEqual(list[0].icons.map((ic) => ic.scale ?? 1), [1.5, 4, 0.4, 1], '배율은 0.4~4, 1 이면 안 남김');
    assert.equal(list[0].icons[0].rot, 37, '자유 각도');
    const fd = await gong.ok('engineerApp', 'drawings', c.id);
    assert.equal(fd[0].icons[0].scale, 1.5, '기사 도면에도 크기');
    // 끄면 새 배율은 못 넣고 있던 것만 그대로
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingEasy: true, drawingField: true, drawingDirect: false } });
    await admin.ok('contracts', 'saveDrawing', c.id, { drawingId: dr.id ?? list[0].id, icons: list[0].icons.map((ic) => ({ ...ic, scale: 2 })) });
    list = await admin.ok('contracts', 'drawings', c.id);
    assert.deepEqual(list[0].icons.map((ic) => ic.scale ?? 1), [1.5, 4, 0.4, 1]);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('고객 도면 보기: 사무실 도면과 같은 아이콘 각도·크기 (customerApp.drawings 에 rot·scale)', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  try {
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingEasy: true } });
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '고객도면각도', customerPhone: '010-6262-1313', lineItems: [{ name: '실링팬', qty: 1, unitPrice: 100000 }] });
    const img = 'data:image/png;base64,' + Buffer.from('cust-plan').toString('base64');
    const dr = await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: img, w: 1000, h: 500, icons: [{ id: 'a', type: 'ceilingfan', x: 50, y: 50, rot: 30, scale: 1.5, note: '사무실 메모' }] });
    await admin.ok('contracts', 'confirmDrawing', c.id, dr.drawing?.id ?? dr.id, true);
    const link = await admin.ok('contracts', 'customerLink', c.id);
    const cust = client();
    const me = await cust.ok('customerApp', 'linkLogin', link.token);
    const cid = (me.contracts || []).find((x) => x.customerName === '고객도면각도')?.id ?? c.id;
    const v = await cust.ok('customerApp', 'drawings', cid);
    const ic = v.drawings[0].icons[0];
    assert.deepEqual([ic.rot, ic.scale, ic.note], [30, 1.5, undefined], '각도·크기는 보이고 사무실 메모는 숨김');
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('도면 아이콘 정보 (drawingInfo): 설정에서 설명·예시 사진 → 직원·기사·고객이 봄, 고객은 자기 도면에 있는 종류만, 권한·기능 스위치', async () => {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const eng = client();
  await eng.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  const png = (t) => 'data:image/png;base64,' + Buffer.from(t).toString('base64');
  try {
    await sup.ok('companies', 'update', good.id, { features: { drawings: false } });
    assert.equal((await admin('drawingInfo', 'list')).status, 403, '도면 기능이 꺼지면 막힘');
    await sup.ok('companies', 'update', good.id, { features: { drawings: true } });
    let m = await admin.ok('drawingInfo', 'save', 'downlight', { label: '3인치 다운라이트', desc: '4000K · 타공 75mm' });
    assert.equal(m.downlight.desc, '4000K · 타공 75mm');
    m = await admin.ok('drawingInfo', 'setPhoto', 'downlight', png('dl-photo'));
    assert.equal(m.downlight.photo, true);
    assert.equal(m.downlight.label, '3인치 다운라이트', '사진을 바꿔도 설명은 그대로');
    await admin.ok('drawingInfo', 'setPhoto', 'pendant', png('pd-photo'));
    assert.equal((await admin('drawingInfo', 'save', 'rocket', { desc: 'x' })).status, 400, '없는 종류');
    assert.equal((await admin('drawingInfo', 'setPhoto', 'downlight', 'data:text/html;base64,AAAA')).status, 400, '사진만');
    // 기사: 보기만
    assert.equal((await eng.ok('drawingInfo', 'list')).downlight.label, '3인치 다운라이트');
    assert.equal(await eng.ok('drawingInfo', 'photo', 'downlight'), png('dl-photo'));
    assert.equal((await eng('drawingInfo', 'save', 'downlight', { desc: 'x' })).status, 403);
    // 고객: 자기 확정 도면에 있는 종류만
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '아이콘정보고객', customerPhone: '010-6363-1414' });
    const dr = await admin.ok('contracts', 'saveDrawing', c.id, { name: '거실', image: png('info-plan'), w: 1000, h: 500, icons: [{ id: 'a', type: 'downlight', x: 50, y: 50 }] });
    await admin.ok('contracts', 'confirmDrawing', c.id, dr.drawing?.id ?? dr.id, true);
    const link = await admin.ok('contracts', 'customerLink', c.id);
    const cust = client();
    await cust.ok('customerApp', 'linkLogin', link.token);
    const v = await cust.ok('customerApp', 'drawings', c.id);
    assert.deepEqual(v.info, { downlight: { label: '3인치 다운라이트', desc: '4000K · 타공 75mm', photo: true } });
    assert.equal(await cust.ok('customerApp', 'drawingInfoPhoto', c.id, 'downlight'), png('dl-photo'));
    assert.equal((await cust('customerApp', 'drawingInfoPhoto', c.id, 'pendant')).status, 404, '도면에 없는 종류');
    assert.equal((await client()('customerApp', 'drawingInfoPhoto', c.id, 'downlight')).status, 401, '로그인 안 한 사람');
    // 사진 지우기 · 기능 끄기
    m = await admin.ok('drawingInfo', 'setPhoto', 'downlight', '');
    assert.equal(m.downlight.photo, false);
    assert.equal(await admin.ok('drawingInfo', 'photo', 'downlight'), '');
    assert.equal(await admin.ok('drawingInfo', 'photo', 'pendant'), png('pd-photo'), '다른 종류 사진은 그대로');
    await sup.ok('companies', 'update', good.id, { features: { drawings: true, drawingInfo: false } });
    assert.equal((await admin('drawingInfo', 'list')).status, 403);
    assert.deepEqual((await cust.ok('customerApp', 'drawings', c.id)).info, {});
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

test('알림톡 문구·버튼 주소: 더좋은집은 승인받은 그대로, 다른 업체는 업체 이름·업체 주소', async () => {
  const { ALIMTALK_TEMPLATES, alimtalkTemplates, buildAlimtalk } = await import('../frontend/src/utils/alimtalk.js');
  assert.deepEqual(alimtalkTemplates({ code: 'thegood', name: '더좋은집' }, 'https://x.test'), ALIMTALK_TEMPLATES);
  const t = alimtalkTemplates({ code: 'arte', name: '아르떼' }, 'https://x.test/');
  assert.equal(t.기사배정_기사.subtitle, '아르떼');
  assert.equal(t.기사배정_기사.buttons[0].url, 'https://x.test/arte/m');
  assert.equal(t.계약완료.buttons[0].url, 'https://x.test/arte/c/?q=#{ecode}');
  assert.equal(t.서명요청.buttons[0].url, 'https://x.test/e/?q=#{ecode}');
  assert.ok(!/thegood|veritybase|좋은집/.test(JSON.stringify(t)), '다른 업체 이름·주소가 남지 않음');
  const m = buildAlimtalk('계약완료', { contract: { customerName: '홍길동' }, customerToken: 'tok1' }, { code: 'arte', name: '아르떼' }, 'https://x.test');
  assert.equal(m.buttons[0].url, 'https://x.test/arte/c/?q=tok1');
});

test('틀린 고객 링크 안내: 링크로만 들어오는 업체는 새 링크 요청, 아니면 이름·번호 로그인', async () => {
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  try {
    const a = await client()('customerApp', 'linkLogin', 'wrong-token', 'thegood');
    assert.equal(a.status, 404);
    assert.match(JSON.stringify(a), /이름과 휴대폰번호/);
    await sup.ok('companies', 'update', good.id, { features: { customerLinkOnly: true } });
    const b = await client()('customerApp', 'linkLogin', 'wrong-token', 'thegood');
    assert.equal(b.status, 404);
    assert.match(JSON.stringify(b), /업체에 새 링크를 요청/);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
});

// ---------------- 5가지: 시간 겹침 · 서명 당시 계약서 · 기사 제품 사양 · 설명용 사진 백업 · 작은 미리보기 ----------------
async function fiveSetup() {
  const admin = client();
  await admin.ok('auth', 'login', 'admin', 'admin1234');
  const sup = client();
  await sup.ok('auth', 'login', 'super', 'super-test-1234');
  const good = (await sup.ok('companies', 'list')).find((x) => x.code === 'thegood');
  const gong = client();
  await gong.ok('auth', 'login', 'gong', 'gong1234', '', 'engineer');
  const eng = (await admin.ok('engineers', 'list')).find((e) => e.loginId === 'gong');
  return { admin, sup, good, gong, eng, set: (features) => sup.ok('companies', 'update', good.id, { features }) };
}

test('시간 겹침 알림 (overlapWarn): 같은 기사 1시간 안이면 알려 줌, 1시간 뒤·같은 집·안 바뀐 일정은 아님, 팀과 팀원도 겹침, 스위치', async () => {
  const { admin, eng, set } = await fiveSetup();
  try {
    const at = (time, more = {}) => ({ date: '2028-05-10', time, engineerId: eng.id, ...more });
    const a = await admin.ok('contracts', 'create', { ...base, customerName: '겹침가', customerPhone: '010-7171-0001', dong: '101', ho: '1', schedules: [at('09:00')] });
    const ask = (schedules, more = {}) => admin.ok('schedules', 'overlaps', { customerPhone: '010-7171-0002', schedules, ...more });
    const hit = await ask([at('09:30')]);
    assert.equal(hit.length, 1);
    assert.match(hit[0].place, /겹침가/);
    assert.equal(hit[0].time, '09:00');
    assert.equal((await ask([at('10:00')])).length, 0, '1시간 뒤는 괜찮음');
    assert.equal((await ask([at('')])).length, 0, '시간을 안 정하면 묻지 않음');
    assert.equal((await ask([at('09:30', { date: '2028-05-11' })])).length, 0, '다른 날');
    assert.equal((await ask([at('09:00')], { customerPhone: '010-7171-0001', aptName: base.aptName, dong: '101', ho: '1' })).length, 0, '같은 집의 다른 시공');
    const b = await admin.ok('contracts', 'create', { ...base, customerName: '겹침나', customerPhone: '010-7171-0003', schedules: [at('09:30')] });
    assert.equal((await ask([at('09:30')], { contractId: b.id })).length, 0, '안 바뀐 일정은 다시 묻지 않음');
    assert.equal((await ask([null, at('09:10')], { contractId: b.id }))[0].stepIndex, 1, '바꾸는 회차만 (앞은 비움)');
    if (eng.teamId) assert.ok((await ask([{ date: '2028-05-10', time: '09:00', assignType: 'team', teamId: eng.teamId }])).length >= 1, '기사가 속한 팀 배정도 겹침');
    assert.ok(a.id);
    await set({ overlapWarn: false });
    assert.equal((await admin('schedules', 'overlaps', { schedules: [] })).status, 403);
  } finally {
    await set({});
  }
});

test('서명 당시 계약서 (signSnapshot): 서명 뒤 계약을 고쳐도 그대로, 다시 서명하면 쌓임, 고객에게 내부 자료 안 감, 스위치', async () => {
  const { admin, set } = await fiveSetup();
  try {
    const item = (unitPrice) => [{ name: '스냅품목', qty: 1, unitPrice }];
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '보관고객', customerPhone: '010-7272-0001', memo: '내부메모', lineItems: item(1000000) });
    const img = `data:image/png;base64,${'B'.repeat(3000)}`;
    const sign = async () => {
      const { token } = await admin.ok('contracts', 'requestSign', c.id);
      const anon = client();
      const v = await anon.ok('esign', 'getByToken', token);
      for (const k of ['settlePrices', 'settles', 'customerToken', 'customerVisits', 'lineDone']) assert.equal(v.contract[k], undefined, `${k}: 고객에게 안 보냄`);
      await anon.ok('esign', 'sign', token, { signerName: '보관고객', signature: img, agreed: true });
    };
    await sign();
    let list = await admin.ok('contracts', 'signSnapshots', c.id);
    assert.equal(list.length, 1);
    const [s] = list;
    assert.equal(s.signerName, '보관고객');
    assert.equal(s.contracts[0].lineItems[0].name, '스냅품목');
    assert.equal(s.contracts[0].esign.signature, img);
    assert.equal(s.contracts[0].memo, undefined, '사무실 메모는 안 남김');
    assert.equal(s.contracts[0].esign.token, undefined, '링크 값은 안 남김');
    assert.equal(s.contracts[0].totalAmount, 1000000);
    // 고치기 → 보관본은 그대로
    const now = await admin.ok('contracts', 'get', c.id);
    await admin.ok('contracts', 'update', c.id, { ...now, lineItems: item(2000000) });
    list = await admin.ok('contracts', 'signSnapshots', c.id);
    assert.equal((await admin.ok('contracts', 'get', c.id)).totalAmount, 2000000, '계약은 바뀜');
    assert.equal(list[0].contracts[0].totalAmount, 1000000, '계약을 고쳐도 서명 당시 금액');
    assert.equal(list[0].contracts[0].lineItems[0].unitPrice, 1000000);
    // 목록·상세에는 싣지 않음
    assert.ok(!JSON.stringify(await admin.ok('contracts', 'get', c.id)).includes('signSnapshot'));
    // 다른 계약에는 없음
    const other = await admin.ok('contracts', 'create', { ...base, customerName: '남', customerPhone: '010-7272-0009' });
    assert.equal((await admin.ok('contracts', 'signSnapshots', other.id)).length, 0);
    // 꺼 두면 남기지도 보지도 않음
    await set({ signSnapshot: false });
    assert.equal((await admin('contracts', 'signSnapshots', c.id)).status, 403);
    const d = await admin.ok('contracts', 'create', { ...base, customerName: '보관안함', customerPhone: '010-7272-0002' });
    const { token } = await admin.ok('contracts', 'requestSign', d.id);
    await client().ok('esign', 'sign', token, { signerName: '보관안함', signature: img, agreed: true });
    await set({});
    assert.equal((await admin.ok('contracts', 'signSnapshots', d.id)).length, 0);
  } finally {
    await set({});
  }
});

test('기사 도면 제품 사진·사양 (fieldProduct): 내 계약만, 금액은 안 감, 스위치', async () => {
  const { admin, gong, eng, set } = await fiveSetup();
  const photo = 'data:image/png;base64,' + Buffer.from('field-product').toString('base64');
  try {
    await set({ drawings: true, drawingEasy: true });
    const prod = await admin.ok('products', 'save', { name: '현장다운라이트', category: '줄눈', price: 12345, spec: '타공 75mm' });
    await admin.ok('products', 'setPhoto', prod.id, photo);
    const mine = await admin.ok('contracts', 'create', { ...base, customerName: '제품기사', customerPhone: '010-7373-0001', lineItems: [{ productId: prod.id, name: '현장다운라이트', qty: 3, unitPrice: 12345 }], schedules: [{ date: '2028-06-01', time: '09:00', engineerId: eng.id }] });
    const other = await admin.ok('contracts', 'create', { ...base, customerName: '남의것', customerPhone: '010-7373-0002' });
    const [l] = await gong.ok('engineerApp', 'drawingLines', mine.id);
    assert.equal(l.spec, '타공 75mm');
    assert.equal(l.photo, photo);
    assert.equal(l.qty, 3);
    assert.ok(!JSON.stringify(l).includes('12345'), '금액 없음');
    assert.equal((await gong('engineerApp', 'drawingLines', other.id)).status, 403);
    await set({ drawings: true, drawingEasy: true, fieldProduct: false });
    assert.equal((await gong('engineerApp', 'drawingLines', mine.id)).status, 403);
  } finally {
    await set({});
  }
});

test('전체 자료의 설명용 사진 (dataExportPhotos): 상품·문구·아이콘 사진만, 고객 사진·다른 업체는 안 나옴, 관리자만, 스위치', async () => {
  const { admin, set, gong } = await fiveSetup();
  const png = (t) => 'data:image/png;base64,' + Buffer.from(t).toString('base64');
  try {
    await set({ drawings: true });
    const prod = await admin.ok('products', 'save', { name: '백업상품', category: '줄눈', price: 1 });
    await admin.ok('products', 'setPhoto', prod.id, png('bk-prod'));
    await admin.ok('drawingInfo', 'setPhoto', 'downlight', png('bk-icon'));
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '백업고객', customerPhone: '010-7474-0001' });
    await admin.ok('contracts', 'setPaperPhotos', c.id, { add: [png('bk-secret')] }).catch(() => {});
    const list = await admin.ok('backup', 'photoList');
    assert.ok(!JSON.stringify(list).includes('data:image'), '목록에는 그림 없음');
    const p = list.find((x) => x.name.startsWith('백업상품'));
    assert.equal(p.folder, '상품 사진');
    assert.ok(list.some((x) => x.folder === '도면 아이콘 예시'));
    assert.ok(list.every((x) => ['상품 사진', '도면 아이콘 예시', '상담 문구 그림', '아파트 타입 기본 도면'].includes(x.folder)));
    const got = await admin.ok('backup', 'photos', [p.id, 99999999]);
    assert.deepEqual(got, [{ id: p.id, image: png('bk-prod') }]);
    const kept = await admin.ok('products', 'photo', prod.id).catch(() => null);
    if (kept) assert.equal(kept.image, png('bk-prod'), '읽기만 — 사진은 그대로');
    assert.notEqual((await gong('backup', 'photoList')).status, 200, '기사는 못 봄');
    await set({ dataExportPhotos: false });
    assert.equal((await admin.ok('backup', 'info')).photos, false);
    assert.equal((await admin('backup', 'photoList')).status, 403);
    assert.equal((await admin('backup', 'photos', [p.id])).status, 403);
  } finally {
    await set({});
  }
});

test('시공 사진 작은 미리보기 (photoThumb): 함께 저장·목록에 옴, 이상한 값은 버림, 끄면 저장 안 함', async () => {
  const { admin, set } = await fiveSetup();
  const jpg = (t) => 'data:image/jpeg;base64,' + Buffer.from(t).toString('base64');
  try {
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '미리보기', customerPhone: '010-7575-0001', schedules: [{ date: '2028-07-01', time: '09:00' }] });
    await admin.ok('contracts', 'addStepPhotos', c.id, 0, [
      { image: jpg('big1'), thumb: jpg('small1') },
      { image: jpg('big2'), thumb: 'javascript:alert(1)' },
      { image: jpg('big3'), thumb: jpg('x'.repeat(200000)) },
    ]);
    const list = await admin.ok('contracts', 'stepPhotos', c.id);
    const by = (t) => list.find((p) => p.image === jpg(t));
    assert.equal(by('big1').thumb, jpg('small1'));
    assert.equal(by('big2').thumb, undefined, '그림이 아니면 버림');
    assert.equal(by('big3').thumb, undefined, '너무 크면 버림');
    await set({ photoThumb: false });
    await admin.ok('contracts', 'addStepPhotos', c.id, 0, [{ image: jpg('big4'), thumb: jpg('small4') }]);
    const after = await admin.ok('contracts', 'stepPhotos', c.id);
    assert.equal(after.find((p) => p.image === jpg('big4')).thumb, undefined);
  } finally {
    await set({});
  }
});

test('조명 업체 예시·기본값: 자재 목록·상품 가져오기 구분·직책이 조명용, 직접 고친 목록과 다른 업체는 그대로', async () => {
  const { exampleText, setCurrentCompany, scheduleSettingsOf, positionsFor, LIGHTING_MATERIALS, DEFAULT_SCHEDULE_SETTINGS } = await import('../frontend/src/constants.js');
  const { buildTemplateWorkbook, templateUrl } = await import('../frontend/src/utils/importTemplates.js');
  const { sup, admin } = await fiveSetup();
  const code = `light${Date.now() % 100000}`;
  await sup.ok('companies', 'create', {
    company: { code, name: '조명시험', categories: ['조명', '목공', '전선', '기타'], periodStart: '2026-01-01', periodEnd: '2030-12-31' },
    admin: { loginId: `${code}adm`, password: 'light1234', name: '조명관리' },
  });
  const lit = client();
  await lit.ok('auth', 'login', `${code}adm`, 'light1234');
  // 자재 기본 목록
  const s = await lit.ok('scheduleSettings', 'get');
  assert.deepEqual(s.materials, LIGHTING_MATERIALS);
  await lit.ok('scheduleSettings', 'save', { ...s, materials: ['우리컨버터'] });
  assert.deepEqual((await lit.ok('scheduleSettings', 'get')).materials, ['우리컨버터'], '직접 고친 목록은 그대로');
  assert.deepEqual(scheduleSettingsOf({ categories: ['조명'], scheduleSettings: { ...DEFAULT_SCHEDULE_SETTINGS } }).materials, LIGHTING_MATERIALS, '예전 줄눈 기본 목록이 저장돼 있어도 조명용');
  assert.deepEqual(scheduleSettingsOf({ categories: ['줄눈'] }).materials, DEFAULT_SCHEDULE_SETTINGS.materials);
  assert.ok(!(await admin.ok('scheduleSettings', 'get')).materials.includes(LIGHTING_MATERIALS[0]), '다른 업체는 그대로');
  // 구분이 빈 상품: 줄눈이 아니라 조명·목공·전선
  await lit.ok('imports', 'products', [{ name: '다운라이트 3인치' }, { name: '간접조명 박스' }, { name: '조명 배선 이설' }, { name: '실링팬', category: '줄눈' }]);
  const cat = Object.fromEntries((await lit.ok('products', 'list')).map((p) => [p.name, p.category]));
  assert.deepEqual(cat, { '다운라이트 3인치': '조명', '간접조명 박스': '목공', '조명 배선 이설': '전선', 실링팬: '조명' });
  // 화면 예시 글 · 직책 · 엑셀 양식
  try {
    setCurrentCompany({ categories: ['조명'] });
    assert.equal(exampleText('stockName'), '다운라이트 3인치');
    setCurrentCompany({ categories: ['줄눈'] });
    assert.equal(exampleText('stockName'), '탄성코트 페인트');
  } finally {
    setCurrentCompany(null);
  }
  assert.ok(positionsFor({ categories: ['조명'] }).includes('조명시공팀') && !positionsFor({ categories: ['조명'] }).includes('줄눈시공팀'));
  assert.ok(positionsFor({}).includes('줄눈시공팀') && !positionsFor({}).includes('조명시공팀'));
  assert.ok(!/줄눈|탄성/.test(JSON.stringify(buildTemplateWorkbook('contracts', true).Sheets)));
  assert.equal(templateUrl('contracts', true), '/templates/contracts-lighting.xlsx');
  assert.equal(templateUrl('users', true), '/templates/users.xlsx');
  assert.equal(templateUrl('contracts'), '/templates/contracts.xlsx');
});

// ---------------- 4가지: 조명·목공·전선 한 번에 서명 · 잔금 남은 계약 · 오늘 할 일 · 시공 전날 안내 ----------------
test('한국 날짜: 서버 시계가 세계 표준시여도 아침 9시 전에 하루 늦지 않음', async () => {
  const { today, isoToDateKey } = await import('../frontend/src/utils/date.js');
  assert.equal(today(Date.parse('2026-12-25T21:00:00Z')), '2026-12-26');
  assert.equal(today(Date.parse('2026-12-25T14:59:00Z')), '2026-12-25');
  assert.equal(isoToDateKey('2026-12-25T21:00:00.000Z'), '2026-12-26');
  assert.equal(isoToDateKey(''), '');
});

async function lightSetup(tag) {
  const { sup } = await fiveSetup();
  const code = `${tag}${Date.now() % 100000}`;
  const co = await sup.ok('companies', 'create', {
    company: { code, name: '조명묶음', categories: ['조명', '목공', '전선', '기타'], periodStart: '2026-01-01', periodEnd: '2030-12-31' },
    admin: { loginId: `${code}adm`, password: 'light1234', name: '조명관리' },
  });
  const lit = client();
  await lit.ok('auth', 'login', `${code}adm`, 'light1234');
  const brand = co.brands?.[0] || '조명묶음';
  const add = (category, more = {}) => lit.ok('contracts', 'create', { ...base, brand, category, customerName: '묶음고객', customerPhone: '010-7676-0001', ...more });
  return { sup, lit, add, set: (features) => sup.ok('companies', 'update', co.id, { features }) };
}

test('조명·목공·전선 한 번에 서명 (signTogether): 같은 현장·계약일만 한 장, 기타는 따로, 끄면 따로, 끈 뒤에도 서명한 묶음은 그대로', async () => {
  const { lit, add, set } = await lightSetup('sg');
  const a = await add('조명');
  const b = await add('목공');
  const c = await add('전선');
  const etc = await add('기타');
  const other = await add('목공', { contractDate: '2026-10-01' });
  await set({ signTogether: false });
  assert.deepEqual((await lit.ok('contracts', 'signBundle', a.id)).contracts.map((x) => x.id), [a.id], '끄면 따로');
  await set({});
  const r = await lit.ok('contracts', 'requestSign', b.id);
  assert.deepEqual(r.ids, [a.id, b.id, c.id]);
  assert.ok(!r.ids.includes(etc.id) && !r.ids.includes(other.id));
  const guest = client();
  assert.deepEqual((await guest.ok('esign', 'getByToken', r.token)).contracts.map((x) => x.category), ['조명', '목공', '전선']);
  await guest.ok('esign', 'sign', r.token, { signerName: '묶음고객', signature: 'data:image/png;base64,AAAA', agreed: true });
  for (const x of [a, b, c]) assert.equal((await lit.ok('contracts', 'get', x.id)).esign.status, '서명완료');
  assert.notEqual((await lit.ok('contracts', 'get', etc.id)).esign.status, '서명완료');
  await set({ signTogether: false });
  assert.equal((await lit.ok('contracts', 'signBundle', a.id)).contracts.length, 3, '이미 함께 서명한 것은 그대로');
});

test('오늘 할 일 (todayBoard): 칸별 할 일, 휴지통·취소·끝난 것 제외, 금액 권한, 본인 계약만, 기사 차단, 스위치', async () => {
  const { today, addDays } = await import('../frontend/src/utils/date.js');
  const { lit, add, set, sup } = await lightSetup('td');
  const t = today();
  const at = (n, more = {}) => ({ schedules: [{ date: addDays(t, n), time: '10:00', ...more }] });
  const now = await add('조명', at(0));
  const next = await add('목공', at(1));
  await add('전선', at(8)); // 7일 뒤는 미배정 칸에 안 나옴
  const gone = await add('조명', at(1));
  await lit.ok('contracts', 'moveToTrash', [gone.id]);
  const done = await add('조명', { status: '시공완료', completedDate: addDays(t, -3), lineItems: [{ name: '다운라이트', qty: 2, unitPrice: 250000 }] });
  await add('조명', { status: '취소', cancelReason: '변심', ...at(1) });
  await lit.ok('contracts', 'requestSign', next.id);
  const r = await lit.ok('todayBoard', 'board');
  assert.equal(r.today, t);
  assert.deepEqual(r.todayWork.rows.map((x) => x.id), [now.id]);
  assert.deepEqual(r.tomorrowWork.rows.map((x) => x.id), [next.id]);
  assert.deepEqual(r.unassigned.rows.map((x) => x.id), [now.id, next.id]);
  assert.ok(r.sign.rows.some((x) => x.id === next.id && x.date === t));
  const money = r.balance.rows.find((x) => x.id === done.id);
  assert.equal(money?.amount, 500000);
  assert.ok(!JSON.stringify(r).includes('7676'), '연락처는 안 보냄');
  await set({ materialRequest: true, drawings: true, drawingConfirm: true });
  await lit.ok('materials', 'create', now.id, { items: '컨버터 2개' });
  const png = 'data:image/png;base64,' + Buffer.from('td').toString('base64');
  await lit.ok('contracts', 'saveDrawing', next.id, { name: '거실', image: png });
  const r2 = await lit.ok('todayBoard', 'board');
  assert.ok(r2.material.rows.some((x) => x.id === now.id && x.note === '컨버터 2개'));
  assert.equal(r2.material.count, (await lit.ok('materials', 'count')).count, '메뉴 숫자와 같음');
  assert.deepEqual(r2.drawing.rows.map((x) => [x.id, x.n]), [[next.id, 1]]);
  await set({ materialRequest: false, drawings: false });
  const r3 = await lit.ok('todayBoard', 'board');
  assert.equal(r3.material, null);
  assert.equal(r3.drawing, null);
  // 본인 계약만 보는 실장 · 금액 권한 없음
  await lit.ok('users', 'create', { loginId: `mg${Date.now() % 1000000}`, password: 'light1234', name: '실장', role: 'MANAGER', permissions: ['contract.view'], dataScope: 'own' }).then(async (u) => {
    const mg = client();
    await mg.ok('auth', 'login', u.loginId, 'light1234');
    const m = await mg.ok('todayBoard', 'board');
    assert.equal(m.todayWork.count, 0, '남의 계약은 안 나옴');
    assert.equal(m.balance.count, 0, '남의 계약 금액도 안 나옴');
    assert.equal((await mg('todayBoard', 'markSent', [now.id], t, true)).status, 403);
    assert.equal((await mg('todayBoard', 'saveText', 'x')).status, 403);
  });
  const { gong } = await fiveSetup();
  assert.equal((await gong('todayBoard', 'board')).status, 403, '기사는 못 봄');
  assert.equal((await sup('todayBoard', 'board')).status, 403, '운영자는 못 봄');
  await set({ todayBoard: false });
  assert.equal((await lit('todayBoard', 'board')).status, 403);
  assert.equal((await lit('todayBoard', 'notices')).status, 403);
});

test('시공 전날 안내 (dayBefore): 같은 집은 한 줄, 글 채움, 보냄 표시는 날짜마다, 글 고치기, 조명 시공일만 알리는 업체, 스위치', async () => {
  const { today, addDays } = await import('../frontend/src/utils/date.js');
  const { lit, add, set } = await lightSetup('db');
  const d = addDays(today(), 1);
  const at = (time) => ({ schedules: [{ date: d, time }] });
  const a = await add('조명', at('13:00'));
  const b = await add('목공', at('09:00'));
  const w = await add('전선', { ...at('10:00'), customerName: '다른집', customerPhone: '010-7676-0002', ho: '102' });
  let r = await lit.ok('todayBoard', 'notices');
  assert.equal(r.date, d);
  assert.deepEqual(r.rows.map((x) => x.ids), [[a.id, b.id], [w.id]]);
  assert.match(r.rows[0].text, /묶음고객님, 조명묶음입니다/);
  assert.match(r.rows[0].text, /조명·목공/);
  assert.ok(!r.rows[0].text.includes('#{'), '빈칸 모두 채움');
  // 보냄 표시 → 시공일을 바꾸면 다시 안 보낸 것
  await lit.ok('todayBoard', 'markSent', r.rows[0].ids, d, true);
  r = await lit.ok('todayBoard', 'notices', d);
  assert.equal(r.rows[0].sentBy, '조명관리');
  assert.equal(r.rows[1].sentAt, '');
  await lit.ok('contracts', 'updateSchedule', b.id, 0, { date: addDays(d, 1) });
  assert.equal((await lit.ok('todayBoard', 'notices', addDays(d, 1))).rows[0].sentAt, '');
  await lit.ok('todayBoard', 'markSent', [a.id], d, false);
  assert.equal((await lit.ok('todayBoard', 'notices', d)).rows.find((x) => x.ids[0] === a.id).sentAt, '');
  assert.equal((await lit('todayBoard', 'markSent', [a.id], '2020-01-01', true)).status, 400);
  // 글 고치기 · 처음 글로
  await lit.ok('todayBoard', 'saveText', '#{고객명}님 #{시간}');
  r = await lit.ok('todayBoard', 'notices', d);
  assert.ok(r.custom && r.rows.some((x) => x.text.startsWith('다른집님')));
  await lit.ok('todayBoard', 'saveText', '');
  assert.equal((await lit.ok('todayBoard', 'notices', d)).custom, false);
  // 고객 화면·목록에는 표시가 안 나감
  await lit.ok('todayBoard', 'markSent', [a.id], d, true);
  assert.ok(!JSON.stringify(await lit.ok('contracts', 'list', {})).includes('dayBefore'));
  const sg = await lit.ok('contracts', 'requestSign', a.id);
  assert.ok(!JSON.stringify(await client().ok('esign', 'getByToken', sg.token)).includes('dayBefore'));
  await set({ customerScheduleText: true });
  assert.deepEqual((await lit.ok('todayBoard', 'notices', d)).rows.map((x) => x.ids), [[a.id]], '조명 시공만');
  await set({ dayBefore: false });
  assert.equal((await lit('todayBoard', 'notices')).status, 403);
  assert.equal((await lit('todayBoard', 'board')).status, 200);
});

test('자재요청에서 남은 자재 보기 (materialStockView): 관리자·운영자·재고 권한만, 남은 수량·필요·부족, 다른 업체 안 섞임, 스위치', async () => {
  const { today, addDays } = await import('../frontend/src/utils/date.js');
  const { lit, add, set, sup } = await lightSetup('sv');
  const on = { materialRequest: true, materialApp: true, materialAppSuper: true };
  await set(on);
  const p = await lit.ok('products', 'save', { name: '다운라이트', kind: '추가시공품목', category: '조명', price: 1000 });
  const s1 = await lit.ok('stocks', 'saveItem', { name: '다운라이트 3인치', unit: '개', startQty: 4, productIds: [p.id] });
  await lit.ok('stocks', 'saveItem', { name: '커넥터', unit: '개', startQty: 50, minQty: 10 });
  await add('조명', { schedules: [{ date: addDays(today(), 2), time: '10:00' }], lineItems: [{ productId: p.id, name: '다운라이트', qty: 6, unitPrice: 1000 }] });
  const rows = await lit.ok('materials', 'stockBoard');
  assert.deepEqual(rows.map((r) => [r.name, r.qty, r.need, r.short, r.low]), [['다운라이트 3인치', 4, 6, 2, true], ['커넥터', 50, null, 0, false]]);
  assert.equal((await lit.ok('materials', 'count')).stock, true);
  assert.equal((await lit.ok('stocks', 'shortage')).find((x) => x.id === s1.id).short, 2, '재고체크와 같은 계산');
  // 자재 담당 직원: 재고 권한이 없으면 못 봄, 있으면 봄
  const mk = async (loginId, permissions) => {
    await lit.ok('users', 'create', { loginId, password: 'light1234', name: '자재', role: 'MANAGER', permissions, dataScope: 'all' });
    const c = client();
    await c.ok('auth', 'login', loginId, 'light1234');
    return c;
  };
  const n = Date.now() % 1000000;
  const plain = await mk(`mta${n}`, ['material.manage']);
  assert.equal((await plain.ok('materials', 'count')).stock, false);
  assert.equal((await plain('materials', 'stockBoard')).status, 403);
  const keeper = await mk(`mtb${n}`, ['material.manage', 'stock.manage']);
  assert.equal((await keeper.ok('materials', 'stockBoard')).length, 2);
  // 운영자 아이디로 자재 담당 주소 로그인
  const code = (await lit.ok('auth', 'me')).company.code;
  const op = client({ 'x-vb-co': code, 'x-vb-app': 'material' });
  await op.ok('auth', 'login', 'super', 'super-test-1234', code, 'material');
  assert.equal((await op.ok('materials', 'stockBoard')).length, 2, '그 업체 것만');
  await set({ ...on, materialStockView: false });
  assert.equal((await lit('materials', 'stockBoard')).status, 403);
  assert.equal((await lit.ok('materials', 'count')).stock, false);
  await set({ ...on, stocks: false });
  assert.equal((await lit('materials', 'stockBoard')).status, 403);
  assert.ok(sup);
});

test('오늘 할 일에 AS (todayAs): 안 끝난 회차마다 한 줄, 끝나면 빠짐, 담당 기사·방문일, 스위치', async () => {
  const { lit, add, set } = await lightSetup('ta');
  const c = await add('조명', { status: '시공완료' });
  await lit.ok('contracts', 'setAs', [c.id], true, { request: '거실등 깜빡임\n둘째 줄', date: '2026-12-20' });
  await lit.ok('contracts', 'setAs', [c.id], true, { request: '방등 소리', date: '2026-12-22' });
  const r = (await lit.ok('todayBoard', 'board')).as;
  assert.deepEqual(r.rows.map((x) => [x.id, x.date, x.note, x.engineer, x.visit]), [[c.id, '2026-12-20', '거실등 깜빡임', '', ''], [c.id, '2026-12-22', '방등 소리', '', '']]);
  await set({ asEngineer: false });
  assert.ok(!('engineer' in (await lit.ok('todayBoard', 'board')).as.rows[0]));
  await lit.ok('contracts', 'setAs', [c.id], false);
  assert.equal((await lit.ok('todayBoard', 'board')).as.count, 0);
  await set({ todayAs: false });
  assert.equal((await lit.ok('todayBoard', 'board')).as, null);
  await set({ as: false });
  assert.equal((await lit.ok('todayBoard', 'board')).as, null);
});

test('기사님께 바뀐 일정 표시 (scheduleNotice): 새·바뀜·빠짐, 확인은 본인 것만, 그사이 또 바뀌면 확인 안 됨, 사무실에 표시, 스위치', async () => {
  const { today, addDays } = await import('../frontend/src/utils/date.js');
  const { engSeenState } = await import('../frontend/src/utils/engSeen.js');
  const { admin, gong, eng, set } = await fiveSetup();
  const { lit } = await lightSetup('sn');
  try {
    const d = addDays(today(), 40);
    const at = (date, time) => ({ date, time, engineerId: eng.id });
    const c = await admin.ok('contracts', 'create', { ...base, customerName: '알림일정', customerPhone: '010-7373-0001', schedules: [at(d, '09:00')] });
    const mine = async () => (await gong.ok('engineerApp', 'scheduleNotices')).filter((n) => n.contractId === c.id);
    const ack = (list) => gong.ok('engineerApp', 'ackSchedules', [c.id], list);
    const step = async (patch) => admin.ok('contracts', 'updateSchedule', c.id, 0, patch);
    const state = async () => engSeenState(await admin.ok('contracts', 'get', c.id), 0);
    let n = await mine();
    assert.deepEqual(n.map((x) => [x.kind, x.date]), [['new', d]]);
    assert.equal(await state(), 'wait');
    await step({ time: '11:00' }); // 화면을 연 뒤 또 바뀜 → 예전 것으로는 확인 안 됨
    await ack(n);
    assert.equal((await mine()).length, 1);
    await ack(await mine());
    assert.deepEqual(await mine(), []);
    assert.equal(await state(), 'ok');
    await step({ date: addDays(d, 1) });
    n = await mine();
    assert.equal(n[0].kind, 'changed');
    assert.equal(n[0].before.date, d);
    assert.equal(await state(), 'wait');
    await ack(n);
    await step({ engineerId: null });
    n = await mine();
    assert.deepEqual(n.map((x) => [x.kind, x.date, x.address]), [['gone', addDays(d, 1), '']]);
    await ack(n);
    assert.deepEqual(await mine(), []);
    // 지난 일정·끝난 회차는 안 나옴
    await step({ engineerId: eng.id, date: addDays(today(), -2) });
    assert.deepEqual(await mine(), []);
    // 목록·고객 화면에는 확인 기록을 보내지 않음, 다른 업체 계약은 못 바꿈
    assert.ok(!JSON.stringify(await admin.ok('contracts', 'list', {})).includes('engSeen'));
    assert.equal((await admin('engineerApp', 'scheduleNotices')).status, 403);
    assert.equal((await lit('engineerApp', 'ackSchedules', [c.id], [])).status, 403);
    await set({ scheduleNotice: false });
    assert.deepEqual(await gong.ok('engineerApp', 'scheduleNotices'), []);
    assert.equal((await gong('engineerApp', 'ackSchedules', [c.id], [])).status, 403);
  } finally {
    await set({});
  }
});

test('부족한 자재 주문서 (stockOrder): 주문함 표시·더하기·지우기, 입고·매입하면 줄어듦, 권한·다른 업체·스위치', async () => {
  const { orderNeed } = await import('../frontend/src/utils/stockOrder.js');
  const { today } = await import('../frontend/src/utils/date.js');
  const { lit, set } = await lightSetup('so');
  const s = await lit.ok('stocks', 'saveItem', { name: '컨버터', unit: '개', startQty: 3, minQty: 5 });
  const get = async () => (await lit.ok('stocks', 'list')).find((x) => x.id === s.id);
  assert.equal(orderNeed(await get()), 2);
  assert.equal(orderNeed(await get(), 10), 12, '계약 예정 + 부족 알림 − 재고');
  assert.equal(orderNeed({ qty: 5, minQty: 5 }), 1, '딱 부족 수량이면 1개라도');
  assert.equal(orderNeed({ qty: 6, minQty: 5 }, 6), 5, '계약에 쓰고 나면 부족 → 부족 알림 수량까지 채움');
  assert.equal(orderNeed({ qty: 20, minQty: 5 }, 6), 0);
  await lit.ok('stocks', 'setOrdered', [{ id: s.id, qty: 10 }], true);
  await lit.ok('stocks', 'setOrdered', [{ id: s.id, qty: 2 }], true);
  assert.equal((await get()).ordered.qty, 12);
  assert.equal((await get()).ordered.by, '조명관리');
  assert.equal(orderNeed(await get(), 10), 0, '이미 주문한 만큼 뺌');
  await lit.ok('stocks', 'addMove', s.id, { date: today(), type: '사용', qty: 1 });
  assert.equal((await get()).ordered.qty, 12, '사용은 상관없음');
  await lit.ok('stocks', 'addMove', s.id, { date: today(), type: '입고', qty: 4 });
  assert.equal((await get()).ordered.qty, 8);
  await lit.ok('stocks', 'saveItem', { ...(await get()), memo: '메모' });
  assert.equal((await get()).ordered.qty, 8, '품목을 고쳐도 그대로');
  const buy = await lit.ok('purchases', 'save', { date: today(), category: '공통', item: '컨버터', amount: 1000, stockItemId: s.id, stockQty: 5 });
  assert.equal((await get()).ordered.qty, 3);
  await lit.ok('purchases', 'save', { ...buy, amount: 2000, stockItemId: s.id, stockQty: 5 });
  assert.equal((await get()).ordered.qty, 3, '매입을 고쳐도 두 번 빼지 않음');
  await lit.ok('stocks', 'addMove', s.id, { date: today(), type: '입고', qty: 9 });
  assert.equal((await get()).ordered, undefined, '다 들어오면 표시 지움');
  await lit.ok('stocks', 'setOrdered', [{ id: s.id, qty: 3 }]);
  await lit.ok('stocks', 'setOrdered', [{ id: s.id, qty: 0 }]);
  assert.equal((await get()).ordered, undefined);
  assert.equal((await lit('stocks', 'setOrdered', [])).status, 400);
  assert.equal((await lit('stocks', 'setOrdered', [{ id: s.id, qty: -1 }])).status, 400);
  const { admin, gong } = await fiveSetup();
  assert.equal((await admin('stocks', 'setOrdered', [{ id: s.id, qty: 1 }])).status, 404, '다른 업체 품목');
  assert.equal((await gong('stocks', 'setOrdered', [{ id: s.id, qty: 1 }])).status, 403);
  await set({ stockOrder: false });
  assert.equal((await lit('stocks', 'setOrdered', [{ id: s.id, qty: 1 }])).status, 403);
});

test('자재 거래처 연락 (vendorContact): 등록·품목 지정, 빼면 지정 풀림, 번호 다시 안 씀, 권한·다른 업체·스위치', async () => {
  const { formatTel } = await import('../frontend/src/utils/format.js');
  assert.deepEqual(['01012345678', '023456789', '0212345678', '0311234567', '15881234', '050512345678', '02'].map(formatTel), ['010-1234-5678', '02-345-6789', '02-1234-5678', '031-123-4567', '1588-1234', '0505-1234-5678', '02']);
  const { lit, set } = await lightSetup('vc');
  const list = await lit.ok('stocks', 'saveVendors', [{ name: '한빛조명', phone: '010-1234-5678' }, { name: '대한전기', phone: '02-345-6789' }, { name: '', phone: '' }]);
  assert.deepEqual(list.map((v) => [v.name, v.phone]), [['한빛조명', '01012345678'], ['대한전기', '023456789']]);
  assert.deepEqual(await lit.ok('stocks', 'vendors'), list);
  assert.equal((await lit.ok('auth', 'me')).company.vendors, undefined, '거래처는 재고 화면에서만 받음');
  const s = await lit.ok('stocks', 'saveItem', { name: '레일', unit: '개', minQty: 5, vendorId: list[1].id });
  const get = async () => (await lit.ok('stocks', 'list')).find((x) => x.id === s.id);
  assert.equal((await get()).vendorId, list[1].id);
  await lit.ok('stocks', 'saveItem', { id: s.id, name: '레일', unit: '개', minQty: 6 });
  assert.equal((await get()).vendorId, list[1].id, '거래처를 안 보내면 그대로');
  assert.equal((await lit.ok('stocks', 'saveItem', { name: '없는 거래처', vendorId: 999 })).vendorId, 0);
  await lit.ok('stocks', 'saveVendors', [list[0]]);
  assert.equal((await get()).vendorId, 0, '뺀 거래처는 품목에서도 풀림');
  const again = await lit.ok('stocks', 'saveVendors', [list[0], { name: '새거래처', phone: '01099998888' }]);
  assert.equal(again[0].id, list[0].id);
  assert.notEqual(again[1].id, list[1].id, '지운 번호를 다시 쓰지 않음');
  assert.equal((await lit('stocks', 'saveVendors', [{ name: '번호없음', phone: '12' }])).status, 400);
  assert.equal((await lit('stocks', 'saveVendors', [{ name: '', phone: '01011112222' }])).status, 400);
  assert.equal((await lit('stocks', 'saveVendors', [{ name: '같음', phone: '01011112222' }, { name: '같음', phone: '01011113333' }])).status, 400);
  const { admin, gong } = await fiveSetup();
  assert.ok(!(await admin.ok('stocks', 'vendors')).some((v) => v.name === '한빛조명'), '다른 업체 거래처는 안 보임');
  assert.equal((await gong('stocks', 'vendors')).status, 403);
  assert.equal((await gong('stocks', 'saveVendors', [])).status, 403);
  await set({ vendorContact: false });
  assert.equal((await lit('stocks', 'vendors')).status, 403);
  assert.equal((await lit('stocks', 'saveVendors', [])).status, 403);
});

test('AS 보증기간 (asWarranty): 계산·품목별·저장·목록·기사모바일·권한·스위치', async () => {
  const { addMonths, warrantyOf, judgeWarranty } = await import('../frontend/src/utils/warranty.js');
  const { addDays, today } = await import('../frontend/src/utils/date.js');
  assert.deepEqual([addMonths('2026-12-28', 24), addMonths('2026-08-31', 6), addMonths('2028-02-29', 12), addMonths('2026-01-31', 1)], ['2028-12-28', '2027-02-28', '2029-02-28', '2026-02-28']);
  const set1 = { categories: { 조명: 12 }, products: { 7: 36 } };
  const c = { category: '조명', status: '시공완료', schedules: [{ date: '2026-01-10' }, { date: '2026-02-10' }, {}], lineItems: [{ name: '다운라이트', productId: 5 }, { name: '실링팬', productId: 7 }] };
  const kind = (x, date, w = set1) => judgeWarranty(warrantyOf(x, w), date)?.kind;
  assert.equal(kind(c, '2027-02-10'), 'free', '끝나는 날 당일까지 (마지막 시공일부터)');
  assert.equal(kind(c, '2027-02-11'), 'mixed');
  assert.deepEqual(judgeWarranty(warrantyOf(c, set1), '2027-02-11').detail, ['실링팬 무상 (2029-02-10까지)', '다운라이트 유상 (2027-02-10 끝남)']);
  assert.equal(warrantyOf(c, undefined), null, '한 번도 안 정한 업체는 표시 안 함');
  assert.equal(kind(c, '2029-02-11'), 'paid');
  assert.equal(kind(c, '2027-01-01', { products: { 7: 36 } }), 'mixed', '기간을 안 정한 품목이 섞이면 무상이라 하지 않음');
  assert.equal(kind(c, '2030-01-01', { products: { 7: 36 } }), 'mixed', '안 정한 품목은 유상이라고도 하지 않음');
  assert.equal(kind(c, '2027-01-01', {}), 'none');
  assert.equal(kind({ ...c, lineItems: [] }, '2026-05-01'), 'free', '품목이 없으면 시공 구분 기간');
  assert.equal(judgeWarranty(warrantyOf({ ...c, status: '기사배정' }, set1), '2026-05-01').label, '시공 완료 전');
  assert.equal(judgeWarranty(warrantyOf({ ...c, schedules: [] }, set1), '2026-05-01').label, '시공일 없음');
  assert.equal(warrantyOf({ ...c, schedules: [], completedDate: '2026-03-01' }, set1).start, '2026-03-01', '시공일이 없으면 완료 처리한 날');
  assert.equal(warrantyOf({ ...c, status: '취소' }, set1), null);

  const { lit, add, set } = await lightSetup('wa');
  const fan = await lit.ok('products', 'save', { name: '실링팬', kind: '패키지', category: '조명', price: 100 });
  const save = (w) => lit.ok('companies', 'saveWarranty', w);
  assert.deepEqual(await save({ categories: { 조명: '24', 목공: '', 없는구분: 12 }, products: { [fan.id]: 36, 999999: 12 } }), { categories: { 조명: 24 }, products: { [fan.id]: 36 } });
  assert.deepEqual((await lit.ok('auth', 'me')).company.warranty.categories, { 조명: 24 });
  for (const bad of ['-1', '241', '1.5', '이년']) assert.equal((await lit('companies', 'saveWarranty', { categories: { 조명: bad } })).status, 400, bad);
  const x = await add('조명', { lineItems: [{ productId: fan.id, name: '실링팬', qty: 1, unitPrice: 100 }, { name: '다운라이트', qty: 2, unitPrice: 50 }] });
  const row = async () => (await lit.ok('contracts', 'list', {})).find((r) => r.id === x.id).lineItems;
  assert.deepEqual((await row()).map((l) => l.productId), [fan.id, undefined], '목록에는 기간을 따로 정한 상품 번호만');
  const v1 = (await lit.ok('contracts', 'listCached', {}, '')).version;
  await save({ categories: { 조명: 24 } });
  assert.equal((await row())[0].productId, undefined);
  assert.notEqual((await lit.ok('contracts', 'listCached', {}, v1)).version, v1, '기간을 바꾸면 목록을 다시 받음');

  const { admin, sup, good, gong, eng } = await fiveSetup();
  assert.equal((await gong('companies', 'saveWarranty', {})).status, 403);
  try {
    await admin.ok('companies', 'saveWarranty', { categories: { 줄눈: 12 } });
    const day = addDays(today(), -400);
    const a = await admin.ok('contracts', 'create', { ...base, category: '줄눈', customerName: '보증고객', customerPhone: '010-7575-0001', status: '시공완료', schedules: [{ date: day, time: '09:00', engineerId: eng.id }] });
    await admin.ok('contracts', 'setAs', [a.id], true, { request: '접수', date: today(), engineerId: eng.id });
    const mine = async () => (await gong.ok('engineerApp', 'myAs')).find((r) => r.contractId === a.id);
    assert.equal((await mine()).warranty.kind, 'paid');
    await sup.ok('companies', 'update', good.id, { features: { asWarranty: false } });
    assert.equal((await mine()).warranty, undefined);
    assert.equal((await admin('companies', 'saveWarranty', {})).status, 403);
  } finally {
    await sup.ok('companies', 'update', good.id, { features: {} });
  }
  await set({ asWarranty: false });
  assert.equal((await lit('companies', 'saveWarranty', {})).status, 403);
});

test('시공 확인 서명 (workConfirm): 끝난 시공만, 기사 휴대폰·고객 페이지, 한 번만, 사무실 보기·지우기, 남의 계약·스위치', async () => {
  const { today, addDays } = await import('../frontend/src/utils/date.js');
  const { admin, gong, eng, set } = await fiveSetup();
  const { lit } = await lightSetup('wc');
  const sign = { name: '확인고객', signature: `data:image/png;base64,${Buffer.from('sign').toString('base64')}`, note: '깔끔합니다' };
  try {
    await set({ customer: true, customerLinkOnly: false });
    const mk = (more) => admin.ok('contracts', 'create', { ...base, customerName: '확인고객', customerPhone: '010-7474-0001', ...more });
    const c = await mk({ schedules: [{ date: addDays(today(), 1), time: '09:00', engineerId: eng.id }, { date: addDays(today(), 2), time: '09:00', engineerId: eng.id }] });
    const report = (i) => gong.ok('engineerApp', 'report', { contractId: c.id, stepIndex: i, mobileStatus: '시공완료' });
    await report(0);
    assert.equal((await gong('engineerApp', 'confirmWork', c.id, sign)).status, 400, '남은 회차가 있으면 아직');
    await report(1);
    const view = async () => (await gong.ok('engineerApp', 'contract', c.id)).contracts.find((x) => x.id === c.id).confirm;
    assert.deepEqual(await view(), { ready: true, at: '', name: '' });
    for (const bad of [{ name: ' ' }, { signature: '' }, { signature: 'data:image/svg+xml;base64,AAAA' }, { signature: `data:image/png;base64,${'A'.repeat(500001)}` }])
      assert.equal((await gong('engineerApp', 'confirmWork', c.id, { ...sign, ...bad })).status, 400);
    await gong.ok('engineerApp', 'confirmWork', c.id, sign);
    assert.equal((await gong('engineerApp', 'confirmWork', c.id, sign)).status, 400, '두 번은 안 됨');
    const got = await admin.ok('contracts', 'get', c.id);
    assert.deepEqual([got.workConfirm.name, got.workConfirm.via, got.workConfirm.note], ['확인고객', 'engineer', '깔끔합니다']);
    assert.ok(!JSON.stringify(got).includes(sign.signature), '서명 그림은 따로');
    assert.equal((await admin.ok('contracts', 'workConfirmSign', c.id)).image, sign.signature);
    assert.equal((await lit('contracts', 'workConfirmSign', c.id)).status, 404, '다른 업체');
    assert.equal((await lit('contracts', 'clearWorkConfirm', c.id)).status, 404);
    // 지우고 고객 페이지에서 다시
    await admin.ok('contracts', 'clearWorkConfirm', c.id);
    assert.equal((await admin('contracts', 'workConfirmSign', c.id)).status, 404);
    const other = await mk({ customerName: '남의집', customerPhone: '010-7474-0002', status: '시공완료' });
    const cust = client();
    const me = await cust.ok('customerApp', 'login', 'thegood', '확인고객', '010-7474-0001');
    assert.equal(me.contracts[0].confirm.ready, true);
    assert.equal((await cust('customerApp', 'confirmWork', other.id, sign)).status, 404);
    const nc = await cust.ok('customerApp', 'confirmWork', c.id, sign);
    assert.equal(nc.confirm.name, '확인고객');
    assert.ok(!JSON.stringify(nc).includes('깔끔'), '고객 화면 모양에는 이름·때만');
    assert.equal((await admin.ok('contracts', 'get', c.id)).workConfirm.via, 'customer');
    assert.equal((await gong('engineerApp', 'confirmWork', other.id, sign)).status, 403, '배정 안 된 계약');
    assert.ok((await admin.ok('contracts', 'workConfirmSign', c.id)).image);
    await set({ workConfirm: false, customer: true, customerLinkOnly: false });
    assert.equal((await cust('customerApp', 'confirmWork', c.id, sign)).status, 403);
    assert.equal((await admin('contracts', 'workConfirmSign', c.id)).status, 403);
    assert.equal(await view(), null);
  } finally {
    await set({});
  }
});
