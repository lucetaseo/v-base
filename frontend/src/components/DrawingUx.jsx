// 도면 업데이트 (기능 drawingUx) — 도면 편집 새 화면에 쓰는 작은 조각들
//   ItemPicker: 놓을 것 고르기 (계약 품목 · 최근 · 전체, 이름 검색, 끌어다 놓기)      — drawingUxPlace
//   Minimap: 확대했을 때 구석의 작은 전체 지도 (누르면 그 자리로)                       — drawingUxView
//   HelpCard: [?] 단축키 안내                                                         — drawingUxHelp
//   StartGuide: 빈 도면 3단계 안내                                                     — drawingUxHelp
import React, { useEffect, useState } from 'react';
import { iconKeyOf } from '../utils/drawingSymbols.js';

// 끌어다 놓기 자료 형식 (도면 판의 onDrop 이 읽음)
export const DRAG_MIME = 'application/x-dwg-item';

export function ItemPicker({ lines, placed, icons, iconsMeta, tool, toolLine, recent, onPick, Icon, colorOf }) {
  const [tab, setTab] = useState(lines.length ? 'lines' : 'all');
  const [q, setQ] = useState('');
  const norm = (v) => String(v || '').toLowerCase().replace(/\s+/g, '');
  const hit = (txt) => !q.trim() || norm(txt).includes(norm(q));
  const lineItems = lines.map((l, i) => ({ type: l.drawingIcon || 'etc', line: i, name: l.name, qty: Number(l.qty || 1), n: placed[i] || 0, color: colorOf(i), iconKey: iconKeyOf(l) }));
  const allItems = icons.map((t) => ({ type: t, line: null, name: iconsMeta[t].label }));
  const recentItems = recent
    .map((r) => (r.line !== null && lineItems[r.line] ? lineItems[r.line] : r.line === null ? allItems.find((a) => a.type === r.type) : null))
    .filter(Boolean);
  // 검색어가 있으면 탭과 상관없이 모두에서 찾음
  const rows = q.trim() ? [...lineItems, ...allItems].filter((x) => hit(x.name)) : tab === 'lines' ? lineItems : tab === 'recent' ? recentItems : allItems;
  const isOn = (x) => tool === x.type && String(toolLine) === (x.line === null ? '' : String(x.line));
  return (
    <div className="dwg-picker">
      <input className="input-text dwg-picker-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 제품·아이콘 이름 검색" />
      {!q.trim() && (
        <div className="dwg-picker-tabs">
          {lines.length > 0 && (
            <button type="button" className={tab === 'lines' ? 'on' : ''} onClick={() => setTab('lines')}>
              계약 품목 {lines.length}
            </button>
          )}
          <button type="button" className={tab === 'recent' ? 'on' : ''} onClick={() => setTab('recent')}>
            최근 {recentItems.length || ''}
          </button>
          <button type="button" className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>
            전체 아이콘
          </button>
        </div>
      )}
      <div className="dwg-picker-list">
        {rows.length === 0 && <div className="sub-text">{tab === 'recent' && !q.trim() ? '아직 놓은 것이 없습니다.' : '찾는 것이 없습니다.'}</div>}
        {rows.map((x) => (
          <button
            key={`${x.line ?? 't'}-${x.type}-${x.name}`}
            type="button"
            draggable
            className={`dwg-picker-item ${isOn(x) ? 'on' : ''} ${x.line !== null ? (x.n === x.qty ? 'ok' : x.n > x.qty ? 'over' : '') : ''}`}
            onClick={() => onPick(x.type, x.line)}
            onDragStart={(e) => {
              e.dataTransfer.setData(DRAG_MIME, JSON.stringify({ type: x.type, line: x.line }));
              e.dataTransfer.effectAllowed = 'copy';
              onPick(x.type, x.line);
            }}
            title="눌러서 고른 뒤 도면을 누르거나, 도면 위로 끌어다 놓으세요"
          >
            <Icon type={x.type} iconKey={x.iconKey} title={false} style={{ position: 'static', transform: 'none', pointerEvents: 'none', ...(x.color ? { background: x.color } : {}) }} />
            <span className="dwg-picker-name">{x.name}</span>
            {x.line !== null && (
              <span className="dwg-count">
                {x.n}/{x.qty}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

// 작은 전체 지도: 보이는 범위를 네모로, 누르거나 끌면 그 자리로 이동
export function Minimap({ image, stage, board, zoom }) {
  const [vp, setVp] = useState(null);
  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const upd = () => {
      const b = board.current;
      if (!b) return;
      const bw = b.offsetWidth;
      const bh = b.offsetHeight;
      if (!bw || !bh) return;
      setVp({ x: el.scrollLeft / bw, y: el.scrollTop / bh, w: Math.min(1, el.clientWidth / bw), h: Math.min(1, el.clientHeight / bh) });
    };
    upd();
    el.addEventListener('scroll', upd, { passive: true });
    window.addEventListener('resize', upd);
    const t = setTimeout(upd, 60); // 확대 직후 크기 반영
    return () => {
      el.removeEventListener('scroll', upd);
      window.removeEventListener('resize', upd);
      clearTimeout(t);
    };
  }, [stage, board, zoom, image]);
  if (!vp || (vp.w >= 0.9 && vp.h >= 0.9)) return null; // 거의 다 보이면 숨김
  const go = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    const fy = (e.clientY - r.top) / r.height;
    const el = stage.current;
    const b = board.current;
    el.scrollLeft = fx * b.offsetWidth - el.clientWidth / 2;
    el.scrollTop = fy * b.offsetHeight - el.clientHeight / 2;
  };
  return (
    <div
      className="dwg-minimap"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        go(e);
      }}
      onPointerMove={(e) => e.buttons && go(e)}
      title="전체 지도 — 누르거나 끌면 그 자리로"
    >
      <img src={image} alt="" draggable={false} />
      <div className="dwg-minimap-vp" style={{ left: `${vp.x * 100}%`, top: `${vp.y * 100}%`, width: `${vp.w * 100}%`, height: `${vp.h * 100}%` }} />
    </div>
  );
}

export function HelpCard({ on, onClose }) {
  const rows = [
    ['도면 누르기', '고른 아이콘·도형 놓기 (✋ 선택일 때는 고르기)'],
    ['아이콘 끌기', '옮기기'],
    on.place && ['목록에서 끌어다 놓기', '놓을 것 목록의 제품을 도면 위로 끌면 그 자리에 놓임'],
    on.undo && ['Ctrl + Z / Ctrl + Y', '되돌리기 / 다시하기'],
    on.multi && ['빈 곳을 끌기 · Shift + 누르기', '여러 개 고르기 → 한꺼번에 옮기기·줄 맞춤'],
    on.multi && ['Ctrl + C / V / D', '복사 / 붙여넣기 / 복제'],
    on.multi && ['Ctrl + A', '모두 고르기'],
    on.multi && ['화살표 (Shift 함께: 크게)', '고른 것 조금씩 옮기기'],
    on.direct && ['오른쪽 클릭', '복사·순서·크기·돌리기·잠금·지우기 메뉴'],
    on.direct && ['아이콘 모서리 □ / 위 ● 끌기', '크기 조절 / 돌리기 (Shift: 15°씩)'],
    on.direct && ['Ctrl + ] / [  (Shift 함께: 맨 앞·뒤)', '앞으로 / 뒤로'],
    on.direct && ['+ / −  ·  R (Shift+R)', '크게·작게 · 오른쪽(왼쪽)으로 90°'],
    on.direct && ['선 끝점 끌 때 Shift', '0°·45°·90° 로 맞춤'],
    on.direct && ['Shift + 끌기', '가로·세로로만 옮기기'],
    on.direct && ['글자 두 번 누르기', '도면 위에서 바로 글자 고치기 (Enter 넣기 · Esc 취소)'],
    ['Delete', '고른 것 지우기'],
    ['Esc', '고르기 풀기 · 크게 보기 닫기'],
    on.touch && ['Ctrl + 휠 · 두 손가락 벌리기', '확대·축소'],
    on.mobile && ['길게 누르기 (휴대폰)', '여러 개 고르기에 넣기·빼기'],
    on.safe && ['🔒 잠그기', '고른 것의 속성 칸에서 — 잠근 것은 옮기거나 지울 수 없음'],
  ].filter(Boolean);
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="dwg-help" onClick={(e) => e.stopPropagation()}>
        <h3>도면 편집 단축키</h3>
        <table className="dwg-help-table">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k}>
                <th>{k}</th>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="modal-actions">
          <button type="button" className="btn-dark-sm" onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}

// 빈 도면 안내: ① 파일 올리기 → ② 제품 놓기 → ③ 확정
export function StartGuide({ step, confirmable, children }) {
  const steps = [
    ['도면 파일 올리기', '그림(jpg·png)·PDF·PPT'],
    ['제품 놓기', '놓을 것에서 고르고 도면을 누르거나 끌어다 놓기'],
    confirmable ? ['확정', '[✔ 확정]을 누르면 고객 화면·계약서에 보임'] : ['저장', '[💾 도면 저장]'],
  ];
  return (
    <div className="dwg-guide-card">
      <ol>
        {steps.map(([t, d], i) => (
          <li key={t} className={i + 1 < step ? 'done' : i + 1 === step ? 'now' : ''}>
            <b>
              {i + 1 < step ? '✔' : i + 1}. {t}
            </b>
            <span className="sub-text">{d}</span>
          </li>
        ))}
      </ol>
      {children}
    </div>
  );
}
