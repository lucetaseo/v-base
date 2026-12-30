// ============================================================
// 일정 / 기사 휴무 / 기사모바일 / 일정관리설정
//
// 휴무 규칙
//  - 휴무는 기사 1명당 하루 1건: 오전(AM) / 오후(PM) / 종일(DAY)
//  - 일정의 시간대: 시간이 있으면 설정의 '오전 기준시각'(기본 12:00) 이전=오전, 이후=오후.
//    시간이 없으면 '오전/오후(시간미정)' 선택값을 사용.
//  - 종일 휴무 → 그날 배정 불가
//  - 오전 휴무 → 오후 일정만 가능 / 오후 휴무 → 오전 일정만 가능
//    (시간대를 정하지 않은 일정은 어느 쪽인지 알 수 없으므로 배정 불가)
//  - 반대로, 이미 배정된 일정과 겹치는 휴무는 등록할 수 없음 (일정을 먼저 옮겨야 함)
//  - 팀배정: 팀원(사용 중인 소속 기사) 전원이 그 시간대에 휴무일 때만 배정 불가.
//    팀원 한 명이라도 일할 수 있으면 배정 가능. 팀원이 없는 팀은 검사하지 않음.
//    반대로 팀 일정이 있는 시간대에 마지막 남은 팀원이 휴무를 넣으려 하면 등록 불가.
// ============================================================

import { saveDb, nextId } from './runtime.js';
import {
  ApiError,
  authorize,
  authorizeAny,
  authorizeEngineer,
  clone,
  companyOf,
  nowIso,
  session,
  readableContracts,
  requireFeature,
} from './core.js';
import { addHistory, assigneeOf, contractView } from './views.js';
import { saveWorkConfirm, workConfirmView } from './workConfirm.js';
import { judgeWarranty, warrantyOf } from '../utils/warranty.js';
import { seenSig, seenText } from '../utils/engSeen.js';
import { ROLES, can } from '../auth/permissions.js';
import { numberOf } from './numbering.js';
import { MOBILE_STATUS, OFF_LABEL, hasFeature, scheduleSettingsOf } from '../constants.js';
import { inRange, isDateKey, today } from '../utils/date.js';
import { calcAmounts, materialText, scopeOf, timeLabel } from '../utils/contract.js';
import { formatAddress } from '../utils/format.js';
import { addStepPhotos, listStepPhotos, removeStepPhoto, updateStepPhoto } from './stepPhotos.js';
import { engineerMaterials } from './materials.js';
import { engineerSettle, syncInstallDone } from './settlements.js';
import { contractInstallCount, fieldDrawings, productLines, setInstalled } from './drawings.js';

// 업체의 일정 설정 (없는 칸은 기본값)
export const settingsOf = (company) => scheduleSettingsOf(company);

// 일정의 시간대 ('AM' | 'PM' | null=미정)
export function slotOf(s, settings) {
  if (s.time) return s.time < settings.amEnd ? 'AM' : 'PM';
  if (s.ampm === 'AM' || s.ampm === 'PM') return s.ampm;
  return null;
}

// 휴무와 일정 시간대가 겹치는지
export const offBlocks = (period, slot) => period === 'DAY' || slot === null || slot === period;

// 살아 있는 계약 (휴지통·취소 제외)
const activeContracts = (db, companyId) =>
  db.contracts.filter((c) => c.companyId === companyId && !c.deletedAt && c.status !== '취소');

// 그 기사에게 개인 배정된 그날 일정들 (팀 배정 제외)
function engineerSchedules(db, companyId, engineerId, date) {
  const out = [];
  activeContracts(db, companyId).forEach((c) =>
    c.schedules.forEach((s, stepIndex) => {
      if (s.assignType !== 'team' && s.engineerId === engineerId && s.date === date) out.push({ c, s, stepIndex });
    }),
  );
  return out;
}

// 팀원 목록 (쉬는 계정 제외)
export const teamMembers = (db, companyId, teamId) =>
  db.engineers.filter((e) => e.companyId === companyId && e.active !== false && e.teamId === teamId);

// 팀원 전원이 해당 시간대에 휴무인지 (extraOff: 등록하려는 휴무를 미리 반영해 검사할 때)
function wholeTeamOff(db, companyId, teamId, date, slot, extraOff) {
  const members = teamMembers(db, companyId, teamId);
  if (!members.length) return false;
  return members.every((m) => {
    if (extraOff && extraOff.engineerId === m.id) return offBlocks(extraOff.period, slot);
    const off = db.engineerOffs.find((o) => o.companyId === companyId && o.engineerId === m.id && o.date === date);
    return off && offBlocks(off.period, slot);
  });
}

// ---------------- 시간 겹침 알림 (기능 overlapWarn) — 막지 않고 알려만 줌 ----------------
export const OVERLAP_MINUTES = 60; // 시작 시간이 이보다 가까우면 겹침으로 봄
const minutesOf = (t) => (/^\d{1,2}:\d{2}$/.test(String(t || '')) ? Number(t.split(':')[0]) * 60 + Number(t.split(':')[1]) : null);
// 같은 집(고객 연락처·현장이 같음)의 다른 시공인지 — 줄눈·청소를 한 번에 하는 경우라 겹침이 아님
const homeKey = (c) => [String(c.customerPhone || '').replace(/\D/g, ''), c.aptName, c.dong, c.ho].map((v) => String(v || '').trim()).join('|');
const stepKey = (s) => [s?.date, s?.time, s?.assignType === 'team' ? `t${s?.teamId}` : `e${s?.engineerId}`].join('|');

// 이 회차들과 같은 기사·팀이 비슷한 시간에 잡힌 다른 현장들 (바뀐 회차만, 시간을 정한 일정끼리만)
//   기사 개인 배정과 그 기사가 속한 팀 배정도 서로 겹침으로 봄
export function findOverlaps(db, user, { contractId, schedules = [], ...home }) {
  const mine = contractId ? db.contracts.find((c) => c.id === Number(contractId) && c.companyId === user.companyId) : null;
  const homeOf = homeKey({ ...(mine || {}), ...home });
  const visible = new Set(readableContracts(db, user).map((c) => c.id));
  const teamOf = (id) => db.engineers.find((e) => e.id === id && e.companyId === user.companyId)?.teamId || null;
  const others = activeContracts(db, user.companyId).filter((c) => c !== mine && homeKey(c) !== homeOf);
  const out = [];
  (Array.isArray(schedules) ? schedules : []).slice(0, 40).forEach((s, stepIndex) => {
    const at = minutesOf(s?.time);
    const team = s?.assignType === 'team' ? Number(s.teamId) || null : null;
    const engineer = s?.assignType === 'team' ? null : Number(s?.engineerId) || null;
    if (!s?.date || at === null || (!team && !engineer)) return;
    if (mine && stepKey(mine.schedules[stepIndex]) === stepKey({ ...s, teamId: team, engineerId: engineer })) return;
    others.forEach((c) =>
      c.schedules.forEach((o) => {
        const t = minutesOf(o.time);
        if (o.date !== s.date || t === null || Math.abs(t - at) >= OVERLAP_MINUTES) return;
        const same =
          o.assignType === 'team'
            ? !!o.teamId && (o.teamId === team || (engineer && teamOf(engineer) === o.teamId))
            : !!o.engineerId && (o.engineerId === engineer || (team && teamOf(o.engineerId) === team));
        if (!same) return;
        const who = o.assignType === 'team' ? db.teams.find((x) => x.id === o.teamId)?.name : db.engineers.find((x) => x.id === o.engineerId)?.name;
        out.push({ stepIndex, date: o.date, time: o.time, who: who || '', place: visible.has(c.id) ? `${c.customerName} · ${formatAddress(c)}` : '다른 현장', category: c.category });
      }),
    );
  });
  return out;
}

// 기사/팀 배정 가능 여부 검사 (계약 저장·일정 수정 시 서버에서 호출)
export function assertAssignable(db, companyId, schedule, { contractId, stepIndex } = {}) {
  if (!schedule.date) return;
  if (schedule.assignType === 'team') {
    if (!schedule.teamId) return;
    const settings = settingsOf(db.companies.find((c) => c.id === companyId));
    const slot = slotOf(schedule, settings);
    if (wholeTeamOff(db, companyId, schedule.teamId, schedule.date, slot)) {
      const team = db.teams.find((t) => t.id === schedule.teamId);
      throw new ApiError(
        `${team?.name || '해당 팀'}은 ${schedule.date}${slot ? ` ${slot === 'AM' ? '오전' : '오후'}` : ''}에 팀원 전원이 휴무입니다.` +
          (slot === null ? '\n오전/오후 또는 시간을 지정하면 일할 수 있는 시간대로 배정할 수 있습니다.' : ''),
      );
    }
    return;
  }
  if (!schedule.engineerId) return;
  const engineer = db.engineers.find((e) => e.id === schedule.engineerId && e.companyId === companyId);
  if (!engineer) throw new ApiError('기사를 찾을 수 없습니다.');
  const settings = settingsOf(db.companies.find((c) => c.id === companyId));
  const slot = slotOf(schedule, settings);

  const off = db.engineerOffs.find(
    (o) => o.companyId === companyId && o.engineerId === engineer.id && o.date === schedule.date,
  );
  if (off && offBlocks(off.period, slot)) {
    let msg = `${engineer.name} 기사는 ${schedule.date} ${OFF_LABEL[off.period]} 휴무입니다.`;
    if (off.period !== 'DAY' && slot === null) {
      msg += `\n${off.period === 'AM' ? '오후' : '오전'} 시간 또는 '${off.period === 'AM' ? '오후' : '오전'}(시간미정)'을 선택하면 배정할 수 있습니다.`;
    }
    throw new ApiError(msg);
  }

  if (settings.maxPerDay > 0) {
    const count = engineerSchedules(db, companyId, engineer.id, schedule.date).filter(
      (x) => !(x.c.id === contractId && x.stepIndex === stepIndex),
    ).length;
    if (count >= settings.maxPerDay) {
      throw new ApiError(`${engineer.name} 기사는 ${schedule.date}에 이미 ${count}건이 배정되어 있습니다. (하루 최대 ${settings.maxPerDay}건)`);
    }
  }
}

// ------------------------------------------------------------
// 휴무 등록/취소 공통 로직
// ------------------------------------------------------------

// 휴무 등록 — 그 시간대에 배정된 일정이 있거나 팀원 전원이 쉬게 되면 막음
function setOff(db, companyId, engineerId, { date, period, reason }, actor) {
  if (!isDateKey(date)) throw new ApiError('날짜를 선택해 주세요.');
  if (!OFF_LABEL[period]) throw new ApiError('휴무 구분(오전/오후/종일)을 선택해 주세요.');
  if (!String(reason || '').trim()) throw new ApiError('휴무 사유를 입력해 주세요.');
  const engineer = db.engineers.find((e) => e.id === Number(engineerId) && e.companyId === companyId);
  if (!engineer) throw new ApiError('기사를 선택해 주세요.');

  const settings = settingsOf(db.companies.find((c) => c.id === companyId));
  const conflicts = engineerSchedules(db, companyId, engineer.id, date).filter(({ s }) =>
    offBlocks(period, slotOf(s, settings)),
  );
  if (conflicts.length) {
    const list = conflicts
      .map(({ c, s }) => `· No.${numberOf(db, c)} ${c.customerName} ${timeLabel(s) || '시간미정'}`)
      .join('\n');
    throw new ApiError(
      `${engineer.name} 기사는 ${date} ${OFF_LABEL[period]} 시간대에 배정된 일정이 있어 휴무를 등록할 수 없습니다.\n${list}\n일정을 다른 기사/날짜로 옮긴 후 다시 등록해 주세요.`,
    );
  }

  // 이 휴무로 팀원 전원이 쉬게 되는 팀 일정이 있으면 등록 불가
  if (engineer.teamId) {
    const extraOff = { engineerId: engineer.id, period };
    const teamConflicts = [];
    activeContracts(db, companyId).forEach((c) =>
      c.schedules.forEach((s) => {
        if (s.assignType === 'team' && s.teamId === engineer.teamId && s.date === date) {
          const slot = slotOf(s, settings);
          if (offBlocks(period, slot) && wholeTeamOff(db, companyId, s.teamId, date, slot, extraOff)) teamConflicts.push({ c, s });
        }
      }),
    );
    if (teamConflicts.length) {
      const team = db.teams.find((t) => t.id === engineer.teamId);
      const list = teamConflicts.map(({ c, s }) => `· No.${numberOf(db, c)} ${c.customerName} ${timeLabel(s) || '시간미정'}`).join('\n');
      throw new ApiError(
        `${engineer.name} 기사까지 휴무하면 ${team?.name || '소속 팀'} 팀원 전원이 쉬게 되어, 배정된 팀 일정을 진행할 수 없습니다.\n${list}\n일정을 옮기거나 다른 팀원과 조정해 주세요.`,
      );
    }
  }

  let off = db.engineerOffs.find((o) => o.companyId === companyId && o.engineerId === engineer.id && o.date === date);
  if (off) {
    Object.assign(off, { period, reason: reason.trim(), updatedBy: actor.id, updatedAt: nowIso() });
  } else {
    off = {
      id: nextId(db, 'engineerOffs'),
      companyId,
      engineerId: engineer.id,
      date,
      period,
      reason: reason.trim(),
      createdBy: actor.id,
      createdByRole: actor.role,
      createdAt: nowIso(),
    };
    db.engineerOffs.push(off);
  }
  saveDb(db);
  return clone(off);
}

// 휴무 지우기
function removeOff(db, companyId, engineerId, date) {
  db.engineerOffs = db.engineerOffs.filter(
    (o) => !(o.companyId === companyId && o.engineerId === Number(engineerId) && o.date === date),
  );
  saveDb(db);
}

// 화면용 휴무 모양 (기사 이름·구분 포함)
function offView(db, o) {
  const e = db.engineers.find((x) => x.id === o.engineerId);
  return { ...clone(o), engineerName: e?.name || '', engineerCategory: e?.category || '' };
}

// ============================================================
// 직원용 휴무 관리   GET/PUT/DELETE /api/engineer-offs
// ============================================================

export const engineerOffs = {
  // 계약 작성 화면에서도 기사 선택 시 휴무를 보여주기 위해 계약 등록/수정 권한으로도 조회 허용
  async list({ from, to, engineerId } = {}) {
    const { db, user } = await authorizeAny(['schedule.view', 'contract.create', 'contract.edit']);
    return db.engineerOffs
      .filter((o) => o.companyId === user.companyId && inRange(o.date, from, to))
      .filter((o) => !engineerId || o.engineerId === Number(engineerId))
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((o) => offView(db, o));
  },

  // 기사 휴무 등록 (사무실)
  async set({ engineerId, date, period, reason }) {
    const { db, user } = await authorize('schedule.edit');
    return setOff(db, user.companyId, engineerId, { date, period, reason }, user);
  },

  // 기사 휴무 취소 (사무실)
  async remove({ engineerId, date }) {
    const { db, user } = await authorize('schedule.edit');
    removeOff(db, user.companyId, engineerId, date);
  },
};

// ============================================================
// 일정 (계약의 시공일정을 날짜 단위로 펼친 뷰)   GET /api/schedules?from=&to=
//   별도 테이블이 아니라 계약서의 schedules 가 원본이므로
//   계약에서 수정하면 달력에 바로 반영됩니다.
// ============================================================

export const schedules = {
  // 저장 전 시간 겹침 확인 (기능 overlapWarn) — input: { contractId?, customerPhone, aptName, dong, ho, schedules } → 겹치는 현장들
  async overlaps(input = {}) {
    const { db, user } = await authorizeAny(['schedule.edit', 'contract.create', 'contract.edit']);
    requireFeature(db, user, 'overlapWarn');
    return findOverlaps(db, user, input);
  },

  // 일정 목록 (기간·구분·기사·상태로 거르기)
  async list({ from, to, category, engineerId, status } = {}) {
    const { db, user } = await authorize('schedule.view');
    const engineer = engineerId && engineerId !== 'none' ? db.engineers.find((e) => e.id === Number(engineerId)) : null;
    const memoNote = hasFeature(companyOf(db, user), 'scheduleMemoNote');
    const out = [];
    readableContracts(db, user) // 일정관리는 회사 전체 일정 (다른 사람 계약은 금액 가림·보기만)
      .filter((c) => !c.deletedAt)
      .filter((c) => (!category || c.category === category) && (!status || c.status === status))
      .forEach((c) => {
        c.schedules.forEach((s, stepIndex) => {
          if (!s.date || !inRange(s.date, from, to)) return;
          const assigned = s.assignType === 'team' ? !!s.teamId : !!s.engineerId;
          if (engineerId === 'none' && assigned) return;
          if (engineer) {
            const mine = s.assignType === 'team' ? engineer.teamId && s.teamId === engineer.teamId : s.engineerId === engineer.id;
            if (!mine) return;
          }
          const view = contractView(c, user, db);
          if (memoNote) view.scheduleMemo = c.engineerNote || ''; // 일정 메모 = 기사전달사항 (기능 scheduleMemoNote)
          out.push({ ...view.schedules[stepIndex], stepIndex, contract: view });
        });
      });
    return out.sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''));
  },
};

// ============================================================
// 일정관리설정   GET/PUT /api/schedule-settings
// ============================================================

export const scheduleSettings = {
  // 일정 설정 읽기
  async get() {
    const { db, user } = await session();
    return settingsOf(companyOf(db, user));
  },

  // 일정 설정 저장 (시간 형식 검사)
  async save(data) {
    const { db, user } = await authorize('settings.manage');
    const time = (v) => /^\d{2}:\d{2}$/.test(v || '');
    if (![data.amEnd, data.startTime, data.endTime].every(time)) throw new ApiError('시간 형식이 올바르지 않습니다.');
    if (data.startTime >= data.endTime) throw new ApiError('시작 시각은 종료 시각보다 빨라야 합니다.');
    const interval = Number(data.interval);
    if (![10, 15, 20, 30, 60].includes(interval)) throw new ApiError('시간 간격을 선택해 주세요.');
    const maxPerDay = Math.max(0, Math.floor(Number(data.maxPerDay) || 0));
    const company = companyOf(db, user);
    // 시공 자재 목록: 한 줄에 하나, 같은 이름은 한 번만, 최대 100개
    const materials = Array.isArray(data.materials)
      ? [...new Set(data.materials.map((x) => String(x || '').trim().slice(0, 50)).filter(Boolean))].slice(0, 100)
      : settingsOf(company).materials;
    company.scheduleSettings = { amEnd: data.amEnd, startTime: data.startTime, endTime: data.endTime, interval, maxPerDay, materials };
    saveDb(db);
    return clone(company.scheduleSettings);
  },
};

// ============================================================
// 박람회 일정   (계약관리 위 [박람회 일정 등록] → 일정관리 달력에 초록색으로)
//   업체 설정(company.fairs)에 보관: { id, date, endDate, name(박람회 이름), place(장소), staffIds(실장), engineerIds(기사), createdBy, createdAt }
//   등록·수정·삭제: 관리자 또는 '박람회 일정 등록' 권한
//   보기: 관리자·'박람회 일정' 권한 있는 실장은 전부 / 기사는 기사모바일에서 본인이 포함된 것만
// ============================================================

// 화면에 쓰는 한 줄 이름: '지제역 필해링턴 (수원)' — 이름 칸이 생기기 전 박람회는 장소 칸에 다 적혀 있음
const fairLabel = (f) => (f.name ? (f.place ? `${f.name} (${f.place})` : f.name) : f.place || '');
// 화면용 박람회 모양 (예전 자료는 장소를 이름으로)
const fairView = (db, f) => ({
  ...clone(f),
  name: f.name || f.place || '',
  place: f.name ? f.place || '' : '',
  label: fairLabel(f),
  staff: (f.staffIds || []).map((id) => db.users.find((u) => u.id === id)).filter(Boolean).map((u) => ({ id: u.id, name: u.name })),
  engineers: (f.engineerIds || []).map((id) => db.engineers.find((e) => e.id === id)).filter(Boolean).map((e) => ({ id: e.id, name: e.name })),
});
// 박람회가 기간과 겹치는지
const fairInRange = (f, from, to) => (!to || f.date <= to) && (!from || (f.endDate || f.date) >= from);
// 박람회 정렬 (날짜 순)
const sortFairs = (a, b) => a.date.localeCompare(b.date) || a.id - b.id;

export const fairs = {
  // from~to 와 겹치는 박람회 (여러 날 박람회는 기간이 겹치면 포함) — 본인이 포함된 것만 (관리자는 전부)
  async list({ from, to } = {}) {
    const { db, user } = await authorizeAny(['schedule.view', 'fair.manage']);
    if (!hasFeature(companyOf(db, user), 'fair')) return []; // 기능 꺼진 업체: 달력에 박람회 없음
    // 관리자·'박람회 일정' 권한이 있는 실장은 전부 (등록·관리하는 사람), 그 외는 본인 포함·본인이 등록한 것만
    const all = user.role === ROLES.ADMIN || can(user, 'fair.manage');
    const mine = (f) => all || (f.staffIds || []).includes(user.id) || f.createdBy === user.id;
    return (companyOf(db, user)?.fairs || [])
      .filter((f) => mine(f) && fairInRange(f, from, to))
      .sort(sortFairs)
      .map((f) => fairView(db, f));
  },

  // 등록(id 없음) / 수정(id 있음)
  async save(data = {}) {
    const { db, user } = await authorize('fair.manage');
    requireFeature(db, user, 'fair');
    const company = companyOf(db, user);
    const date = String(data.date || '');
    const endDate = data.endDate ? String(data.endDate) : '';
    if (!isDateKey(date)) throw new ApiError('박람회 날짜를 골라 주세요.');
    if (endDate && (!isDateKey(endDate) || endDate < date)) throw new ApiError('끝나는 날짜는 시작 날짜와 같거나 뒤여야 합니다.');
    let name = String(data.name || '').trim().slice(0, 60);
    let place = String(data.place || '').trim().slice(0, 60);
    if (!name && place) [name, place] = [place, '']; // 예전 화면(장소 한 칸)에서 보낸 경우
    if (!name) throw new ApiError('박람회 이름을 적어 주세요. (예: 지제역 필해링턴)');
    const staffIds = [...new Set((Array.isArray(data.staffIds) ? data.staffIds : []).map(Number))].filter((id) =>
      db.users.some((u) => u.id === id && u.companyId === user.companyId && u.role !== ROLES.SUPER),
    );
    const engineerIds = [...new Set((Array.isArray(data.engineerIds) ? data.engineerIds : []).map(Number))].filter((id) =>
      db.engineers.some((e) => e.id === id && e.companyId === user.companyId),
    );
    if (!staffIds.length && !engineerIds.length) throw new ApiError('박람회에 가는 기사를 한 명 이상 골라 주세요.');
    company.fairs = company.fairs || [];
    const fields = { date, endDate: endDate && endDate !== date ? endDate : '', name, place, staffIds, engineerIds, updatedAt: nowIso() };
    let fair;
    if (data.id) {
      fair = company.fairs.find((f) => f.id === Number(data.id));
      if (!fair) throw new ApiError('박람회 일정을 찾을 수 없습니다.', 'NOT_FOUND');
      Object.assign(fair, fields);
    } else {
      fair = { id: Math.max(0, ...company.fairs.map((f) => f.id)) + 1, ...fields, createdBy: user.id, createdAt: nowIso() };
      company.fairs.push(fair);
    }
    saveDb(db);
    return fairView(db, fair);
  },

  // 박람회 지우기
  async remove(id) {
    const { db, user } = await authorize('fair.manage');
    requireFeature(db, user, 'fair');
    const company = companyOf(db, user);
    const before = (company.fairs || []).length;
    company.fairs = (company.fairs || []).filter((f) => f.id !== Number(id));
    if (company.fairs.length === before) throw new ApiError('박람회 일정을 찾을 수 없습니다.', 'NOT_FOUND');
    saveDb(db);
  },
};

// ============================================================
// 기사모바일 (기사 계정 전용)   /api/engineer-app/*
// ============================================================

// 기사 화면용 일정 한 건 모양
function mySchedule(db, me, c, s, stepIndex) {
  const a = calcAmounts(c);
  return {
    contractId: c.id,
    no: numberOf(db, c),
    engineerNote: c.engineerNote || '',
    stepIndex,
    date: s.date,
    time: s.time,
    ampm: s.ampm,
    memo: s.memo,
    mobileStatus: s.mobileStatus || '',
    mobileMemo: s.mobileMemo || '',
    reportedAt: s.reportedAt,
    scope: scopeOf(c), // 시공완료 보고 때 체크할 시공 범위
    workRecord: s.workRecord || null,
    viaTeam: s.assignType === 'team',
    ...assigneeOf(db, s),
    category: c.category,
    workType: c.workType,
    status: c.status,
    customerName: c.customerName,
    customerPhone: c.customerPhone,
    address: formatAddress(c),
    aptName: c.aptName || '', // [지도] 검색용 (동·호 없이)
    items: [...(c.lineItems || []).map((l) => `${l.name}${l.qty > 1 ? ` x${l.qty}` : ''}`), c.items].filter(Boolean).join('\n'),
    balance: a.balance, // 현장 잔금 수령용
  };
}

// 같은 계약자·현장 (계약 상세 묶음과 같은 기준)
const siteKey = (c) => [c.customerId, c.aptName, c.dong, c.ho].join('|');

// 기사 화면용 계약 모양 (잔금 받기용 금액 요약 포함)
function engineerContractView(db, me, c) {
  const a = calcAmounts(c);
  return {
    id: c.id,
    no: numberOf(db, c),
    brand: c.brand,
    category: c.category,
    receptionType: c.receptionType || '',
    workType: c.workType,
    status: c.status,
    completedDate: c.completedDate || '',
    contractDate: c.contractDate,
    ownerName: db.users.find((u) => u.id === c.ownerId)?.name || '',
    customerName: c.customerName,
    customerPhone: c.customerPhone,
    customerPhone2: c.customerPhone2 || '',
    aptName: c.aptName || '',
    dong: c.dong || '',
    ho: c.ho || '',
    aptType: c.aptType || '',
    area: c.area || '',
    address: formatAddress(c),
    aptName: c.aptName || '', // [지도] 검색용 (동·호 없이)
    moveInDate: c.moveInDate || '',
    lineItems: (c.lineItems || []).map((l) => ({ name: l.name, detail: l.detail || '', qty: l.qty, ...(l.kind ? { kind: l.kind } : {}) })),
    items: c.items || '',
    customerNote: c.customerNote || '',
    engineerNote: c.engineerNote || '',
    links: c.links || [], // 세대 참고 링크
    paperPhotoCount: c.paperPhotoCount || 0, // 실물 계약서 사진 수 (사진은 paperPhotos 로 따로)
    drawingCount: (c.drawings || []).length, // 도면 수 (기능 drawingField — 도면은 engineerApp.drawings 로 따로)
    install: contractInstallCount(c), // 설치 체크 { done, total }
    confirm: workConfirmView(companyOf(db, me), c), // 시공 확인 서명 (기능 workConfirm)
    amounts: { actual: a.actual - a.canceled, paid: a.paid - a.refund, balance: a.balance }, // 현장 잔금 수령용 요약
    schedules: c.schedules.map((s, i) => ({
      stepIndex: i,
      mine: isMine(me, s),
      date: s.date,
      time: s.time,
      ampm: s.ampm,
      memo: isMine(me, s) ? s.memo || '' : '',
      assigneeName: assigneeOf(db, s).assigneeName,
      mobileStatus: s.mobileStatus || '',
      mobileMemo: isMine(me, s) ? s.mobileMemo || '' : '',
      reportedAt: s.reportedAt,
      photoCount: s.photoCount || 0, // 시공 사진 장수 (사진은 stepPhotos 로 따로)
      ...(isMine(me, s) ? { scope: scopeOf(c), workRecord: s.workRecord || null } : {}),
    })),
  };
}

// ---------------- 바뀐 일정 표시 (기능 scheduleNotice) ----------------
//   계약의 engSeen: { [기사번호]: { [회차]: '날짜|시간' } } — 기사가 [확인했어요]를 누른 때의 일정
//   지금 일정과 다르면 '바뀜', 확인한 적 없으면 '새 일정', 확인했는데 내 일정이 아니게 되면(옮김·취소·삭제) '빠짐'
//   오늘 이후 일정만 (끝난 회차 제외)
function scheduleNoticesOf(db, me) {
  const day = today();
  const out = [];
  db.contracts.forEach((c) => {
    if (c.companyId !== me.companyId) return;
    const live = !c.deletedAt && c.status !== '취소';
    const seen = c.engSeen?.[me.engineerId] || {};
    const steps = c.schedules || [];
    const base = { contractId: c.id, category: c.category || '', customerName: c.customerName || '' };
    steps.forEach((s, i) => {
      if (!live || !isMine(me, s) || !s.date || s.date < day || s.mobileStatus === '시공완료' || c.status === '시공완료') return;
      const sig = seenSig(s);
      if (seen[i] === sig) return;
      out.push({ ...base, stepIndex: i, kind: seen[i] ? 'changed' : 'new', sig, date: s.date, time: timeLabel(s) || '', before: seen[i] ? seenText(seen[i]) : null, address: formatAddress(c) });
    });
    Object.entries(seen).forEach(([i, sig]) => {
      const s = steps[i];
      if (seenText(sig).date < day || (live && s?.date && isMine(me, s))) return;
      out.push({ ...base, stepIndex: Number(i), kind: 'gone', sig: '', date: seenText(sig).date, time: seenText(sig).time, before: null, address: '' });
    });
  });
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.contractId - b.contractId);
}

// 내 일정인지 (팀 배정이면 내 팀)
function isMine(me, s) {
  return s.assignType === 'team' ? !!me.teamId && s.teamId === me.teamId : s.engineerId === me.engineerId;
}

// 기사모바일 AS 의 보증 판단 (기능 asWarranty, 접수일 기준)
const asWarranty = (db, user, c, l) => {
  const company = companyOf(db, user);
  return hasFeature(company, 'asWarranty') ? { warranty: judgeWarranty(warrantyOf(c, company.warranty), l.date || today()) } : {};
};

export const engineerApp = {
  ...engineerMaterials, // 자재 요청 (기능 materialRequest)
  ...engineerSettle, // 품목 완료 사진·내 정산 (기능 engineerSettle)
  // 내 일정 목록 (기간)
  async mySchedules({ from, to } = {}) {
    const { db, user } = await authorizeEngineer();
    const out = [];
    activeContracts(db, user.companyId).forEach((c) =>
      c.schedules.forEach((s, i) => {
        if (s.date && inRange(s.date, from, to) && isMine(user, s)) out.push(mySchedule(db, user, c, s, i));
      }),
    );
    // 방문일을 등록한 내 AS 도 일정에 (카드에 'AS' 표시)
    if (hasFeature(companyOf(db, user), 'asEngineer')) {
      activeContracts(db, user.companyId).forEach((c) =>
        (c.asLogs || []).forEach((l, asIndex) => {
          // 완료된 AS 도 그날 일정에 남김 (보고 결과 확인용) — 담당이 바뀐 회차는 빠짐
          if (l.engineerId !== user.engineerId || !l.visitDate || !inRange(l.visitDate, from, to)) return;
          out.push({
            isAs: true,
            asIndex,
            stepIndex: -1,
            contractId: c.id,
            date: l.visitDate,
            time: l.visitTime || '',
            category: c.category,
            workType: 'AS',
            customerName: c.customerName,
            customerPhone: c.customerPhone,
            address: formatAddress(c),
            aptName: c.aptName || '',
            request: l.request,
            ...asWarranty(db, user, c, l),
            photoCount: l.photoCount || 0,
            mobileStatus: l.mobileStatus || '',
            mobileMemo: l.mobileMemo || '',
            reportedAt: l.reportedAt || '',
            doneAt: l.doneAt || '',
          });
        }),
      );
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''));
  },

  // 아직 확인 안 한 새 일정·바뀐 일정·빠진 일정 (기능 scheduleNotice)
  async scheduleNotices() {
    const { db, user } = await authorizeEngineer();
    if (!hasFeature(companyOf(db, user), 'scheduleNotice')) return [];
    return scheduleNoticesOf(db, user);
  },

  // [확인했어요]: items [{ contractId, stepIndex, sig }] — 화면을 연 뒤 또 바뀐 일정은 확인으로 치지 않음 → 남은 목록
  //   contractIds: 그 계약들만 읽으려고 앞에 따로 받음 (handler 의 FOCUS_CALLS)
  async ackSchedules(contractIds, items = []) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, 'scheduleNotice');
    const now = new Map(scheduleNoticesOf(db, user).map((n) => [`${n.contractId}:${n.stepIndex}`, n]));
    let n = 0;
    (Array.isArray(items) ? items : []).slice(0, 300).forEach((x) => {
      const hit = now.get(`${Number(x?.contractId)}:${Number(x?.stepIndex)}`);
      if (!hit || hit.sig !== String(x.sig || '')) return;
      const c = db.contracts.find((k) => k.id === hit.contractId);
      const mine = { ...(c.engSeen?.[user.engineerId] || {}) };
      if (hit.kind === 'gone') delete mine[hit.stepIndex];
      else mine[hit.stepIndex] = hit.sig;
      c.engSeen = { ...c.engSeen, [user.engineerId]: mine };
      n += 1;
    });
    if (n) saveDb(db);
    return scheduleNoticesOf(db, user);
  },

  // 시공 확인 서명 (기능 workConfirm): 내 계약의 시공이 끝났으면 고객이 기사 휴대폰에 서명
  async confirmWork(contractId, input) {
    const { db, user } = await authorizeEngineer();
    const c = db.contracts.find((x) => x.id === Number(contractId) && x.companyId === user.companyId && !x.deletedAt);
    if (!c || !c.schedules.some((s) => isMine(user, s))) throw new ApiError('본인에게 배정된 계약이 아닙니다.', 'FORBIDDEN');
    saveWorkConfirm(db, c, input, { via: 'engineer', by: user.name });
    saveDb(db);
    return workConfirmView(companyOf(db, user), c);
  },

  // 계약 상세 (기사 본인에게 배정된 계약만) — 실장 계약 상세처럼 같은 계약자·현장 시공 묶음으로
  //   단가·입금 상세(카드번호 등)·내부 메모·상담내역·변경이력은 보내지 않음
  async contract(contractId) {
    const { db, user } = await authorizeEngineer();
    const assigned = (c) => c.companyId === user.companyId && !c.deletedAt && c.schedules.some((s) => isMine(user, s));
    const base = db.contracts.find((x) => x.id === Number(contractId));
    if (!base || !assigned(base)) throw new ApiError('본인에게 배정된 계약이 아닙니다.', 'FORBIDDEN');
    const key = siteKey(base);
    const contracts = db.contracts
      .filter((c) => assigned(c) && siteKey(c) === key)
      .sort((x, y) => x.id - y.id)
      .map((c) => engineerContractView(db, user, c));
    return { selectedId: base.id, contracts };
  },

  // 실물(종이) 계약서 사진 — 본인에게 배정된 계약만 (보기 전용)
  async paperPhotos(contractId) {
    const { db, user } = await authorizeEngineer();
    const c = db.contracts.find((x) => x.id === Number(contractId));
    if (!c || c.companyId !== user.companyId || c.deletedAt || !c.schedules.some((s) => isMine(user, s))) {
      throw new ApiError('본인에게 배정된 계약이 아닙니다.', 'FORBIDDEN');
    }
    return (db.paymentReceipts || [])
      .filter((r) => r.contractId === c.id && r.kind === 'contractPaper')
      .sort((x, y) => x.id - y.id)
      .map((r) => ({ id: r.id, image: r.image }));
  },

  // ---------------- AS (기능 asEngineer) ----------------
  // 나에게 맡겨진 처리 중인 AS (사무실이 AS 접수 때 담당 기사로 고른 것)
  async myAs() {
    const { db, user } = await authorizeEngineer();
    if (!hasFeature(companyOf(db, user), 'asEngineer') || !hasFeature(companyOf(db, user), 'as')) return [];
    const out = [];
    db.contracts.forEach((c) => {
      if (c.companyId !== user.companyId || c.deletedAt) return;
      (c.asLogs || []).forEach((l, asIndex) => {
        if (l.doneAt || l.engineerId !== user.engineerId) return;
        out.push({
          contractId: c.id,
          asIndex,
          date: l.date,
          request: l.request,
          ...asWarranty(db, user, c, l),
          photoCount: l.photoCount || 0,
          visitDate: l.visitDate || '',
          visitTime: l.visitTime || '',
          category: c.category,
          brand: c.brand,
          customerName: c.customerName,
          customerPhone: c.customerPhone,
          customerPhone2: c.customerPhone2 || '',
          address: formatAddress(c),
          aptName: c.aptName || '',
        });
      });
    });
    return out.sort((a, b) => (a.visitDate ? 1 : 0) - (b.visitDate ? 1 : 0) || a.date.localeCompare(b.date));
  },

  // AS 방문일 등록 (담당 기사 본인만) — 사무실 AS관리 목록·변경이력에 표시
  async setAsVisit(contractId, asIndex, { date, time } = {}) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, 'asEngineer');
    const c = db.contracts.find((x) => x.id === Number(contractId) && x.companyId === user.companyId && !x.deletedAt);
    const entry = c?.asLogs?.[Number(asIndex)];
    if (!entry || entry.engineerId !== user.engineerId) throw new ApiError('나에게 맡겨진 AS 가 아닙니다.', 'FORBIDDEN');
    if (entry.doneAt) throw new ApiError('이미 완료된 AS 입니다.');
    if (!isDateKey(date)) throw new ApiError('방문 날짜를 골라 주세요.');
    const t = /^\d{2}:\d{2}$/.test(String(time || '')) ? String(time) : '';
    const before = [entry.visitDate, entry.visitTime].filter(Boolean).join(' ');
    entry.visitDate = date;
    entry.visitTime = t;
    if (c.asInfo && Number(asIndex) === c.asLogs.length - 1) c.asInfo = { ...entry };
    addHistory(c, user, 'AS 방문일 등록', [{ label: `AS ${Number(asIndex) + 1}회 방문`, from: before, to: [date, t].filter(Boolean).join(' ') }]);
    saveDb(db);
    return { visitDate: entry.visitDate, visitTime: entry.visitTime };
  },

  // AS 를 다른 기사에게 넘기기 (담당 기사 본인만) — 방문일은 새 기사가 다시 정함
  async transferAs(contractId, asIndex, engineerId) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, 'asEngineer');
    const c = db.contracts.find((x) => x.id === Number(contractId) && x.companyId === user.companyId && !x.deletedAt);
    const entry = c?.asLogs?.[Number(asIndex)];
    if (!entry || entry.engineerId !== user.engineerId) throw new ApiError('나에게 맡겨진 AS 가 아닙니다.', 'FORBIDDEN');
    if (entry.doneAt) throw new ApiError('이미 완료된 AS 입니다.');
    const to = db.engineers.find((e) => e.id === Number(engineerId) && e.companyId === user.companyId && e.active !== false);
    if (!to || to.id === user.engineerId) throw new ApiError('넘길 기사님을 골라 주세요.');
    const from = entry.engineerName || '';
    Object.assign(entry, { engineerId: to.id, engineerName: to.name, visitDate: '', visitTime: '' });
    if (c.asInfo && Number(asIndex) === c.asLogs.length - 1) c.asInfo = { ...entry };
    addHistory(c, user, 'AS 담당 기사 변경', [{ label: `AS ${Number(asIndex) + 1}회 담당`, from, to: to.name }]);
    saveDb(db);
    return { engineerName: to.name };
  },

  // AS 현장 보고 (담당 기사 본인만, 기능 asReport) — 상태 + 메모, '시공완료'면 그 회차 AS 완료
  async reportAs(contractId, asIndex, { mobileStatus, memo } = {}) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, 'asEngineer');
    requireFeature(db, user, 'asReport');
    const c = db.contracts.find((x) => x.id === Number(contractId) && x.companyId === user.companyId && !x.deletedAt);
    const idx = Number(asIndex);
    const entry = c?.asLogs?.[idx];
    if (!entry || entry.engineerId !== user.engineerId) throw new ApiError('나에게 맡겨진 AS 가 아닙니다.', 'FORBIDDEN');
    if (entry.doneAt) throw new ApiError('이미 완료된 AS 입니다.');
    if (mobileStatus && !MOBILE_STATUS.includes(mobileStatus)) throw new ApiError('상태를 선택해 주세요.');
    const before = entry.mobileStatus || '입력 전';
    entry.mobileStatus = mobileStatus || '';
    entry.mobileMemo = String(memo || '').trim().slice(0, 500);
    entry.reportedAt = nowIso();
    entry.reportedBy = user.name;
    const fields = [{ label: `AS ${idx + 1}회 기사 보고`, from: before, to: entry.mobileStatus || '입력 전' }];
    if (entry.mobileMemo) fields.push({ label: '메모', from: '', to: entry.mobileMemo });
    const done = entry.mobileStatus === '시공완료';
    if (done) {
      entry.doneAt = today();
      entry.doneBy = user.name;
      fields.push({ label: `AS ${idx + 1}회`, from: '처리 중', to: '완료' });
    }
    if (c.asInfo && idx === c.asLogs.length - 1) c.asInfo = done ? null : { ...entry };
    addHistory(c, user, done ? 'AS 완료 (기사 보고)' : 'AS 기사 보고', fields);
    saveDb(db);
    return { mobileStatus: entry.mobileStatus, doneAt: entry.doneAt || '' };
  },

  // AS 넘길 때 고를 다른 기사님 (이름만)
  async colleagues() {
    const { db, user } = await authorizeEngineer();
    return db.engineers
      .filter((e) => e.companyId === user.companyId && e.active !== false && e.id !== user.engineerId)
      .map((e) => ({ id: e.id, name: e.name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  },

  // 도면 보기 + 설치 체크 (기능 drawingField) — 본인에게 배정된 계약만
  //   그림·아이콘·글자만 (회로·치수·메모 같은 사무실 표시는 뺌), 아이콘마다 설치했는지
  async drawings(contractId) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, 'drawings');
    requireFeature(db, user, 'drawingField');
    const c = db.contracts.find((x) => x.id === Number(contractId) && x.companyId === user.companyId && !x.deletedAt);
    if (!c || !c.schedules.some((s) => isMine(user, s))) throw new ApiError('본인에게 배정된 계약이 아닙니다.', 'FORBIDDEN');
    return fieldDrawings(db, c);
  },

  // 도면 아이콘에 이어진 제품의 사진·사양 (기능 fieldProduct) — 금액은 보내지 않음
  async drawingLines(contractId) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, 'drawings');
    requireFeature(db, user, 'fieldProduct');
    const c = db.contracts.find((x) => x.id === Number(contractId) && x.companyId === user.companyId && !x.deletedAt);
    if (!c || !c.schedules.some((s) => isMine(user, s))) throw new ApiError('본인에게 배정된 계약이 아닙니다.', 'FORBIDDEN');
    return productLines(db, c);
  },

  // 설치 체크: iconIds 를 설치함(on) / 취소 → { done, total }
  async checkInstall(contractId, drawingId, iconIds = [], on = true) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, 'drawings');
    requireFeature(db, user, 'drawingField');
    const c = db.contracts.find((x) => x.id === Number(contractId) && x.companyId === user.companyId && !x.deletedAt);
    if (!c || !c.schedules.some((s) => isMine(user, s))) throw new ApiError('본인에게 배정된 계약이 아닙니다.', 'FORBIDDEN');
    const n = setInstalled(user, c, drawingId, iconIds, !!on);
    // 기능 installSettle: 품목 줄의 아이콘을 모두 설치 체크하면 정산에서 그 줄 완료 (사진 없이도)
    const co = companyOf(db, user);
    if (hasFeature(co, 'engineerSettle') && hasFeature(co, 'installSettle')) n.lineDone = syncInstallDone(user, c);
    saveDb(db);
    return n;
  },

  // 시공 사진 (기능 stepPhotos): 보기는 본인에게 배정된 계약의 모든 회차, 올리기·지우기는 본인 회차만 (지우기는 본인이 올린 사진만)
  async stepPhotos(contractId, stepIndex) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, 'stepPhotos');
    const c = db.contracts.find((x) => x.id === Number(contractId) && x.companyId === user.companyId && !x.deletedAt);
    if (!c || !c.schedules.some((s) => isMine(user, s))) throw new ApiError('본인에게 배정된 계약이 아닙니다.', 'FORBIDDEN');
    return listStepPhotos(db, c, stepIndex);
  },

  // 시공 사진 올리기 (기사)
  async addStepPhotos(contractId, stepIndex, photos = []) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, 'stepPhotos');
    const c = db.contracts.find((x) => x.id === Number(contractId) && x.companyId === user.companyId && !x.deletedAt);
    const s = c?.schedules?.[Number(stepIndex)];
    if (!s || !isMine(user, s)) throw new ApiError('본인에게 배정된 일정이 아닙니다.', 'FORBIDDEN');
    const before = s.photoCount || 0;
    const count = addStepPhotos(db, user, c, stepIndex, photos);
    if (count !== before) addHistory(c, user, '시공 사진 (기사)', [{ label: `${Number(stepIndex) + 1}차 사진`, from: `${before}장`, to: `${count}장` }]);
    saveDb(db);
    return { photoCount: count };
  },

  // 시공 사진 설명 고치기 (기사)
  async updateStepPhoto(contractId, photoId, note = {}) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, 'stepPhotos');
    const c = db.contracts.find((x) => x.id === Number(contractId) && x.companyId === user.companyId && !x.deletedAt);
    if (!c || !c.schedules.some((s) => isMine(user, s))) throw new ApiError('본인에게 배정된 계약이 아닙니다.', 'FORBIDDEN');
    updateStepPhoto(db, user, c, photoId, note, { onlyMine: true });
    saveDb(db);
    return { ok: true };
  },

  // 시공 사진 지우기 (기사)
  async removeStepPhoto(contractId, photoId) {
    const { db, user } = await authorizeEngineer();
    requireFeature(db, user, 'stepPhotos');
    const c = db.contracts.find((x) => x.id === Number(contractId) && x.companyId === user.companyId && !x.deletedAt);
    if (!c || !c.schedules.some((s) => isMine(user, s))) throw new ApiError('본인에게 배정된 계약이 아닙니다.', 'FORBIDDEN');
    const i = removeStepPhoto(db, user, c, photoId, { onlyMine: true });
    saveDb(db);
    return { photoCount: c.schedules[i]?.photoCount || 0 };
  },

  // AS 사진 (나에게 맡겨진 AS 회차만)
  async asPhotos(contractId, asIndex) {
    const { db, user } = await authorizeEngineer();
    const c = db.contracts.find((x) => x.id === Number(contractId) && x.companyId === user.companyId && !x.deletedAt);
    const entry = c?.asLogs?.[Number(asIndex)];
    if (!entry || entry.engineerId !== user.engineerId) throw new ApiError('나에게 맡겨진 AS 가 아닙니다.', 'FORBIDDEN');
    return (db.paymentReceipts || [])
      .filter((r) => r.contractId === c.id && r.kind === 'asPhoto' && Number(r.asIndex) === Number(asIndex))
      .sort((x, y) => x.id - y.id)
      .map((r) => ({ id: r.id, image: r.image }));
  },

  // 기사 현장 보고 → 계약서 '모바일웹 ①②③' 에 표시
  // 시공완료 보고: done(한 범위)·undone(못 한 범위)·material(사용 자재·색상) → 회차의 '시공 기록'(누가·언제·무엇을·무엇으로)
  //   note: 체크로 애매한 부분을 직접 적은 글 (예: 샤워벽은 절반만, 나머지 다음 방문)
  //   items: [{ text, done, material, worker }] 항목별 완료·자재·작업자(팀장), helpers: 함께한 팀장·작업자
  //   material + color: 자재와 번호(색상) — 예: 크린파파 위너스 + 101 → '크린파파 위너스 101번'
  async report({ contractId, stepIndex, mobileStatus, memo, done, undone, material, color, note, items, helpers }) {
    const { db, user } = await authorizeEngineer();
    const c = db.contracts.find((x) => x.id === Number(contractId) && x.companyId === user.companyId && !x.deletedAt);
    const s = c?.schedules[stepIndex];
    if (!s || !isMine(user, s)) throw new ApiError('본인에게 배정된 일정이 아닙니다.', 'FORBIDDEN');
    if (mobileStatus && !MOBILE_STATUS.includes(mobileStatus)) throw new ApiError('상태를 선택해 주세요.');
    const before = s.mobileStatus || '입력 전';
    s.mobileStatus = mobileStatus || '';
    s.mobileMemo = memo || '';
    s.reportedAt = nowIso();
    s.reportedBy = user.name;
    const str = (v, n) => String(v || '').trim().slice(0, n);
    const texts = (v) => (Array.isArray(v) ? v.map((x) => str(x, 200)).filter(Boolean).slice(0, 100) : []);
    const list = Array.isArray(items)
      ? items
          .slice(0, 100)
          .map((x) => ({ text: str(x?.text, 200), done: x?.done !== false, material: str(x?.material, 100), color: str(x?.color, 30), worker: str(x?.worker, 50) }))
          .filter((x) => x.text)
      : null;
    const has = list || Array.isArray(done) || Array.isArray(undone) || material || note || helpers;
    const record =
      s.mobileStatus === '시공완료' && has && hasFeature(companyOf(db, user), 'workRecord')
        ? {
            ...(list ? { items: list } : {}),
            done: list ? list.filter((x) => x.done).map((x) => x.text) : texts(done),
            undone: list ? list.filter((x) => !x.done).map((x) => x.text) : texts(undone),
            material: str(material, 500),
            color: str(color, 30),
            helpers: str(helpers, 200),
            note: str(note, 1000),
            by: user.name,
            at: s.reportedAt,
          }
        : null;
    if (record) s.workRecord = record;
    else delete s.workRecord; // 시공완료가 아니면 예전 기록은 지움 (헷갈리지 않게)
    const fields = [{ label: `모바일웹 ${stepIndex + 1}`, from: before, to: s.mobileStatus || '입력 전' }];
    if (record) {
      const line = (x) => [x.text, x.material || x.color ? materialText(x.material, x.color) : materialText(record.material, record.color), x.worker].filter(Boolean).join(' / ');
      fields.push({ label: '완료', from: '', to: (list ? list.filter((x) => x.done).map(line) : record.done).join(', ') || '-' });
      if (record.undone.length) fields.push({ label: '미시공', from: '', to: record.undone.join(', ') });
      if (record.helpers) fields.push({ label: '함께한 사람', from: '', to: record.helpers });
      if (record.material || record.color) fields.push({ label: '자재', from: '', to: materialText(record.material, record.color) });
      if (record.note) fields.push({ label: '시공 내용', from: '', to: record.note });
    }
    addHistory(c, user, `기사 보고 (${stepIndex + 1}차)`, fields);
    saveDb(db);
    return mySchedule(db, user, c, s, stepIndex);
  },

  // 내 박람회 일정 (본인이 포함된 것만)
  async myFairs({ from, to } = {}) {
    const { db, user } = await authorizeEngineer();
    if (!hasFeature(companyOf(db, user), 'fair')) return [];
    return (companyOf(db, user)?.fairs || [])
      .filter((f) => (f.engineerIds || []).includes(user.engineerId) && fairInRange(f, from, to))
      .sort(sortFairs)
      .map((f) => ({ id: f.id, date: f.date, endDate: f.endDate || '', label: fairLabel(f) }));
  },

  // 내 휴무 목록
  async myOffs({ from, to } = {}) {
    const { db, user } = await authorizeEngineer();
    return db.engineerOffs
      .filter((o) => o.companyId === user.companyId && o.engineerId === user.engineerId && inRange(o.date, from, to))
      .map((o) => offView(db, o));
  },

  // 내 휴무 신청 (지난 날짜는 안 됨)
  async setMyOff({ date, period, reason }) {
    const { db, user } = await authorizeEngineer();
    if (date < today()) throw new ApiError('지난 날짜는 휴무를 등록할 수 없습니다.');
    return setOff(db, user.companyId, user.engineerId, { date, period, reason }, user);
  },

  // 내 휴무 취소 (지난 날짜는 안 됨)
  async cancelMyOff(date) {
    const { db, user } = await authorizeEngineer();
    if (date < today()) throw new ApiError('지난 날짜의 휴무는 취소할 수 없습니다.');
    removeOff(db, user.companyId, user.engineerId, date);
  },
};
