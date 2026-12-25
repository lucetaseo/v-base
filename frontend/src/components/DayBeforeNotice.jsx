// 시공 전날 안내 (기능 dayBefore, 오늘 할 일 화면 안): 그날 시공할 고객마다 보낼 글 → [복사]·[문자]·[보냄] 표시 / 안내 글 고치기
import React, { useCallback, useEffect, useState } from 'react';
import { todayBoard } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { digitsOnly } from '../utils/format.js';

// 휴대폰·태블릿에서만 [문자] (PC 는 문자 앱이 없어 눌러도 아무 일도 없음)
const TOUCH = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
const VARS = ['고객명', '업체명', '시공', '시공일', '시간', '주소', '담당'];

export default function DayBeforeNotice({ tomorrow }) {
  const { handleError } = useAuth();
  const [date, setDate] = useState(tomorrow);
  const [data, setData] = useState(null);
  const [openKey, setOpenKey] = useState(''); // 글을 펼친 줄
  const [copied, setCopied] = useState('');
  const [draft, setDraft] = useState(null); // 안내 글 고치는 중

  const load = useCallback(() => todayBoard.notices(date).then(setData).catch(handleError), [date, handleError]);
  useEffect(() => {
    load();
  }, [load]);

  const keyOf = (r) => r.ids.join('-');
  // 보냄 표시 바꾸고 그 줄만 고침
  const mark = async (r, sent) => {
    try {
      const v = await todayBoard.markSent(r.ids, data.date, sent);
      setData((d) => ({ ...d, rows: d.rows.map((x) => (keyOf(x) === keyOf(r) ? { ...x, ...v } : x)) }));
    } catch (e) {
      handleError(e);
    }
  };
  // 글 복사 (복사가 막힌 브라우저면 글을 펼쳐 직접 복사하게)
  const copy = async (r) => {
    try {
      await navigator.clipboard.writeText(r.text);
      setCopied(keyOf(r));
      setTimeout(() => setCopied(''), 1500);
    } catch {
      setOpenKey(keyOf(r));
      alert('자동 복사가 막혀 있습니다. 펼쳐진 글을 길게 눌러 복사해 주세요.');
    }
  };
  // 안내 글 저장 (빈 글이면 처음 글로)
  const saveText = async (text) => {
    try {
      await todayBoard.saveText(text);
      setDraft(null);
      await load();
    } catch (e) {
      handleError(e);
    }
  };

  const rows = data?.rows || [];
  const left = rows.filter((r) => !r.sentAt).length;
  return (
    <section className="today-box day-before">
      <h3>
        📣 시공 전날 안내 <b>{left}</b>
        <span className="sub-text">안 보낸 고객</span>
        <input type="date" className="input-date" value={date} aria-label="안내할 시공일" onChange={(e) => e.target.value && setDate(e.target.value)} />
        {date !== tomorrow && (
          <button type="button" className="btn-link" onClick={() => setDate(tomorrow)}>
            내일로
          </button>
        )}
        {data?.canEdit && draft === null && (
          <button type="button" className="btn-link" onClick={() => setDraft(data.template)}>
            안내 글 고치기
          </button>
        )}
      </h3>
      <p className="sub-text">글을 복사해 카카오톡·문자로 보낸 뒤 [보냄]을 눌러 주세요. 자동으로 보내지는 않습니다.</p>

      {draft !== null && (
        <div className="day-before-edit">
          <textarea className="input-text full" rows={10} maxLength={1000} value={draft} onChange={(e) => setDraft(e.target.value)} />
          <div className="sub-text">아래 칸은 고객마다 자동으로 채워집니다. 누르면 글 끝에 들어갑니다.</div>
          <div className="day-before-vars">
            {VARS.map((v) => (
              <button key={v} type="button" className="btn-preset" onClick={() => setDraft((t) => `${t}#{${v}}`)}>
                {v}
              </button>
            ))}
          </div>
          <div className="day-before-btns">
            <button type="button" className="btn-dark-sm" onClick={() => saveText(draft)}>
              저장
            </button>
            <button type="button" className="btn-outline-action" onClick={() => setDraft(null)}>
              취소
            </button>
            {data.custom && (
              <button type="button" className="btn-link" onClick={() => window.confirm('처음 글로 되돌릴까요?') && saveText('')}>
                처음 글로
              </button>
            )}
          </div>
        </div>
      )}

      {data && !rows.length && <p className="today-empty">이날 안내할 시공이 없습니다.</p>}
      {rows.map((r) => {
        const key = keyOf(r);
        const open = openKey === key;
        return (
          <div key={key} className={`day-before-row ${r.sentAt ? 'sent' : ''}`}>
            <button type="button" className="today-who" aria-expanded={open} onClick={() => setOpenKey(open ? '' : key)}>
              <b>{r.customerName}</b> <span className="consult-chip">{r.category}</span> {r.time || '시간 협의'} {open ? '▴' : '▾'}
              <small>{[r.place, r.phone || '연락처 없음'].filter(Boolean).join(' · ')}</small>
            </button>
            <span className="day-before-btns">
              <button type="button" className="btn-dark-sm" onClick={() => copy(r)}>
                {copied === key ? '복사했어요' : '글 복사'}
              </button>
              {TOUCH && r.phone && (
                <a className="btn-outline-action" href={`sms:${digitsOnly(r.phone)}?&body=${encodeURIComponent(r.text)}`}>
                  문자
                </a>
              )}
              <button type="button" className={`btn-outline-action ${r.sentAt ? 'on' : ''}`} title={r.sentAt ? `${r.sentBy} · 누르면 취소` : ''} onClick={() => mark(r, !r.sentAt)}>
                {r.sentAt ? '✓ 보냄' : '보냄 표시'}
              </button>
            </span>
            {open && <pre className="day-before-text">{r.text}</pre>}
          </div>
        );
      })}
    </section>
  );
}
