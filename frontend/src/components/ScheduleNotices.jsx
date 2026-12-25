// 기사모바일 맨 위: 새 일정 · 바뀐 일정 · 빠진 일정 (기능 scheduleNotice) — [확인했어요]를 누르면 사무실에 표시
import React, { useState } from 'react';
import { navigateForward } from '../router.js';

export const NOTICE_LABEL = { new: '새 일정', changed: '바뀜', gone: '빠짐' };
const FIRST = 3; // 처음 보이는 줄 수
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const day = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}(${WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()]})`;
const at = (x) => `${day(x.date)} ${x.time || '시간 협의'}`;

export default function ScheduleNotices({ items, onAck }) {
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!items.length) return null;
  const ack = async (list) => {
    setBusy(true);
    try {
      await onAck(list);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="eng-notices">
      <div className="eng-notices-top">
        <b>🔔 확인할 일정 {items.length}건</b>
        {items.length > 1 && (
          <button type="button" className="btn-link" disabled={busy} onClick={() => ack(items)}>모두 확인</button>
        )}
      </div>
      {(more ? items : items.slice(0, FIRST)).map((n) => (
        <div key={`${n.contractId}-${n.stepIndex}-${n.kind}`} className="eng-notice">
          <button type="button" className="eng-notice-main" disabled={n.kind === 'gone'} onClick={() => navigateForward(`/m/contract/${n.contractId}?step=${n.stepIndex}`)}>
            <span className={`notice-chip ${n.kind}`}>{NOTICE_LABEL[n.kind]}</span>
            <b className={n.kind === 'gone' ? 'gone' : ''}>{at(n)}</b> {n.customerName} · {n.category}
            {n.before && <small>전에는 {at(n.before)}</small>}
            {n.kind === 'gone' && <small>내 일정에서 빠졌습니다 (다른 기사 배정·날짜 미정·취소)</small>}
            {n.address && <small>{n.address}</small>}
          </button>
          <button type="button" className="btn-confirm sm" disabled={busy} onClick={() => ack([n])}>확인했어요</button>
        </div>
      ))}
      {items.length > FIRST && (
        <button type="button" className="btn-link" onClick={() => setMore((v) => !v)}>{more ? '접기 ▴' : `${items.length - FIRST}건 더 보기 ▾`}</button>
      )}
    </section>
  );
}
