// ============================================================
// 오늘 할 일 (기능 todayBoard) + 시공 전날 안내 (기능 dayBefore)
//   흩어진 할 일을 한 화면에: 오늘·내일 시공, 기사 미배정, 안 끝난 AS(기능 todayAs), 서명 대기, 확정 안 된 도면, 처리할 자재 요청, 시공 끝난 잔금
//   '본인 계약만' 실장은 본인 계약만 (자재 요청도), 잔금은 금액 권한이 있을 때만
//   시공 전날 안내: 그날 시공할 고객마다 보낼 글을 만들어 줌 — 복사하거나 휴대폰 문자로 보내고 [보냄] 표시 (자동 발송 아님)
//     계약의 dayBefore: { [시공일]: { at, by } } — 시공일이 바뀌면 다시 안내해야 하므로 날짜마다 따로
//     업체의 dayBeforeText: 고친 안내 글 (없으면 DAY_BEFORE_TEXT)
// ============================================================
import { ApiError, authorize, companyOf, findContract, nowIso, requireFeature, visibleContracts } from './core.js';
import { saveDb } from './runtime.js';
import { can } from '../auth/permissions.js';
import { ESIGN_STATUS, hasFeature } from '../constants.js';
import { calcAmounts, timeLabel } from '../utils/contract.js';
import { addDays, isDateKey, isoToDateKey, today } from '../utils/date.js';
import { digitsOnly, formatAddress } from '../utils/format.js';
import { fillVars } from '../utils/alimtalk.js';
import { assigneeOf } from './views.js';

const FEATURE = 'todayBoard';
const ROWS_MAX = 100; // 칸마다 보내는 줄 수 (건수는 전체)
export const UNASSIGNED_DAYS = 7; // 기사 미배정은 오늘부터 7일 안 시공만

export const DAY_BEFORE_TEXT = `안녕하세요 #{고객명}님, #{업체명}입니다.
#{시공} 시공 일정을 안내드립니다.

- 시공일 : #{시공일}
- 시간 : #{시간}
- 현장 : #{주소}

당일 출입이 가능하도록 부탁드리며, 변경이 필요하시면 미리 연락 주세요. 감사합니다.`;
const TEXT_MAX = 1000;

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
// '2026-12-26' → '12월 26일(토)'
const dayText = (d) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일(${WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()]})`;
const stepDone = (c, s) => s.mobileStatus === '시공완료' || c.status === '시공완료';
const assigned = (s) => (s.assignType === 'team' ? !!s.teamId : !!s.engineerId);

// 할 일 한 줄 (연락처·금액은 필요한 칸에서만 더함)
const rowOf = (c, extra = {}) => ({ id: c.id, customerName: c.customerName, category: c.category || '', place: formatAddress(c), ...extra });
// 칸 하나: 전체 건수 + 앞의 몇 줄
const box = (rows) => ({ count: rows.length, rows: rows.slice(0, ROWS_MAX) });

// 진행 중인 내 계약 (휴지통·취소 제외)
const liveContracts = (db, user) => visibleContracts(db, user).filter((c) => !c.deletedAt && c.status !== '취소');

// 기간 안의 시공 회차 (끝난 것도 done 으로 표시)
function stepsBetween(db, list, from, to) {
  const out = [];
  list.forEach((c) =>
    (c.schedules || []).forEach((s) => {
      if (!s.date || s.date < from || s.date > to) return;
      out.push(rowOf(c, { date: s.date, time: timeLabel(s) || '', sort: s.time || '', assignee: assigneeOf(db, s).assigneeName || '', assigned: assigned(s), done: stepDone(c, s) }));
    }),
  );
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.sort.localeCompare(b.sort) || a.id - b.id).map(({ sort, ...r }) => r); // eslint-disable-line no-unused-vars
}

// 아직 안 끝난 AS (한 계약에 여러 회차면 회차마다 한 줄) — date: 접수일, 담당 기사·방문일은 기능 asEngineer 일 때만
const openAs = (list, withEngineer) =>
  list.flatMap((c) =>
    (c.asAt ? c.asLogs || [] : [])
      .filter((l) => !l.doneAt)
      .map((l) =>
        rowOf(c, {
          date: l.date || '',
          note: String(l.request || '').split('\n')[0].slice(0, 80),
          ...(withEngineer ? { engineer: l.engineerName || '', visit: l.visitDate || '', report: l.mobileStatus || '' } : {}),
        }),
      ),
  );

// 그날 안내할 고객들 — 같은 고객·현장의 여러 시공(조명·목공 등)은 한 줄로
function noticesOf(db, user, company, date) {
  const lightingOnly = hasFeature(company, 'customerScheduleText'); // 고객에게 조명 시공일만 알리는 업체
  const groups = new Map();
  liveContracts(db, user).forEach((c) => {
    if (lightingOnly && !/조명/.test(c.category || '')) return;
    const steps = (c.schedules || []).filter((s) => s.date === date && !stepDone(c, s));
    if (!steps.length) return;
    const key = [String(c.customerName || '').replace(/\s+/g, ''), digitsOnly(c.customerPhone), formatAddress(c)].join('|');
    const g = groups.get(key) || { contracts: [], steps: [] };
    g.contracts.push(c);
    g.steps.push(...steps);
    groups.set(key, g);
  });
  const template = company.dayBeforeText || DAY_BEFORE_TEXT;
  return [...groups.values()]
    .map(({ contracts, steps }) => {
      const c = contracts[0];
      steps.sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
      const works = [...new Set(contracts.map((x) => x.category).filter(Boolean))].join('·');
      const time = [...new Set(steps.map((s) => timeLabel(s)).filter(Boolean))].join(', ');
      const who = [...new Set(steps.map((s) => assigneeOf(db, s).assigneeName.replace(/^\[팀\]\s*/, '')).filter(Boolean))].join(', ');
      const vars = { 고객명: c.customerName || '', 업체명: company.name || '', 시공: works, 시공일: dayText(date), 시간: time || '시간 협의', 주소: formatAddress(c), 담당: who || '배정 중' };
      const sent = contracts.map((x) => x.dayBefore?.[date]);
      const last = sent.every(Boolean) ? [...sent].sort((a, b) => b.at.localeCompare(a.at))[0] : null; // 하나라도 안 보냈으면 안 보낸 것
      return { ids: contracts.map((x) => x.id), customerName: c.customerName, phone: c.customerPhone || '', category: works, place: vars.주소, time, sort: steps[0].time || '99', text: fillVars(template, vars), sentAt: last?.at || '', sentBy: last?.by || '' };
    })
    .sort((a, b) => a.sort.localeCompare(b.sort) || a.ids[0] - b.ids[0])
    .map(({ sort, ...r }) => r); // eslint-disable-line no-unused-vars
}

// 권한·기능 확인
async function staff(perm = 'contract.view') {
  const ctx = await authorize(perm);
  requireFeature(ctx.db, ctx.user, FEATURE);
  return { ...ctx, company: companyOf(ctx.db, ctx.user) };
}

export const todayBoard = {
  // 한 화면에 보일 할 일 모두 — 꺼진 기능·없는 권한의 칸은 null
  async board() {
    const { db, user, company } = await staff();
    const on = (key) => hasFeature(company, key);
    const day = today();
    const tomorrow = addDays(day, 1);
    const list = liveContracts(db, user);
    const open = list.filter((c) => c.status !== '시공완료');
    // 다음 시공일 (도면·자재를 급한 순으로)
    const nextDate = (c) => (c.schedules || []).filter((s) => s.date >= day && !stepDone(c, s)).map((s) => s.date).sort()[0] || '';
    const byDate = (a, b) => (a.date || '9999').localeCompare(b.date || '9999') || a.id - b.id;
    const soon = stepsBetween(db, list, day, addDays(day, UNASSIGNED_DAYS));

    const materials = [];
    if (on('materialRequest'))
      open.forEach((c) =>
        (c.materials || []).forEach((r) => {
          if (r.status !== '요청' && !(r.officeNew && r.status === '준비 중')) return; // 메뉴 빨간 숫자와 같은 기준
          materials.push(rowOf(c, { date: r.needDate || nextDate(c), note: String(r.items || '').split('\n')[0].slice(0, 80), status: r.status }));
        }),
      );
    return {
      today: day,
      tomorrow,
      todayWork: box(soon.filter((r) => r.date === day)),
      tomorrowWork: box(soon.filter((r) => r.date === tomorrow)),
      unassigned: box(soon.filter((r) => !r.assigned && !r.done)),
      as: on('as') && on('todayAs') ? box(openAs(list, on('asEngineer')).sort(byDate)) : null,
      sign: box(
        list
          .filter((c) => c.esign?.status === ESIGN_STATUS.WAITING)
          .map((c) => rowOf(c, { date: isoToDateKey(c.esign.requestedAt) }))
          .sort(byDate),
      ),
      drawing:
        on('drawings') && on('drawingConfirm')
          ? box(
              open
                .map((c) => [c, (c.drawings || []).filter((d) => !d.confirmedAt).length])
                .filter(([, n]) => n)
                .map(([c, n]) => rowOf(c, { date: nextDate(c), n }))
                .sort(byDate),
            )
          : null,
      material: on('materialRequest') ? box(materials.sort(byDate)) : null,
      balance: can(user, 'contract.amount')
        ? box(
            list
              .filter((c) => c.status === '시공완료')
              .map((c) => rowOf(c, { date: c.completedDate || '', amount: calcAmounts(c).balance }))
              .filter((r) => r.amount > 0)
              .sort(byDate),
          )
        : null,
    };
  },

  // 시공 전날 안내: 그날(비우면 내일) 시공할 고객과 보낼 글
  async notices(date) {
    const { db, user, company } = await staff();
    requireFeature(db, user, 'dayBefore');
    const d = isDateKey(date) ? date : addDays(today(), 1);
    return { date: d, rows: noticesOf(db, user, company, d), template: company.dayBeforeText || DAY_BEFORE_TEXT, custom: !!company.dayBeforeText, canEdit: can(user, 'settings.manage') };
  },

  // [보냄] 표시·취소 — ids: 한 줄에 묶인 계약들
  async markSent(ids, date, sent = true) {
    const { db, user } = await staff();
    requireFeature(db, user, 'dayBefore');
    if (!isDateKey(date)) throw new ApiError('시공일이 올바르지 않습니다.');
    const list = [].concat(ids || []).slice(0, 20).map((id) => findContract(db, user, id));
    if (!list.length) throw new ApiError('계약을 찾을 수 없습니다.', 'NOT_FOUND');
    const mark = { at: nowIso(), by: user.name };
    for (const c of list) {
      if (sent && !(c.schedules || []).some((s) => s.date === date)) throw new ApiError('그날 시공이 없는 계약입니다. 화면을 새로고침해 주세요.');
      const { [date]: _old, ...rest } = c.dayBefore || {}; // eslint-disable-line no-unused-vars
      c.dayBefore = sent ? { ...rest, [date]: mark } : rest;
    }
    saveDb(db);
    return sent ? { sentAt: mark.at, sentBy: mark.by } : { sentAt: '', sentBy: '' };
  },

  // 안내 글 고치기 (설정 권한) — 비우면 처음 글로
  async saveText(text) {
    const { db, user, company } = await staff('settings.manage');
    requireFeature(db, user, 'dayBefore');
    const v = String(text || '').trim().slice(0, TEXT_MAX);
    if (v && v !== DAY_BEFORE_TEXT) company.dayBeforeText = v;
    else delete company.dayBeforeText;
    saveDb(db);
    return { ok: true };
  },
};
