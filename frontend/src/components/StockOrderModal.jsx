// 부족한 자재 주문서 (기능 stockOrder) — 재고체크에서 모자란 품목·수량을 모아 거래처에 보낼 글·엑셀로
//   추천 수량 = 시공일 잡힌 계약 수량 + 부족 알림 수량 − 지금 재고 − 이미 주문한 수량 (고칠 수 있음)
//   보내기는 직접 (카톡·문자에 붙여넣기) → [주문함으로 표시]를 누르면 재고 목록에 '주문 중 n' (입고하면 저절로 줄어듦)
import React, { useMemo, useState } from 'react';
import { stocks } from '../api/index.js';
import { backdrop } from '../utils/backdrop.js';
import { today } from '../utils/date.js';
import { downloadExcel } from '../utils/excel.js';
import { orderNeed } from '../utils/stockOrder.js';

const num = (n) => (Number(n) || 0).toLocaleString('ko-KR', { maximumFractionDigits: 2 });
const clean = (v) => v.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');

export default function StockOrderModal({ rows, shortage, company, canExcel, onDone, onClose, onError }) {
  const needOf = (r) => shortage[r.id]?.need || 0;
  const active = useMemo(() => rows.filter((r) => r.active !== false), [rows]);
  // { 품목 번호: { on, qty } } — 처음에는 모자란 품목만
  const [pick, setPick] = useState(() => Object.fromEntries(active.map((r) => [r.id, orderNeed(r, needOf(r))]).filter(([, q]) => q > 0).map(([id, q]) => [id, { on: true, qty: String(q) }])));
  const [to, setTo] = useState('');
  const [due, setDue] = useState('');
  const [place, setPlace] = useState(company?.address || '');
  const [memo, setMemo] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const shown = active.filter((r) => pick[r.id]);
  const chosen = shown.filter((r) => pick[r.id].on && Number(pick[r.id].qty) > 0).map((r) => ({ ...r, order: Number(pick[r.id].qty) }));
  const set = (id, patch) => setPick((p) => ({ ...p, [id]: { ...p[id], ...patch } }));

  const text = [
    `[${company?.name || ''}] 자재 주문 (${today()})`,
    !!to.trim() && `받는 곳: ${to.trim()}`,
    '',
    ...chosen.map((r, i) => `${i + 1}. ${r.name}${r.spec ? ` (${r.spec})` : ''} - ${num(r.order)}${r.unit}`),
    '',
    !!due && `필요한 날짜: ${due}`,
    !!place.trim() && `배송지: ${place.trim()}`,
    memo.trim() || false,
  ]
    .filter((x) => x !== false)
    .join('\n')
    .trim();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setMsg('주문 글을 복사했습니다. 카톡이나 문자에 붙여 넣어 보내세요.');
    } catch {
      window.prompt('아래 글을 복사해 주세요.', text);
    }
  };
  const mark = async () => {
    setBusy(true);
    try {
      await stocks.setOrdered(chosen.map((r) => ({ id: r.id, qty: r.order })), true);
      onDone();
    } catch (e) {
      onError(e);
      setBusy(false);
    }
  };

  return (
    <div className="modal-overlay" {...backdrop(onClose)}>
      <div className="customer-reg-modal wide stock-order" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-top-bar">
          <h3>&gt; 부족한 자재 주문서</h3>
          <button type="button" className="modal-close-x" onClick={onClose}>&times;</button>
        </div>
        <div className="stock-order-body">
          {!shown.length && <p className="no-data">지금 주문할 만큼 모자란 품목이 없습니다. 아래에서 품목을 골라 넣을 수 있습니다.</p>}
          {shown.map((r) => (
            <div key={r.id} className={`stock-order-row ${pick[r.id].on ? '' : 'off'}`}>
              <label>
                <input type="checkbox" checked={pick[r.id].on} onChange={(e) => set(r.id, { on: e.target.checked })} />
                <span>
                  <b>{r.name}</b> {r.spec}
                  <small>
                    지금 {num(r.qty)}{r.unit}
                    {needOf(r) > 0 && ` · 계약 예정 ${num(needOf(r))}`}
                    {r.minQty > 0 && ` · 부족 알림 ${num(r.minQty)}`}
                    {r.ordered && ` · 주문 중 ${num(r.ordered.qty)}`}
                  </small>
                </span>
              </label>
              <span className="nowrap">
                <input className="input-text text-right" inputMode="decimal" aria-label={`${r.name} 주문 수량`} value={pick[r.id].qty} onChange={(e) => set(r.id, { qty: clean(e.target.value) })} /> {r.unit}
              </span>
            </div>
          ))}
          <select className="input-select stock-order-add" value="" onChange={(e) => e.target.value && set(Number(e.target.value), { on: true, qty: '1' })}>
            <option value="">+ 다른 품목 넣기</option>
            {active.filter((r) => !pick[r.id]).map((r) => (
              <option key={r.id} value={r.id}>{r.name}{r.spec ? ` (${r.spec})` : ''} — 현재 {num(r.qty)}{r.unit}</option>
            ))}
          </select>
          <div className="stock-order-fields">
            <label>거래처 <input className="input-text" value={to} onChange={(e) => setTo(e.target.value)} placeholder="보낼 곳 이름 (안 적어도 됨)" /></label>
            <label>필요한 날짜 <input type="date" className="input-text" value={due} min={today()} onChange={(e) => setDue(e.target.value)} /></label>
            <label>배송지 <input className="input-text" value={place} onChange={(e) => setPlace(e.target.value)} /></label>
            <label>덧붙일 말 <input className="input-text" value={memo} onChange={(e) => setMemo(e.target.value)} /></label>
          </div>
          {chosen.length > 0 && <pre className="stock-order-text">{text}</pre>}
          {msg && <p className="text-done">{msg}</p>}
        </div>
        <div className="form-bottom-btns">
          <button type="button" className="btn-dark-lg" disabled={!chosen.length} onClick={copy}>📋 주문 글 복사</button>
          {canExcel && (
            <button type="button" className="btn-dark-lg" disabled={!chosen.length} onClick={() => downloadExcel(chosen.map((r, i) => ({ No: i + 1, 품목: r.name, 색상규격: r.spec, 수량: r.order, 단위: r.unit })), '주문서', '자재주문서')}>
              📄 엑셀
            </button>
          )}
          <button type="button" className="btn-dark-lg" disabled={!chosen.length || busy} onClick={mark}>✔ 주문함으로 표시</button>
          <button type="button" className="btn-dark-lg cancel" onClick={onClose}>닫기</button>
        </div>
      </div>
    </div>
  );
}
