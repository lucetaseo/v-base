// 상품 도면 아이콘 한 번에 바꾸기 (기능 productIconBulk) — 설정 › 상품관리 [🎨 아이콘 한 번에]
//   지금 아이콘·이름으로 상품을 찾아 여러 개를 고르고, 아이콘과 색을 함께 바꿈
import React, { useEffect, useState } from 'react';
import { products } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { backdrop } from '../utils/backdrop.js';
import { guessIcon } from '../utils/drawingGuess.js';
import { DrawingIcon, ICONS, pickTypes } from './DrawingEditor.jsx';

const KEEP = 'keep'; // 바꾸지 않음
const flat = { position: 'static', transform: 'none', pointerEvents: 'none' };
const typeOf = (p) => p.drawingIcon || guessIcon(p.name, p.detail);

export default function ProductIconModal({ onClose, onSaved }) {
  const { handleError } = useAuth();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [now, setNow] = useState(''); // 지금 아이콘으로 거르기
  const [on, setOn] = useState(new Set()); // 고른 상품 번호
  const [icon, setIcon] = useState(KEEP);
  const [color, setColor] = useState(KEEP);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const load = () => products.list({ includeInactive: true }).then(setRows);
  useEffect(() => {
    load().catch((e) => {
      handleError(e);
      onClose();
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const words = q.trim().toLowerCase();
  const shown = (rows || []).filter((p) => (!now || typeOf(p) === now) && (!words || `${p.name} ${p.detail}`.toLowerCase().includes(words)));
  const counts = {};
  (rows || []).forEach((p) => (counts[typeOf(p)] = (counts[typeOf(p)] || 0) + 1));
  // 보이는 상품 가운데 고른 것만 바꿈 (찾는 말을 바꿔 안 보이게 된 상품이 모르게 바뀌지 않도록)
  const picked = shown.filter((p) => on.has(p.id));
  const all = shown.length > 0 && picked.length === shown.length;
  const toggle = (id) =>
    setOn((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const save = async () => {
    try {
      setBusy(true);
      const r = await products.setIcons(picked.map((p) => p.id), { ...(icon !== KEEP ? { icon } : {}), ...(color !== KEEP ? { color } : {}) });
      setDone(`상품 ${r.changed}개를 바꿨습니다.`);
      setOn(new Set());
      await load();
      onSaved?.();
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="modal-overlay" {...backdrop(onClose)}>
      <div className="customer-reg-modal stock-left-modal" role="dialog" aria-label="상품 도면 아이콘 한 번에 바꾸기" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-top-bar">
          <h3>&gt; 🎨 상품 도면 아이콘 한 번에 바꾸기</h3>
          <button type="button" className="modal-close-x" aria-label="닫기" onClick={onClose}>
            &times;
          </button>
        </div>
        <div className="picon-bar">
          <select className="input-text" value={now} aria-label="지금 아이콘" onChange={(e) => setNow(e.target.value)}>
            <option value="">지금 아이콘: 전체</option>
            {Object.keys(ICONS).filter((t) => counts[t]).map((t) => (
              <option key={t} value={t}>
                {ICONS[t].label} ({counts[t]})
              </option>
            ))}
          </select>
          <input className="input-text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="상품 이름·분류 찾기" />
          <label className="radio-item">
            <input type="checkbox" checked={all} onChange={() => setOn(all ? new Set() : new Set(shown.map((p) => p.id)))} /> 보이는 {shown.length}개 모두
          </label>
        </div>
        <div className="picon-list">
          {rows === null && <p className="page-loading">불러오는 중...</p>}
          {rows && !shown.length && <p className="sub-text" style={{ padding: 12 }}>찾는 상품이 없습니다.</p>}
          {shown.map((p) => (
            <label key={p.id} className="picon-row">
              <input type="checkbox" checked={on.has(p.id)} onChange={() => toggle(p.id)} />
              <DrawingIcon type={typeOf(p)} iconKey={`p${p.id}`} title={false} style={{ ...flat, ...(p.drawingColor ? { background: p.drawingColor } : {}) }} />
              <span style={{ minWidth: 0 }}>
                <b>{p.name}</b>
                <span className="sub-text">{p.detail}</span>
              </span>
              <span className="sub-text">{p.drawingIcon ? '직접 고름' : '자동'}</span>
            </label>
          ))}
        </div>
        <div className="picon-bar">
          <select className="input-text" value={icon} aria-label="바꿀 아이콘" onChange={(e) => setIcon(e.target.value)}>
            <option value={KEEP}>아이콘 그대로</option>
            <option value="">자동으로 (분류·이름)</option>
            {pickTypes().map((t) => (
              <option key={t} value={t}>
                {ICONS[t].label}
              </option>
            ))}
          </select>
          <select className="input-text" value={color} aria-label="바꿀 색" onChange={(e) => setColor(e.target.value)}>
            <option value={KEEP}>색 그대로</option>
            <option value="">기본 색으로</option>
            <option value="#ef4444">빨강 (세트)</option>
            <option value="#2563eb">파랑</option>
            <option value="#16a34a">초록</option>
            <option value="#9333ea">보라</option>
          </select>
          <button type="button" className="btn-dark-sm" disabled={busy || !picked.length || (icon === KEEP && color === KEEP)} onClick={save}>
            {busy ? '바꾸는 중...' : `고른 ${picked.length}개 바꾸기`}
          </button>
          {done && <span className="sub-text" role="status">✔ {done}</span>}
        </div>
        <p className="sub-text">이미 도면에 놓은 아이콘의 종류는 바뀌지 않습니다. 색은 이미 놓은 아이콘에도 바로 보입니다.</p>
      </div>
    </div>
  );
}
