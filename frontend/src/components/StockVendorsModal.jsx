// 자재 거래처 등록 (기능 vendorContact) — 재고체크 [📇 거래처]: 이름·전화번호, 품목에 지정해 두면 주문서에서 바로 문자·전화
import React, { useState } from 'react';
import { stocks } from '../api/index.js';
import { backdrop } from '../utils/backdrop.js';
import { formatTel } from '../utils/format.js';

export default function StockVendorsModal({ vendors, onSaved, onClose, onError }) {
  const [rows, setRows] = useState(() => (vendors.length ? vendors.map((v) => ({ ...v, phone: formatTel(v.phone) })) : [{ id: 0, name: '', phone: '' }]));
  const [busy, setBusy] = useState(false);
  const set = (i, patch) => setRows((list) => list.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      onSaved(await stocks.saveVendors(rows));
    } catch (err) {
      onError(err);
      setBusy(false);
    }
  };
  return (
    <div className="modal-overlay" {...backdrop(onClose)}>
      <form className="customer-reg-modal stock-order" onSubmit={save} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-top-bar">
          <h3>&gt; 자재 거래처</h3>
          <button type="button" className="modal-close-x" aria-label="닫기" onClick={onClose}>&times;</button>
        </div>
        <div className="stock-order-body">
          <p className="sub-text">자재를 주문하는 곳의 이름과 전화번호를 적어 두세요. 품목 [수정]에서 거래처를 고르면 [🧾 부족한 자재 주문서]에서 바로 문자·전화를 할 수 있습니다.</p>
          {rows.map((r, i) => (
            <div key={i} className="stock-vendor-row">
              <input className="input-text" aria-label={`거래처 ${i + 1} 이름`} placeholder="거래처 이름" maxLength={30} value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
              <input className="input-text" aria-label={`거래처 ${i + 1} 전화번호`} placeholder="전화번호" type="tel" value={r.phone} onChange={(e) => set(i, { phone: e.target.value })} onBlur={() => set(i, { phone: formatTel(r.phone) })} />
              <button type="button" className="btn-text-danger" onClick={() => setRows((list) => list.filter((_, k) => k !== i))}>빼기</button>
            </div>
          ))}
          <button type="button" className="btn-link" onClick={() => setRows((list) => [...list, { id: 0, name: '', phone: '' }])}>+ 거래처 추가</button>
        </div>
        <div className="form-bottom-btns">
          <button type="submit" className="btn-dark-lg" disabled={busy}>저장</button>
          <button type="button" className="btn-dark-lg cancel" onClick={onClose}>닫기</button>
        </div>
      </form>
    </div>
  );
}
