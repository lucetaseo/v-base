// 일정 달력 화면 (상단 메뉴 [일정관리])
// 달력(담당별 건수) + 고른 날짜의 상세일정 · 기사 배정 · 휴무 · 박람회 · 엑셀 내려받기
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  contracts as contractApi,
  engineerOffs as offApi,
  fairs as fairApi,
  engineers as engineerApi,
  schedules as scheduleApi,
  teams as teamApi,
} from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { ASSIGN_TYPES, currentCategories, currentHasFeature, DEFAULT_SCHEDULE_SETTINGS, OFF_LABEL, TEAM_COLORS, teamColor, WORK_STATUS } from '../constants.js';
import { confirmOverlap } from '../utils/overlap.js';
import { calcAmounts, offBlocks, slotOf, teamOffStatus, timeFieldsOf, timeLabel, timeOptions, timeValueOf } from '../utils/contract.js';
import { WEEKDAYS, formatKoreanDate, toDateKey, today } from '../utils/date.js';
import { formatAddress, won } from '../utils/format.js';
import { downloadExcel } from '../utils/excel.js';
import KakaoModal from './KakaoModal.jsx';
import WorkRecord from './WorkRecord.jsx';
import ContractViewModal from './ContractViewModal.jsx';
import OffModal from './OffModal.jsx';
import FairModal from './FairModal.jsx';
import { backdrop } from '../utils/backdrop.js';
import { navigateForward } from '../router.js';
import { useRefreshOnReturn } from '../utils/useRefreshOnReturn.js';

// 달력 칸에 붙이는 시공 구분 한 글자 (줄눈 → '줄)')
const CATEGORY_SHORT = { 청소: '청', 줄눈: '줄', 나노코팅: '나', 탄성: '탄', 새집증후군: '새', 페인트: '페', 기타: '기' };
const short = (category) => (CATEGORY_SHORT[category] ? `${CATEGORY_SHORT[category]})` : '');
// 이름 앞에 이미 "줄)"·"탄,줄)" 같은 표시가 있으면 구분 표시를 또 붙이지 않음 ("줄)줄)공두환" 방지)
const HAS_PREFIX = /^[가-힣,]+\)/;
const withShort = (category, name) => (HAS_PREFIX.test(name || '') ? name : `${short(category)}${name}`);

const FAIR_ONLY = '__fair'; // 첫 칸 '박람회' (박람회 일정만 보기)

// 고른 거르기(구분·기사·상태)는 이 탭에서 기억 — 배정하러 계약 화면에 갔다 와도 '전체'로 풀리지 않게
const FILTER_KEY = 'vb.scheduleFilter';
const EMPTY_FILTER = { category: '', engineerId: '', status: '', view: '' };
// 이 탭에 기억해 둔 거르기 읽기 (없으면 빈 값)
function savedFilter() {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(FILTER_KEY) || 'null');
    return v && typeof v === 'object' ? { ...EMPTY_FILTER, ...v } : null;
  } catch {
    return null;
  }
}

// 일정관리 화면 본체
export default function ScheduleManagement() {
  const { company, can, handleError } = useAuth();
  const showAmount = can('contract.amount');
  const canEdit = can('schedule.edit');
  const settings = { ...DEFAULT_SCHEDULE_SETTINGS, ...(company?.scheduleSettings || {}) };
  const now = new Date();
  // 계약 수정 화면에 갔다가 뒤로 오면 보던 달·날짜로 복원
  const saved = window.history.state?.schedule;
  const [year, setYear] = useState(saved?.year || now.getFullYear());
  const [month, setMonth] = useState(saved?.month || now.getMonth() + 1);
  const [selectedDate, setSelectedDate] = useState(saved?.selectedDate || null);
  const [items, setItems] = useState([]);
  const [offs, setOffs] = useState([]);
  const [fairList, setFairList] = useState([]); // 박람회 일정 (달력에 초록색)
  const [fairEdit, setFairEdit] = useState(null); // { fair } 또는 { date } — 박람회 팝업
  const [engineers, setEngineers] = useState([]);
  const [crewTeams, setCrewTeams] = useState([]);
  const [filter, setFilter] = useState(() => ({ ...EMPTY_FILTER, ...(saved?.filter || savedFilter() || {}) }));
  useEffect(() => {
    try {
      window.sessionStorage.setItem(FILTER_KEY, JSON.stringify(filter));
    } catch {
      // 저장이 막힌 브라우저(사생활 보호 모드 등)는 기억만 못 함
    }
  }, [filter]);

  const [editItem, setEditItem] = useState(null);
  const [notifyItem, setNotifyItem] = useState(null);
  const [viewId, setViewId] = useState(null);
  const [offTarget, setOffTarget] = useState(null); // { date, engineerId }
  // 일정 달력 개선 (기능 scheduleBoard): 팀 색 · 그날 담당별로 골라 보기 · 세대 정보 펼치기 · 일정 메모
  const teamColorOn = currentHasFeature('scheduleTeamColor'); // 세부 기능 (큰 기능 scheduleBoard 가 꺼지면 모두 꺼짐)
  const whoOn = currentHasFeature('scheduleWhoFilter');
  const memoOn = currentHasFeature('scheduleMemo');
  const unitOn = currentHasFeature('scheduleUnitInfo');
  const tidy = currentHasFeature('uiTidy'); // 화면 보기 편하게: 기사 칸 한 줄 (이름 … + 건수)
  const [who, setWho] = useState(''); // 상세일정에서 고른 담당 (빈 값 = 전체)
  const [openRow, setOpenRow] = useState(''); // 세대 정보를 펼친 줄
  const [memoEdit, setMemoEdit] = useState(null); // { contractId, text }
  useEffect(() => {
    setWho('');
    setOpenRow('');
    setMemoEdit(null);
  }, [selectedDate]);

  const monthStart = toDateKey(new Date(year, month - 1, 1));
  const monthEnd = toDateKey(new Date(year, month, 0));

  const load = useCallback(async () => {
    try {
      const { view, ...query } = filter;
      if (query.category === FAIR_ONLY) query.category = ''; // 박람회만 보기: 시공 일정은 거르지 않고 화면에서 숨김
      const [sch, off, fr] = await Promise.all([
        scheduleApi.list({ from: monthStart, to: monthEnd, ...query }),
        offApi.list({ from: monthStart, to: monthEnd, engineerId: filter.engineerId === 'none' ? '' : filter.engineerId }),
        fairApi.list({ from: monthStart, to: monthEnd }).catch(() => []),
      ]);
      setItems(sch);
      setOffs(off);
      setFairList(fr);
    } catch (e) {
      handleError(e);
    }
  }, [monthStart, monthEnd, filter, handleError]);

  useEffect(() => {
    load();
  }, [load]);
  useRefreshOnReturn(load); // 기사가 휴대폰에서 등록한 휴무도 다시 보면 반영
  // 위쪽 [박람회 일정 등록]으로 저장하면 달력도 바로 다시 불러옴
  useEffect(() => {
    window.addEventListener('vb:fairs-changed', load);
    return () => window.removeEventListener('vb:fairs-changed', load);
  }, [load]);

  useEffect(() => {
    engineerApi.list().then(setEngineers).catch(() => {});
    teamApi.list().then((t) => setCrewTeams(t.filter((x) => x.kind === '시공팀'))).catch(() => {});
  }, []);

  // 달 넘기기
  const moveMonth = (delta) => {
    const d = new Date(year, month - 1 + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth() + 1);
    setSelectedDate(null);
  };

  // 오늘 날짜로
  const goToday = () => {
    setYear(now.getFullYear());
    setMonth(now.getMonth() + 1);
    setSelectedDate(today());
  };

  // 첫 칸(전체·줄눈·청소…)에서 '박람회'를 고르면 박람회만 / 셋째 칸(구분)에서 시공·휴무를 고르면 박람회는 숨김
  const fairOnly = filter.category === FAIR_ONLY;
  const showWork = !fairOnly && filter.view !== 'off';
  const showOff = !fairOnly && filter.view !== 'work';
  const showFair = !filter.view && (fairOnly || !filter.category);

  const byDate = useMemo(() => {
    const map = {};
    items.forEach((it) => {
      (map[it.date] = map[it.date] || []).push(it);
    });
    return map;
  }, [items]);

  const offsByDate = useMemo(() => {
    const map = {};
    offs.forEach((o) => {
      (map[o.date] = map[o.date] || []).push(o);
    });
    return map;
  }, [offs]);

  // 박람회: 날짜별 (여러 날 박람회는 그 기간 모든 날짜에)
  const fairPeople = (f) => [...(f.engineers || []).map((e) => e.name), ...f.staff.map((s) => s.name)]; // 기사 (예전 박람회는 실장도)
  const fairsOn = (dateKey) => (showFair ? fairList : []).filter((f) => f.date <= dateKey && (f.endDate || f.date) >= dateKey);

  // 담당(기사·팀)별 색: 팀 배정은 그 팀 색, 기사는 소속팀 색 (팀이 없으면 기사 번호 순 색), 미배정은 회색
  const teamById = useMemo(() => Object.fromEntries(crewTeams.map((t) => [t.id, t])), [crewTeams]);
  const engById = useMemo(() => Object.fromEntries(engineers.map((e) => [e.id, e])), [engineers]);
  const whoKey = (it) => (!it.assigneeName ? 'none' : it.assignType === 'team' ? `t${it.teamId}` : `e${it.engineerId}`);
  // 일정 한 건의 색 (담당별)
  const colorOf = (it) => {
    if (!it.assigneeName) return '#9ca3af';
    if (it.assignType === 'team') return teamColor(teamById[it.teamId] || { id: it.teamId });
    const en = engById[it.engineerId];
    if (en?.teamId && teamById[en.teamId]) return teamColor(teamById[en.teamId]);
    return TEAM_COLORS[(Number(it.engineerId) || 0) % TEAM_COLORS.length];
  };

  // 날짜 칸에 "줄)공두환 : 2건" 형태로 담당별 건수 표시 → [이름, 건수, 색]
  const cellSummary = (list) => {
    const counts = {};
    const colors = {};
    list.forEach((it) => {
      const key = it.assigneeName
        ? it.assignType === 'team'
          ? it.teamName
          : withShort(it.contract.category, it.assigneeName)
        : '미배정';
      counts[key] = (counts[key] || 0) + 1;
      colors[key] = colorOf(it);
    });
    return Object.entries(counts)
      .sort((a, b) => (a[0] === '미배정' ? -1 : b[0] === '미배정' ? 1 : a[0].localeCompare(b[0])))
      .map(([k, n]) => [k, n, colors[k]]);
  };

  const cells = [];
  const firstDow = new Date(year, month - 1, 1).getDay();
  const days = new Date(year, month, 0).getDate();
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= days; d++) cells.push(toDateKey(new Date(year, month - 1, d)));

  const dayAll = selectedDate && showWork ? byDate[selectedDate] || [] : [];
  // 그날 담당별 건수 (기능 scheduleBoard — 이름을 누르면 그 담당 것만)
  const dayWho = useMemo(() => {
    const m = new Map();
    dayAll.forEach((it) => {
      const k = whoKey(it);
      const cur = m.get(k) || { key: k, name: it.assigneeName || '미배정', color: colorOf(it), n: 0 };
      cur.n += 1;
      m.set(k, cur);
    });
    return [...m.values()].sort((a, b) => (a.key === 'none' ? -1 : b.key === 'none' ? 1 : a.name.localeCompare(b.name)));
  }, [dayAll, teamById, engById]); // eslint-disable-line react-hooks/exhaustive-deps
  const details = whoOn && who ? dayAll.filter((it) => whoKey(it) === who) : dayAll;
  // 일정 메모 저장
  const saveMemo = async () => {
    try {
      await contractApi.setScheduleMemo(memoEdit.contractId, memoEdit.text);
      setMemoEdit(null);
      load();
    } catch (e) {
      handleError(e);
    }
  };
  const dayOffs = selectedDate && showOff ? offsByDate[selectedDate] || [] : [];

  // ---------- 일정 수정 ----------
  // 계약 수정 권한이 있으면 해당 계약서 수정 화면으로 이동 (저장/취소 후 이 화면으로 돌아옴)
  // 일정 수정 권한만 있으면 기존처럼 날짜·시간·배정만 바꾸는 창
  const canEditContract = can('contract.edit');
  const editSchedule = (row) => {
    if (canEditContract) {
      window.history.replaceState({ ...window.history.state, schedule: { year, month, selectedDate, filter } }, '');
      navigateForward(`/contracts/${row.contract.id}/edit`);
      return;
    }
    openAssign(row);
  };
  // 배정 바꾸기 창 열기
  const openAssign = (row) =>
    setEditItem({
      ...row,
      engineerId: row.engineerId ? String(row.engineerId) : '',
      teamId: row.teamId ? String(row.teamId) : '',
    });
  // 상세일정의 시공자 칸에서 바로 기사·팀 변경 (수정 버튼 없이 고르면 바로 저장, PC·모바일 공통)
  const rowKey = (row) => `${row.contract.id}-${row.stepIndex}`;
  // 배정 고르기 칸의 현재 값 (e번호=기사, t번호=팀)
  const assignValueOf = (row) =>
    row.assignType === ASSIGN_TYPES.TEAM && row.teamId ? `t:${row.teamId}` : row.engineerId ? `e:${row.engineerId}` : '';
  const [assigning, setAssigning] = useState('');
  // 같은 기사·팀이 비슷한 시간에 다른 현장이 있으면 물어봄 (기능 overlapWarn)
  const overlapOk = (row, patch) => {
    const steps = [];
    steps[row.stepIndex] = { date: row.date, time: row.time, ...patch }; // 바꾸는 회차만 (앞 회차 자리는 비움)
    return confirmOverlap({ contractId: row.contract.id, schedules: Array.from(steps, (s) => s || null) });
  };
  const quickAssign = async (row, value) => {
    const [kind, id] = value.split(':');
    const patch = { assignType: kind === 't' ? ASSIGN_TYPES.TEAM : ASSIGN_TYPES.ENGINEER, engineerId: kind === 'e' ? id : '', teamId: kind === 't' ? id : '' };
    setAssigning(rowKey(row));
    try {
      if (!(await overlapOk(row, patch))) return;
      await contractApi.updateSchedule(row.contract.id, row.stepIndex, patch);
      await load();
    } catch (err) {
      handleError(err);
    } finally {
      setAssigning('');
    }
  };
  // 수정 중인 일정 날짜에 그 기사가 휴무인지
  const editOffOf = (engineerId) => offs.find((o) => String(o.engineerId) === String(engineerId) && o.date === editItem?.date);
  const [editOffs, setEditOffs] = useState([]); // 수정 중인 날짜가 다른 달일 수 있어 별도 조회
  useEffect(() => {
    if (!editItem?.date) {
      setEditOffs([]);
      return;
    }
    offApi.list({ from: editItem.date, to: editItem.date }).then(setEditOffs).catch(() => setEditOffs([]));
  }, [editItem?.date]);
  const offForEdit = (engineerId) =>
    editOffs.find((o) => String(o.engineerId) === String(engineerId)) || editOffOf(engineerId);

  // 일정 수정 창 저장 (날짜·시간·배정)
  const handleSaveEdit = async (e) => {
    e.preventDefault();
    try {
      if (!(await overlapOk(editItem, { date: editItem.date, time: editItem.time, assignType: editItem.assignType, engineerId: editItem.engineerId, teamId: editItem.teamId }))) return;
      await contractApi.updateSchedule(editItem.contract.id, editItem.stepIndex, {
        date: editItem.date,
        time: editItem.time,
        ampm: editItem.ampm,
        assignType: editItem.assignType,
        engineerId: editItem.engineerId,
        teamId: editItem.teamId,
        memo: editItem.memo,
      });
      setEditItem(null);
      if (editItem.date !== selectedDate) setSelectedDate(editItem.date);
      load();
    } catch (err) {
      handleError(err);
    }
  };

  // ---------- 휴무 ----------
  // 오류·취소 확인은 휴무 창(OffModal) 안에 표시됩니다
  const saveOff = async ({ engineerId, period, reason }) => {
    await offApi.set({ engineerId, date: offTarget.date, period, reason });
    setOffTarget(null);
    load();
  };

  // 기사 휴무 취소
  const cancelOff = async (engineerId) => {
    await offApi.remove({ engineerId, date: offTarget.date });
    setOffTarget(null);
    load();
  };

  // 고른 날짜 일정을 엑셀로 내려받기
  const exportDay = () =>
    downloadExcel(
      [
        ...details.map((it) => ({
          날짜: it.date,
          시간: timeLabel(it),
          구분: it.contract.category,
          회차: `${it.stepIndex + 1}차`,
          담당: it.assigneeName || '미배정',
          계약자: it.contract.customerName,
          연락처: it.contract.customerPhone,
          현장: formatAddress(it.contract),
          모바일웹: it.mobileStatus || '입력 전',
          ...(showAmount ? { 잔액: it.contract.amountHidden ? '' : calcAmounts(it.contract).balance } : {}),
          메모: it.memo,
          ...(memoOn ? { '일정 메모': it.contract.scheduleMemo || '' } : {}),
        })),
        ...dayOffs.map((o) => ({ 날짜: o.date, 시간: OFF_LABEL[o.period], 구분: '휴무', 담당: o.engineerName, 메모: o.reason })),
      ],
      '일정',
      `기사일정_${selectedDate}`,
    );

  const editSlot = editItem ? slotOf(editItem, settings) : null;
  const editBlockedOff =
    editItem && editItem.assignType !== ASSIGN_TYPES.TEAM && editItem.engineerId ? offForEdit(editItem.engineerId) : null;

  return (
    <div className="page-card">
      <div className="page-header">
        <h2>일정관리</h2>
        <ul className="notice-list">
          <li>계약서에 입력된 시공일정(1~4차)과 배정 기사, 기사 휴무가 날짜별로 표시됩니다.</li>
          <li>날짜를 클릭하면 우측에 상세 일정이 표시되며, 일정/기사 변경은 계약서에 바로 반영됩니다.</li>
          {canEdit && <li>상세 일정의 시공자 칸을 누르면 수정 화면 없이 바로 기사를 바꿀 수 있습니다.</li>}
          <li>
            휴무는 <span className="off-chip off-DAY">종일</span> <span className="off-chip off-AM">오전</span>{' '}
            <span className="off-chip off-PM">오후</span>로 표시되며, 휴무 시간대에는 일정을 배정할 수 없습니다. (오전 = {settings.amEnd} 이전 시작)
          </li>
        </ul>
      </div>

      <div className="schedule-filter-bar">
        <select className="schedule-select" value={filter.category} onChange={(e) => setFilter({ ...filter, category: e.target.value })}>
          <option value="">전체 구분</option>
          {currentCategories().map((c) => <option key={c} value={c}>{c}</option>)}
          {currentHasFeature('fair') && <option value={FAIR_ONLY}>박람회</option>}
        </select>
        <select className="schedule-select" value={filter.engineerId} onChange={(e) => setFilter({ ...filter, engineerId: e.target.value })}>
          <option value="">전체 기사</option>
          <option value="none">미배정</option>
          {engineers.map((en) => <option key={en.id} value={en.id}>{en.name}({en.category})</option>)}
        </select>
        <select className="schedule-select" value={filter.view} onChange={(e) => setFilter({ ...filter, view: e.target.value })}>
          <option value="">시공+휴무</option>
          <option value="work">시공</option>
          <option value="off">휴무</option>
        </select>
        <select className="schedule-select" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}>
          <option value="">전체 상태</option>
          {WORK_STATUS.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <span className="sub-text" style={{ alignSelf: 'center' }}>
          이번 달 일정 {items.length}건 · 휴무 {offs.length}건{fairList.length > 0 && ` · 박람회 ${fairList.length}건`}
        </span>
      </div>

      <div className="schedule-split-layout">
        <div className="calendar-left-section">
          <div className="calendar-header-control">
            <button type="button" className="btn-month-nav" onClick={() => moveMonth(-1)}>&lt;</button>
            <span className="current-year-month">
              {year}. {String(month).padStart(2, '0')}
            </span>
            <button type="button" className="btn-month-nav" onClick={() => moveMonth(1)}>&gt;</button>
            <button type="button" className="btn-preset" onClick={goToday}>오늘</button>
          </div>

          <div className="calendar-grid-wrapper">
            <div className="calendar-weekdays">
              {WEEKDAYS.map((w, i) => (
                <div key={w} className={`weekday ${i === 0 ? 'sunday' : ''} ${i === 6 ? 'saturday' : ''}`}>{w}</div>
              ))}
            </div>
            <div className="calendar-days-grid">
              {cells.map((dateKey, idx) => {
                if (!dateKey) return <div key={idx} className="calendar-cell empty-cell" />;
                const list = showWork ? byDate[dateKey] || [] : [];
                const offList = showOff ? offsByDate[dateKey] || [] : [];
                const dow = idx % 7;
                const summary = cellSummary(list);
                return (
                  <div
                    key={dateKey}
                    className={`calendar-cell ${dateKey === selectedDate ? 'selected-cell' : ''} ${dateKey === today() ? 'today-cell' : ''}`}
                    onClick={() => setSelectedDate(dateKey)}
                  >
                    <div className={`day-number ${dow === 0 ? 'sunday' : ''} ${dow === 6 ? 'saturday' : ''}`}>
                      {dateKey === today() ? (
                        <span>
                          <span className="today-num">{Number(dateKey.slice(8))}</span>
                          <span className="today-label">오늘</span>
                        </span>
                      ) : (
                        Number(dateKey.slice(8))
                      )}
                      {list.length > 0 && <span className="day-total">{list.length}건</span>}
                    </div>
                    {fairsOn(dateKey).map((f) => (
                      <div key={`fair${f.id}`} className="fair-box" title={`박람회: ${f.label}\n${fairPeople(f).join(', ')}`}>
                        <span className="fair-box-title">박람회</span>
                        {fairPeople(f).map((n, i) => (
                          <span key={i} className="fair-name">{n}</span>
                        ))}
                      </div>
                    ))}
                    {offList.length > 0 && (
                      <div className="off-box" title={offList.map((o) => `${o.engineerName} ${OFF_LABEL[o.period]}휴무: ${o.reason}`).join('\n')}>
                        <div className="off-box-title">휴무</div>
                        {offList.map((o) => (
                          <div key={o.id} className="off-line">
                            <span className={`off-chip off-${o.period}`}>{OFF_LABEL[o.period]}</span>
                            {withShort(o.engineerCategory, o.engineerName)}
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="schedule-tag-list">
                      {/* 예전 프로그램처럼 그날 기사별 건수를 모두 표시 (기사 배정 안 된 일정은 '미정') */}
                      {summary.map(([k, n, color]) => (
                        <div
                          key={k}
                          className={`schedule-badge ${k === '미배정' ? 'unassigned' : ''} ${teamColorOn ? 'colored' : ''} ${tidy ? 'tidy' : ''}`}
                          style={teamColorOn && k !== '미배정' ? { borderLeftColor: color, background: `${color}1a` } : undefined}
                        >
                          {tidy ? (
                            <>
                              {/* 화면 보기 편하게: 이름은 한 줄(넘치면 …), 건수는 오른쪽 작은 숫자 */}
                              <span className="sb-name">{k === '미배정' ? '미정' : k}</span>
                              <span className="sb-n">{n}</span>
                            </>
                          ) : (
                            <>
                              {k === '미배정' ? '미정' : k} : {n}건
                            </>
                          )}
                        </div>
                      ))}
                      {memoOn && list.some((it) => it.contract.scheduleMemo) && (
                        <div className="schedule-memo-mark" title={list.filter((it) => it.contract.scheduleMemo).map((it) => `${it.contract.customerName}: ${it.contract.scheduleMemo}`).join('\n')}>
                          📝 메모 {list.filter((it) => it.contract.scheduleMemo).length}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {!selectedDate && (
          // 날짜를 아직 안 골랐을 때 오른쪽 빈칸 안내 (휴대폰에서는 숨김)
          <div className="detail-right-section schedule-pick-hint">
            <b>📅 날짜를 눌러 주세요</b>
            <span>왼쪽 달력에서 날짜를 누르면 그날 시공 일정·휴무가 여기에 나옵니다.</span>
          </div>
        )}
        {selectedDate && (
          <div className="detail-right-section mobile-bottom-sheet">
            <div className="detail-panel-header">
              <div className="left-title">
                <button type="button" className="btn-reload" title="새로고침" onClick={load}>🔄</button>
                <span className="selected-date-text">
                  {formatKoreanDate(selectedDate)} 상세일정 ({details.length}건)
                </span>
              </div>
              <div className="right-btn-group">
                {canEdit && (
                  <button type="button" className="btn-excel-download" onClick={() => setOffTarget({ date: selectedDate, engineerId: '' })}>
                    + 휴무 등록
                  </button>
                )}
                {can('fair.manage') && (
                  <button type="button" className="btn-excel-download fair-add" onClick={() => setFairEdit({ date: selectedDate })}>
                    + 박람회
                  </button>
                )}
                {can('excel.export') && (
                  <button type="button" className="btn-excel-download" onClick={exportDay}>엑셀 다운로드</button>
                )}
                <button type="button" className="btn-close-sheet" onClick={() => setSelectedDate(null)}>&times;</button>
              </div>
            </div>

            {selectedDate && fairsOn(selectedDate).length > 0 && (
              <div className="day-fair-list">
                {fairsOn(selectedDate).map((f) => (
                  <div key={f.id} className="day-fair-row">
                    <span className="fair-chip">박람회</span>
                    <strong className="fair-names">{fairPeople(f).join(', ')}</strong>
                    <span>{f.label}</span>
                    {f.endDate && <span className="sub-text">({f.date} ~ {f.endDate})</span>}
                    {can('fair.manage') && (
                      <button type="button" className="btn-link" onClick={() => setFairEdit({ fair: f })}>
                        수정/삭제
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {dayOffs.length > 0 && (
              <div className="day-off-list">
                {dayOffs.map((o) => (
                  <div key={o.id} className="day-off-row">
                    <span className={`off-chip off-${o.period}`}>{OFF_LABEL[o.period]}</span>
                    <strong>{o.engineerName}</strong>
                    <span className="sub-text">({o.engineerCategory})</span>
                    <span>{o.reason}</span>
                    {o.createdByRole === 'ENGINEER' && <span className="sub-text">· 기사 본인 등록</span>}
                    {canEdit && (
                      <button type="button" className="btn-link" onClick={() => setOffTarget({ date: selectedDate, engineerId: o.engineerId })}>
                        수정/취소
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {whoOn && dayWho.length > 1 && (
              <div className="day-who-bar">
                <button type="button" className={`who-chip ${!who ? 'on' : ''}`} onClick={() => setWho('')}>
                  전체 {dayAll.length}
                </button>
                {dayWho.map((w) => (
                  <button
                    key={w.key}
                    type="button"
                    className={`who-chip ${who === w.key ? 'on' : ''}`}
                    style={{ '--who': w.color }}
                    onClick={() => setWho(who === w.key ? '' : w.key)}
                  >
                    <span className="team-dot" style={{ background: w.color }} />
                    {w.name} {w.n}
                  </button>
                ))}
              </div>
            )}
            <div className="detail-table-wrapper">
              <table className="schedule-detail-table">
                <thead>
                  <tr>
                    <th>구분</th>
                    <th>시공자</th>
                    <th>시간</th>
                    <th>계약자</th>
                    <th>아파트/동호수</th>
                    <th>모바일웹</th>
                    <th>상태</th>
                    {showAmount && <th>잔액</th>}
                    <th>관리</th>
                  </tr>
                </thead>
                <tbody>
                  {details.length === 0 ? (
                    <tr>
                      <td colSpan={showAmount ? 9 : 8} className="no-data">
                        {selectedDate} 일자에 배정된 시공 일정이 없습니다.
                      </td>
                    </tr>
                  ) : (
                    details.map((row) => (
                      <React.Fragment key={`${row.contract.id}-${row.stepIndex}`}>
                      <tr className={openRow === rowKey(row) ? 'row-open' : ''}>
                        <td style={teamColorOn ? { boxShadow: `inset 4px 0 0 ${colorOf(row)}` } : undefined}>{row.contract.category}</td>
                        <td>
                          {canEdit ? (
                            <select
                              className={`assign-select ${row.assigneeName ? '' : 'unassigned'}`}
                              title="눌러서 바로 기사 변경"
                              value={assignValueOf(row)}
                              disabled={assigning === rowKey(row)}
                              onChange={(e) => quickAssign(row, e.target.value)}
                            >
                              <option value="">미배정</option>
                              {engineers.map((en) => {
                                const off = (offsByDate[row.date] || []).find((o) => String(o.engineerId) === String(en.id));
                                const blocked = off && offBlocks(off.period, slotOf(row, settings));
                                return (
                                  <option key={en.id} value={`e:${en.id}`} disabled={blocked && assignValueOf(row) !== `e:${en.id}`}>
                                    {en.name}({en.category}){off ? ` — ${OFF_LABEL[off.period]}휴무` : ''}
                                  </option>
                                );
                              })}
                              {crewTeams.length > 0 && (
                                <optgroup label="팀배정">
                                  {crewTeams.map((t) => (
                                    <option key={t.id} value={`t:${t.id}`}>{t.name}</option>
                                  ))}
                                </optgroup>
                              )}
                            </select>
                          ) : (
                            row.assigneeName || <span className="text-red">미배정</span>
                          )}
                        </td>
                        <td>{timeLabel(row) || '-'}</td>
                        <td>
                          {unitOn ? (
                            <button type="button" className="btn-link sched-open" title="세대 정보 펼치기" onClick={() => setOpenRow(openRow === rowKey(row) ? '' : rowKey(row))}>
                              {openRow === rowKey(row) ? '▾' : '▸'} {row.contract.customerName}
                            </button>
                          ) : (
                            row.contract.customerName
                          )}
                          <div className="sub-text">{row.contract.customerPhone}</div>
                        </td>
                        <td className="text-left">
                          {formatAddress(row.contract)}
                          {row.memo && <div className="sub-text">메모: {row.memo}</div>}
                          {memoOn && row.contract.scheduleMemo && <div className="sched-memo-line">📝 {row.contract.scheduleMemo}</div>}
                        </td>
                        <td>
                          {row.mobileStatus || <span className="sub-text">입력 전</span>}
                          {row.mobileMemo && <div className="sub-text">“{row.mobileMemo}”</div>}
                          <WorkRecord record={row.workRecord} onMore={() => navigateForward(`/contracts/${row.contract.id}?tab=${encodeURIComponent('시공관리')}&focus=progress`)} />
                        </td>
                        <td>{row.contract.status}</td>
                        {showAmount && <td className="text-right">{row.contract.amountHidden ? '-' : won(calcAmounts(row.contract).balance)}</td>}
                        <td>
                          <div className="row-actions">
                            {currentHasFeature('alimtalk') && (
                              <button type="button" className="btn-talk-yellow" title="담당기사 알림톡" onClick={() => setNotifyItem(row)}>
                                💬
                              </button>
                            )}
                            {(canEditContract || canEdit) && !row.contract.readOnly && (
                              <button
                                type="button"
                                className="btn-dark-action"
                                title={canEditContract ? '계약서 수정 화면으로 이동' : '일정 수정'}
                                onClick={() => editSchedule(row)}
                              >
                                수정
                              </button>
                            )}
                            {can('contract.view') && (
                              <button type="button" className="btn-outline-action" onClick={() => setViewId(row.contract.id)}>
                                계약서
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {unitOn && openRow === rowKey(row) && (
                        <tr className="sched-expand">
                          <td colSpan={showAmount ? 9 : 8}>
                            <HouseholdInfo
                              row={row}
                              memoOn={memoOn}
                              canMemo={canEdit && !row.contract.readOnly}
                              memoEdit={memoEdit?.contractId === row.contract.id ? memoEdit : null}
                              onMemoStart={() => setMemoEdit({ contractId: row.contract.id, text: row.contract.scheduleMemo || '' })}
                              onMemoChange={(text) => setMemoEdit({ contractId: row.contract.id, text })}
                              onMemoSave={saveMemo}
                              onMemoCancel={() => setMemoEdit(null)}
                              onOpen={() => navigateForward(`/contracts/${row.contract.id}`)}
                            />
                          </td>
                        </tr>
                      )}
                      </React.Fragment>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {editItem && (
        <div className="modal-overlay" {...backdrop(() => setEditItem(null))}>
          <div className="customer-reg-modal" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-top-bar">
              <h3>
                &gt; 일정/담당 변경 — {editItem.contract.customerName} {editItem.stepIndex + 1}차
              </h3>
              <button type="button" className="modal-close-x" onClick={() => setEditItem(null)}>&times;</button>
            </div>
            <form onSubmit={handleSaveEdit} className="reg-table-form">
              <table className="form-grid-table">
                <tbody>
                  <tr>
                    <td className="label-col">현장</td>
                    <td className="input-col">{formatAddress(editItem.contract)}</td>
                  </tr>
                  <tr>
                    <td className="label-col">시공일 / 시간</td>
                    <td className="input-col inline-fields">
                      <input type="date" value={editItem.date} onChange={(e) => setEditItem({ ...editItem, date: e.target.value })} className="input-text" required />
                      <select className="input-text" value={timeValueOf(editItem)} onChange={(e) => setEditItem({ ...editItem, ...timeFieldsOf(e.target.value) })}>
                        <option value="">시간미정</option>
                        <option value="ANY">무관</option>
                        <option value="AM">오전(시간미정)</option>
                        <option value="PM">오후(시간미정)</option>
                        {timeOptions(settings).map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </td>
                  </tr>
                  <tr>
                    <td className="label-col">담당</td>
                    <td className="input-col">
                      <div className="inline-fields">
                        <label className="radio-item">
                          <input type="radio" checked={editItem.assignType !== ASSIGN_TYPES.TEAM} onChange={() => setEditItem({ ...editItem, assignType: ASSIGN_TYPES.ENGINEER, teamId: '' })} /> 기사배정
                        </label>
                        <label className="radio-item">
                          <input type="radio" checked={editItem.assignType === ASSIGN_TYPES.TEAM} onChange={() => setEditItem({ ...editItem, assignType: ASSIGN_TYPES.TEAM, engineerId: '' })} /> 팀배정
                        </label>
                        {editItem.assignType === ASSIGN_TYPES.TEAM ? (
                          <select value={editItem.teamId} onChange={(e) => setEditItem({ ...editItem, teamId: e.target.value })} className="input-text">
                            <option value="">팀선택</option>
                            {crewTeams.map((t) => {
                              const st = teamOffStatus(t.id, engineers, offForEdit, editSlot);
                              return (
                                <option key={t.id} value={t.id} disabled={st.allOff && String(t.id) !== String(editItem.teamId)}>
                                  {t.name}
                                  {st.total ? ` (${st.total}명${st.offCount ? `, 휴무 ${st.offCount}명` : ''})` : ''}
                                  {st.allOff ? ' — 전원 휴무' : ''}
                                </option>
                              );
                            })}
                          </select>
                        ) : (
                          <select value={editItem.engineerId} onChange={(e) => setEditItem({ ...editItem, engineerId: e.target.value })} className="input-text">
                            <option value="">미배정</option>
                            {engineers.map((en) => {
                              const off = offForEdit(en.id);
                              const dis = off && offBlocks(off.period, editSlot);
                              return (
                                <option key={en.id} value={en.id} disabled={dis && String(en.id) !== String(editItem.engineerId)}>
                                  {en.name}({en.category}){off ? ` — ${OFF_LABEL[off.period]}휴무` : ''}
                                </option>
                              );
                            })}
                          </select>
                        )}
                      </div>
                      {editBlockedOff && offBlocks(editBlockedOff.period, editSlot) && (
                        <div className="text-red off-hint">
                          선택한 기사는 이날 {OFF_LABEL[editBlockedOff.period]} 휴무입니다.
                          {editBlockedOff.period !== 'DAY' && ` ${editBlockedOff.period === 'AM' ? '오후' : '오전'} 시간으로 지정하면 배정할 수 있습니다.`}
                        </div>
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="label-col">메모</td>
                    <td className="input-col">
                      <input type="text" value={editItem.memo} onChange={(e) => setEditItem({ ...editItem, memo: e.target.value })} className="input-text full" />
                    </td>
                  </tr>
                </tbody>
              </table>
              <div className="form-bottom-btns">
                <button type="submit" className="btn-dark-lg">수정완료</button>
                <button type="button" className="btn-dark-lg cancel" onClick={() => setEditItem(null)}>취소</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {offTarget && (
        <OffModal
          date={offTarget.date}
          engineers={engineers}
          initialEngineerId={offTarget.engineerId}
          existingFor={(id) => offs.find((o) => String(o.engineerId) === String(id) && o.date === offTarget.date)}
          onSave={saveOff}
          onCancelOff={cancelOff}
          onClose={() => setOffTarget(null)}
        />
      )}
      {notifyItem && (
        <KakaoModal contract={notifyItem.contract} initialTarget="기사" initialStep={notifyItem.stepIndex} onClose={() => setNotifyItem(null)} />
      )}
      {viewId && <ContractViewModal contractId={viewId} onClose={() => setViewId(null)} onChanged={load} />}
      {fairEdit && <FairModal fair={fairEdit.fair || null} initialDate={fairEdit.date} onSaved={load} onClose={() => setFairEdit(null)} />}
    </div>
  );
}

// 상세일정 › 세대 정보 펼치기 (기능 scheduleBoard): 그 집 정보 한눈에 + 일정 메모 바로 고치기
function HouseholdInfo({ row, memoOn = true, canMemo, memoEdit, onMemoStart, onMemoChange, onMemoSave, onMemoCancel, onOpen }) {
  const memoNote = currentHasFeature('scheduleMemoNote'); // 일정 메모 = 기사전달사항 (위 '기사전달' 줄은 메모 칸으로 합침)
  const c = row.contract;
  // 날짜가 있는 시공 회차만
  const steps = (c.schedules || []).map((s, i) => ({ s, i })).filter(({ s }) => s.date);
  return (
    <div className="household-info">
      <div className="hh-grid">
        <div>
          <b>현장</b> {formatAddress(c)}
          {c.aptType && ` · ${c.aptType}`}
          {c.area && ` · ${c.area}평`}
        </div>
        <div>
          <b>연락처</b> {c.customerPhone}
          {c.customerPhone2 && ` / ${c.customerPhone2}`}
        </div>
        {c.moveInDate && (
          <div>
            <b>입주예정</b> {c.moveInDate}
          </div>
        )}
        <div>
          <b>일정</b>{' '}
          {steps.map(({ s, i }) => (
            <span key={i} className={`hh-step ${i === row.stepIndex ? 'now' : ''}`}>
              {i + 1}차 {s.date.slice(5)} {s.assigneeName || '미배정'}
            </span>
          ))}
        </div>
        {(c.lineItems || []).length > 0 && (
          <div className="hh-wide">
            <b>시공 내용</b> {c.lineItems.map((l) => `${l.name}${l.qty > 1 ? ` x${l.qty}` : ''}`).join(', ')}
          </div>
        )}
        {c.engineerNote && !memoNote && (
          <div className="hh-wide">
            <b>기사전달</b> <span className="pre-wrap">{c.engineerNote}</span>
          </div>
        )}
        {c.customerNote && (
          <div className="hh-wide">
            <b>고객 참고</b> <span className="pre-wrap">{c.customerNote}</span>
          </div>
        )}
        {(c.links || []).length > 0 && (
          <div className="hh-wide">
            <b>링크</b>{' '}
            {c.links.map((l, i) => (
              <a key={i} className="household-link" href={l.url} target="_blank" rel="noreferrer noopener">
                🔗 {l.title}
              </a>
            ))}
          </div>
        )}
      </div>
      <div className="hh-memo">
        {memoOn && <b>{memoNote ? '📝 일정 메모 · 기사전달사항' : '📝 일정 메모'}</b>}
        {!memoOn ? null : memoEdit ? (
          <>
            <textarea className="input-text" rows={2} maxLength={500} autoFocus value={memoEdit.text} placeholder="미시공·자재·출입 등 이 집 특이사항" onChange={(e) => onMemoChange(e.target.value)} />
            <span className="hh-memo-btns">
              <button type="button" className="btn-dark-sm" onClick={onMemoSave}>
                저장
              </button>
              <button type="button" className="btn-link" onClick={onMemoCancel}>
                취소
              </button>
            </span>
          </>
        ) : (
          <>
            <span className="pre-wrap">{c.scheduleMemo || <span className="sub-text">없음</span>}</span>
            {canMemo && (
              <button type="button" className="btn-link" onClick={onMemoStart}>
                {c.scheduleMemo ? '고치기' : '메모 쓰기'}
              </button>
            )}
          </>
        )}
        <button type="button" className="btn-link hh-open" onClick={onOpen}>
          계약 상세 →
        </button>
      </div>
    </div>
  );
}
