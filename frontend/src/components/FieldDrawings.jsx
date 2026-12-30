// 기사모바일 도면 보기 + 설치 체크 (기능 drawingField)
//   공간별 도면을 탭으로 넘겨 보고, 아이콘을 누르면 '설치 완료' ✓ (다시 누르면 취소)
//   [이 도면 모두 설치] · 설치 N/M 막대 — 사무실 계약 상세 시공 도면 제목 옆에 '설치 N/M' 으로 보임
//   api: { list(), lines(), check(drawingId, iconIds, on) } — 기사는 engineerApp.drawings·checkInstall
import React, { useEffect, useState } from 'react';
import { DrawingIcon, ICONS } from './DrawingEditor.jsx';
import DrawingInfoCard from './DrawingInfoCard.jsx';
import ProductCard from './ProductCard.jsx';
import { drawingInfo } from '../api/index.js';
import { currentHasFeature } from '../constants.js';

export default function FieldDrawings({ api, onError, onCount }) {
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState(0);
  const [tip, setTip] = useState(null); // 마지막으로 누른 아이콘 (설명 한 줄)
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState('check'); // 아이콘을 누르면: 'check' 설치 체크 / 'info' 설명·사진 보기
  const [info, setInfo] = useState({}); // 도면 아이콘 정보 (기능 drawingInfo) — 누른 아이콘의 설명·예시 사진
  useEffect(() => {
    if (open && currentHasFeature('drawingInfo')) drawingInfo.list().then(setInfo).catch(() => {});
  }, [open]);

  const [lines, setLines] = useState([]); // 품목 줄마다 제품 사진·사양 (기능 fieldProduct)
  useEffect(() => {
    if (open && api.lines && currentHasFeature('fieldProduct')) api.lines().then(setLines).catch(() => {});
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // 아이콘에 이어진 제품 (사진·사양·내용이 있을 때만)
  const productOf = (ic) => {
    const l = ic.line === null || ic.line === undefined ? null : lines[ic.line];
    return l && (l.photo || l.spec || l.detail) ? l : null;
  };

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
  // 이 도면에 볼 정보가 있는 아이콘이 있으면 [설치 체크]·[정보 보기]를 나눔 — 정보만 보려다 설치 완료(→ 정산)로 체크되지 않게
  const hasInfo = !!d && d.icons.some((ic) => productOf(ic) || info[ic.type]?.desc || info[ic.type]?.photo || info[ic.type]?.label);
  const looking = hasInfo && mode === 'info';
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
          {hasInfo && (
            <div className="field-dwg-mode">
              <button type="button" className={looking ? '' : 'on'} onClick={() => (setMode('check'), setTip(null))}>✓ 설치 체크</button>
              <button type="button" className={looking ? 'on' : ''} onClick={() => (setMode('info'), setTip(null))}>ℹ️ 정보 보기</button>
            </div>
          )}
          <p className="sub-text">{looking ? '아이콘을 누르면 제품 설명과 사진이 보입니다. (설치 체크는 바뀌지 않습니다)' : '아이콘을 누르면 설치 완료(✓), 다시 누르면 취소됩니다.'}</p>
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
                iconKey={ic.iconKey}
                className={ic.installed ? 'installed' : ''}
                title={false}
                style={{ left: `${ic.x}%`, top: `${ic.y}%`, ...(ic.color ? { background: ic.color } : {}) }}
                onClick={() => {
                  setTip(ic);
                  if (!looking) toggle(d, [ic.id], !ic.installed);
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
          {looking && tip && productOf(tip) && <ProductCard key={tip.id} icon={tip} line={productOf(tip)} />}
          {looking && tip && <DrawingInfoCard type={tip.type} info={info[tip.type]} loadPhoto={(t) => drawingInfo.photo(t)} />}
          {looking && tip && !productOf(tip) && !(info[tip.type]?.desc || info[tip.type]?.photo || info[tip.type]?.label) && <p className="sub-text">이 아이콘은 등록된 정보가 없습니다.</p>}
        </>
      )}
    </div>
  );
}
