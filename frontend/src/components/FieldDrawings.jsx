// 기사모바일 도면 보기 + 설치 체크 (기능 drawingField)
//   공간별 도면을 탭으로 넘겨 보고, 아이콘을 누르면 '설치 완료' ✓ (다시 누르면 취소)
//   [이 도면 모두 설치] · 설치 N/M 막대 — 사무실 계약 상세 시공 도면 제목 옆에 '설치 N/M' 으로 보임
//   api: { list(), check(drawingId, iconIds, on) } — 기사는 engineerApp.drawings·checkInstall
import React, { useEffect, useState } from 'react';
import { DrawingIcon, ICONS } from './DrawingEditor.jsx';

export default function FieldDrawings({ api, onError, onCount }) {
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState(0);
  const [tip, setTip] = useState(null); // 마지막으로 누른 아이콘 (설명 한 줄)
  const [busy, setBusy] = useState(false);

  // 도면 불러오기 (펼칠 때 한 번)
  const load = () =>
    api
      .list()
      .then(setList)
      .catch((e) => onError?.(e));
  useEffect(() => {
    if (open && list === null) load();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // 전체 설치 수를 밖에 알림
  const total = (l) => (l || []).reduce((a, d) => ({ done: a.done + d.done, total: a.total + d.total }), { done: 0, total: 0 });
  // 체크 바꾸기 — 화면을 먼저 바꾸고 서버 결과로 맞춤 (실패하면 다시 불러옴)
  const toggle = async (d, ids, on) => {
    if (busy || !ids.length) return;
    const want = new Set(ids);
    const next = list.map((x) => (x.id !== d.id ? x : { ...x, icons: x.icons.map((ic) => (want.has(ic.id) ? { ...ic, installed: on } : ic)) }));
    const fixed = next.map((x) => (x.id !== d.id ? x : { ...x, done: x.icons.filter((ic) => ic.installed).length }));
    setList(fixed);
    onCount?.(total(fixed));
    setBusy(true);
    try {
      await api.check(d.id, ids, on);
    } catch (e) {
      onError?.(e);
      load();
    } finally {
      setBusy(false);
    }
  };

  const d = list?.[cur] || null;
  return (
    <div className="field-dwg">
      <button type="button" className="btn-dark-lg sm" onClick={() => setOpen((v) => !v)}>
        🗺 도면 보기 · 설치 체크 {open ? '▲' : '▼'}
      </button>
      {open && list === null && <p className="sub-text">불러오는 중...</p>}
      {open && list && !list.length && <p className="sub-text">아직 도면이 없습니다.</p>}
      {open && d && (
        <>
          {list.length > 1 && (
            <div className="field-dwg-tabs">
              {list.map((x, i) => (
                <button key={x.id} type="button" className={i === cur ? 'on' : ''} onClick={() => (setCur(i), setTip(null))}>
                  {x.name} {x.total ? `${x.done}/${x.total}` : ''}
                </button>
              ))}
            </div>
          )}
          <div className="field-dwg-bar">
            <b>{d.name}</b>
            <span>
              설치 {d.done}/{d.total}
            </span>
            <span className="bar">
              <span style={{ width: `${d.total ? Math.round((d.done / d.total) * 100) : 0}%` }} />
            </span>
            {d.total > 0 && d.done < d.total && (
              <button type="button" className="btn-link" disabled={busy} onClick={() => toggle(d, d.icons.filter((ic) => !ic.installed).map((ic) => ic.id), true)}>
                ✓ 이 도면 모두 설치
              </button>
            )}
          </div>
          <p className="sub-text">아이콘을 누르면 설치 완료(✓), 다시 누르면 취소됩니다.</p>
          <div className="field-dwg-board">
            <img src={d.image} alt={d.name} draggable={false} />
            {d.texts.map((t) => (
              <span key={t.id} className="dwg-text" style={{ left: `${t.x}%`, top: `${t.y}%`, color: t.color, fontSize: `${8 + t.size * 2}px` }}>
                {t.text}
              </span>
            ))}
            {d.icons.map((ic) => (
              <DrawingIcon
                key={ic.id}
                type={ic.type}
                rot={ic.rot}
                scale={ic.scale}
                className={ic.installed ? 'installed' : ''}
                title={false}
                style={{ left: `${ic.x}%`, top: `${ic.y}%` }}
                onClick={() => {
                  setTip(ic);
                  toggle(d, [ic.id], !ic.installed);
                }}
              />
            ))}
          </div>
          {tip && (
            <p className="sub-text">
              {ICONS[tip.type]?.label}
              {tip.note ? ` · ${tip.note}` : ''} — {list[cur].icons.find((x) => x.id === tip.id)?.installed ? '설치 완료' : '설치 전'}
            </p>
          )}
        </>
      )}
    </div>
  );
}
