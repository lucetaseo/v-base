// 오늘 할 일 화면 (상단 메뉴 [오늘 할 일], 기능 todayBoard) — 흩어진 할 일을 칸으로 모아 보여 주고, 누르면 그 계약으로
import React, { useCallback, useEffect, useState } from 'react';
import { todayBoard } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { currentHasFeature } from '../constants.js';
import { navigateForward } from '../router.js';
import { formatKoreanDate } from '../utils/date.js';
import { won } from '../utils/format.js';
import { useRefreshOnReturn } from '../utils/useRefreshOnReturn.js';
import DayBeforeNotice from '../components/DayBeforeNotice.jsx';
import { rememberUnpaidOnly } from './ContractPage.jsx';

const FIRST = 5; // 칸마다 처음 보이는 줄 수
const md = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '');
// 두 날짜 사이 날 수
const daysFrom = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

export default function TodayPage() {
  const { handleError } = useAuth();
  const [data, setData] = useState(null);
  const load = useCallback(() => todayBoard.board().then(setData).catch(handleError), [handleError]);
  useEffect(() => {
    load();
  }, [load]);
  useRefreshOnReturn(load);

  if (!data) return <div className="page-card page-loading">불러오는 중...</div>;

  // 칸 목록: tone 'urgent' 는 급한 것(빨강), tab 은 눌렀을 때 열 계약 상세 탭
  const work = (r) => [r.time || '시간 협의', r.assignee || '기사 미배정', r.done && '✅ 완료'].filter(Boolean).join(' · ');
  const sections = [
    { key: 'todayWork', icon: '🛠️', title: '오늘 시공', note: work, empty: '오늘 시공이 없습니다.' },
    { key: 'tomorrowWork', icon: '📅', title: '내일 시공', note: work, empty: '내일 시공이 없습니다.' },
    { key: 'unassigned', icon: '👷', title: '기사 미배정', sub: '7일 안 시공', tone: 'urgent', note: (r) => `${md(r.date)} ${r.time || '시간 협의'}`, empty: '모두 배정되었습니다.' },
    {
      key: 'as',
      icon: '🚨',
      title: '안 끝난 AS',
      tone: 'urgent',
      tab: '시공관리',
      // 요청 내용 · 접수일 · 담당 기사(방문일)
      note: (r) => [r.note, r.date && `${md(r.date)} 접수`, r.engineer !== undefined && (r.engineer ? `${r.engineer} ${r.visit ? `${md(r.visit)} 방문` : '방문일 미정'}` : '담당 미정'), r.report].filter(Boolean).join(' · '),
      empty: '처리할 AS가 없습니다.',
    },
    { key: 'sign', icon: '✍️', title: '서명 대기', tab: '계약정보', note: (r) => (r.date ? `${md(r.date)} 요청 · ${daysFrom(r.date, data.today) || '오늘'}${daysFrom(r.date, data.today) ? '일째' : ''}` : ''), empty: '기다리는 서명이 없습니다.' },
    { key: 'drawing', icon: '📐', title: '확정 안 된 도면', tab: '계약정보', note: (r) => `${r.n}장${r.date ? ` · 시공 ${md(r.date)}` : ''}`, empty: '모두 확정되었습니다.' },
    { key: 'material', icon: '📦', title: '처리할 자재 요청', all: ['자재요청 화면', () => navigateForward('/materials')], note: (r) => [r.date && `${md(r.date)}까지`, r.note].filter(Boolean).join(' · '), empty: '처리할 요청이 없습니다.' },
    {
      key: 'balance',
      icon: '💰',
      title: '시공 끝난 잔금',
      tone: 'urgent',
      all: currentHasFeature('unpaidFilter') && ['잔금 남은 계약 모두', () => (rememberUnpaidOnly(true), navigateForward('/contracts'))],
      note: (r) => `${won(r.amount)}원${r.date ? ` · 완료 ${md(r.date)}` : ''}`,
      empty: '받을 잔금이 없습니다.',
    },
  ].filter((s) => data[s.key]);
  const jump = (key) => document.getElementById(`today-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });

  return (
    <div className="page-card today-page">
      <div className="page-title-row">
        <h2>✅ 오늘 할 일</h2>
        <span className="sub-text">{formatKoreanDate(data.today)}</span>
      </div>
      <div className="today-tiles">
        {sections.map((s) => {
          const n = data[s.key].count;
          return (
            <button key={s.key} type="button" className={`today-tile ${n ? s.tone || '' : 'zero'}`} onClick={() => jump(s.key)}>
              <span>{s.title}</span>
              <b>{n}</b>
            </button>
          );
        })}
      </div>
      {currentHasFeature('dayBefore') && <DayBeforeNotice tomorrow={data.tomorrow} />}
      <div className="today-grid">
        {sections.map((s) => (
          <Section key={s.key} {...s} id={`today-${s.key}`} box={data[s.key]} />
        ))}
      </div>
    </div>
  );
}

// 할 일 칸 하나: 제목·건수 + 계약 줄 (처음 5줄, 더 보기)
function Section({ id, icon, title, sub, tone, tab, note, empty, all, box }) {
  const [more, setMore] = useState(false);
  const rows = more ? box.rows : box.rows.slice(0, FIRST);
  const open = (r) => navigateForward(`/contracts/${r.id}${tab ? `?tab=${encodeURIComponent(tab)}` : ''}`);
  return (
    <section id={id} className={`today-box ${box.count ? tone || '' : 'zero'}`}>
      <h3>
        {icon} {title} <b>{box.count}</b>
        {sub && <span className="sub-text">{sub}</span>}
        {all && box.count > 0 && (
          <button type="button" className="btn-link" onClick={all[1]}>
            {all[0]} ›
          </button>
        )}
      </h3>
      {!box.count && <p className="today-empty">{empty}</p>}
      {rows.map((r, i) => (
        <button key={`${r.id}-${i}`} type="button" className="today-row" onClick={() => open(r)}>
          <span className="today-who">
            <b>{r.customerName}</b> {r.category && <span className="consult-chip">{r.category}</span>}
            <small>{r.place || '현장 미입력'}</small>
          </span>
          <span className="today-note">{note(r)}</span>
        </button>
      ))}
      {box.rows.length > FIRST && (
        <button type="button" className="btn-link today-more" onClick={() => setMore((v) => !v)}>
          {more ? '접기 ▴' : `${box.rows.length - FIRST}건 더 보기 ▾`}
        </button>
      )}
      {more && box.count > box.rows.length && <p className="sub-text">앞의 {box.rows.length}건만 보여 줍니다.</p>}
    </section>
  );
}
