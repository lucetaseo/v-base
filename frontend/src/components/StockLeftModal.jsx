// 남은 자재 창 (기능 materialStockView) — 자재요청 화면에서 재고 품목별 남은 수량을 바로 봄 (고치는 것은 재고체크 화면)
import React, { useEffect, useState } from 'react';
import { materials } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { backdrop } from '../utils/backdrop.js';

const n = (v) => Number(v).toLocaleString('ko-KR');

export default function StockLeftModal({ onClose, onOpenStock }) {
  const { handleError } = useAuth();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  // 열 때마다 새로 읽음
  useEffect(() => {
    materials
      .stockBoard()
      .then(setRows)
      .catch((e) => {
        handleError(e);
        onClose();
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const words = q.trim().toLowerCase();
  const lowCount = (rows || []).filter((r) => r.low).length;
  const shown = (rows || []).filter((r) => (!lowOnly || r.low) && (!words || `${r.name} ${r.spec} ${r.category}`.toLowerCase().includes(words)));
  // 부족한 까닭: 시공에 드는 수량이 모자람 → 없음 → 부족 알림 수량 이하
  const warn = (r) => (r.short > 0 ? `${n(r.short)}${r.unit} 모자람` : r.qty <= 0 ? '재고 없음' : r.low ? '부족' : '');

  return (
    <div className="modal-overlay" {...backdrop(onClose)}>
      <div className="customer-reg-modal stock-left-modal" role="dialog" aria-label="남은 자재" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-top-bar">
          <h3>&gt; 📦 남은 자재</h3>
          <button type="button" className="modal-close-x" aria-label="닫기" onClick={onClose}>
            &times;
          </button>
        </div>
        <div className="stock-left-bar">
          <input className="input-text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="품목 이름·규격 찾기" />
          <button type="button" className={`btn-preset ${lowOnly ? 'active' : ''}`} aria-pressed={lowOnly} onClick={() => setLowOnly((v) => !v)}>
            부족한 것만 {lowCount}
          </button>
          {onOpenStock && (
            <button type="button" className="btn-link" onClick={onOpenStock}>
              재고체크에서 고치기 ›
            </button>
          )}
        </div>
        <div className="stock-left-list">
          {!rows && <p className="page-loading">불러오는 중...</p>}
          {rows && !shown.length && <p className="no-data">{rows.length ? '찾는 품목이 없습니다.' : '등록된 재고 품목이 없습니다. 통계정보 › 재고체크에서 먼저 등록해 주세요.'}</p>}
          {shown.map((r) => (
            <div key={r.id} className={`stock-left-row ${r.low ? 'low' : ''}`}>
              <span className="today-who">
                <b>{r.name}</b> {r.spec && <span className="sub-text">{r.spec}</span>}
                {r.need > 0 && <small>앞으로 시공에 {n(r.need)}{r.unit} 필요</small>}
              </span>
              <span className="stock-left-qty">
                <b>{n(r.qty)}</b> {r.unit}
                {warn(r) && <small>{warn(r)}</small>}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
