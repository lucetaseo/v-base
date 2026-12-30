// 도면에서 견적 만들기 (기능 drawingQuote) — 모든 도면의 아이콘을 세어 계약 품목(상품내역)을 채움
//   · 제품이 연결된 아이콘: 그 품목의 수량을 도면 개수로 (계약 수량과 다른 줄만 보여 줌)
//   · 제품 연결이 안 된 아이콘: 종류별로 묶어 상품을 골라 새 품목 줄로 추가 (상품관리의 도면 아이콘이 같은 상품을 먼저 추천)
//     고른 상품이 이미 견적에 있으면 새 줄 대신 그 줄에 더함 (같은 상품 줄이 두 개 생기지 않게)
//   [적용] → onApply({ qty: [[줄 번호, 수량]], add: [{ product, count }], link: { 아이콘 종류: 줄 번호 | 'new:k' } })
//     저장은 계약 [저장] 때 (계약 등록·수정 화면)
import React, { useEffect, useState } from 'react';
import { products as productsApi } from '../api/index.js';
import { guessIcon } from '../utils/drawingGuess.js';
import { ICONS, NOT_PRICED } from './DrawingEditor.jsx'; // NOT_PRICED: 스위치·콘센트 — 기본으로 체크 안 함

export default function DrawingQuote({ lines, icons, onApply, onClose }) {
  const [products, setProducts] = useState(null);
  const [rows, setRows] = useState(null);
  // 품목 줄별 도면 아이콘 수 (제품 연결된 것)
  const placed = {};
  icons.forEach((ic) => Number.isInteger(ic.line) && (placed[ic.line] = (placed[ic.line] || 0) + 1));
  // 상품이 이미 들어 있는 품목 줄 번호 (-1 = 없음)
  const lineOfProduct = (id) => (id ? lines.findIndex((l) => Number(l.productId) === Number(id)) : -1);
  useEffect(() => {
    // 상품 목록을 불러와 추천 줄 만들기
    productsApi
      .list()
      .then((ps) => {
        const live = ps.filter((p) => p.active !== false);
        setProducts(live);
        const qtyRows = lines
          .map((l, i) => ({ key: `q${i}`, mode: 'qty', i, name: l.name, from: Number(l.qty || 0), to: placed[i] || 0 }))
          .filter((r) => r.to !== r.from);
        const byType = {};
        icons.filter((ic) => !Number.isInteger(ic.line)).forEach((ic) => (byType[ic.type] = (byType[ic.type] || 0) + 1));
        const addRows = Object.entries(byType).map(([type, count]) => {
          const p = live.find((x) => x.drawingIcon === type) || live.find((x) => guessIcon(x.name, x.detail) === type);
          return { key: `a${type}`, mode: 'add', type, count, productId: p ? String(p.id) : '', on: !!p && !NOT_PRICED.includes(type) };
        });
        setRows([...qtyRows.map((r) => ({ ...r, on: r.to > 0 })), ...addRows]);
      })
      .catch(() => setProducts([]));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 줄 하나 고치기
  const setRow = (key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const picked = (rows || []).filter((r) => r.on && (r.mode === 'qty' || r.productId));
  // 적용할 결과 계산: 줄 수량(기존 줄에 더하는 것 포함) · 새 줄 · 아이콘 연결
  const plan = () => {
    const qty = new Map(picked.filter((r) => r.mode === 'qty').map((r) => [r.i, r.to]));
    const add = [];
    const link = {};
    picked
      .filter((r) => r.mode === 'add')
      .forEach((r) => {
        const i = lineOfProduct(r.productId);
        if (i >= 0) {
          qty.set(i, (placed[i] || 0) + r.count); // 이 줄 아이콘 수 + 새로 연결할 아이콘 수
          link[r.type] = i;
        } else {
          link[r.type] = `new:${add.length}`;
          add.push({ product: products.find((p) => p.id === Number(r.productId)), count: r.count });
        }
      });
    return { qty: [...qty], add, link };
  };
  const result = rows ? plan() : { qty: [], add: [], link: {} };
  const finalQty = new Map(result.qty);
  // [적용]
  const apply = () => onApply(result);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="dwg-source-modal dwg-quote-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-top-bar">
          <h3>&gt; 도면으로 견적 만들기</h3>
          <button type="button" className="modal-close-x" onClick={onClose}>
            &times;
          </button>
        </div>
        <p className="sub-text">모든 도면의 아이콘 {icons.length}개를 세었습니다. 바꿀 줄만 체크하고 [적용]을 누르세요. 적용 후 계약 [저장]을 눌러야 저장됩니다.</p>
        {!rows && <p className="sub-text">계산 중...</p>}
        {rows && !rows.length && <p className="dwg-quote-ok">✔ 견적 품목과 도면 개수가 모두 같습니다. 바꿀 것이 없습니다.</p>}
        {rows && rows.length > 0 && (
          <table className="customer-table dwg-quote-table">
            <thead>
              <tr>
                <th>적용</th>
                <th>품목</th>
                <th>지금 견적</th>
                <th>도면 개수 → 바꿀 견적</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className={r.on ? '' : 'off'}>
                  <td>
                    <input type="checkbox" checked={r.on} disabled={r.mode === 'add' && !r.productId} onChange={(e) => setRow(r.key, { on: e.target.checked })} />
                  </td>
                  {r.mode === 'qty' ? (
                    <>
                      <td className="text-left">{r.name}</td>
                      <td>{r.from}개</td>
                      <td>
                        <b>{finalQty.get(r.i) ?? r.to}개</b>
                        {finalQty.has(r.i) && finalQty.get(r.i) !== r.to && <span className="sub-text"> (아래 연결 안 된 아이콘 더함)</span>}
                        {r.to === 0 && !finalQty.get(r.i) && <span className="sub-text"> (도면에 없음 — 0개로)</span>}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="text-left">
                        <span className="dwg-quote-new">새 품목</span> {ICONS[r.type]?.label} <span className="sub-text">(제품 연결 안 된 아이콘)</span>
                        <div>
                          <select className="input-text" value={r.productId} onChange={(e) => setRow(r.key, { productId: e.target.value, on: !!e.target.value })}>
                            <option value="">상품 고르기…</option>
                            {(products || []).map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} — {Number(p.price || 0).toLocaleString('ko-KR')}원
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>
                      <td>-</td>
                      <td>
                        <b>{r.count}개</b>{' '}
                        <span className="sub-text">
                          {lineOfProduct(r.productId) >= 0
                            ? `이미 있는 '${lines[lineOfProduct(r.productId)].name}' 줄에 더함${r.on ? ` → ${finalQty.get(lineOfProduct(r.productId))}개` : ''}`
                            : '새 줄로 추가'}{' '}
                          · 아이콘도 이 품목에 연결
                        </span>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="modal-actions">
          <button type="button" className="btn-dark-lg sm" disabled={!picked.length} onClick={apply}>
            {picked.length ? `${picked.length}줄 적용` : '적용할 줄 없음'}
          </button>
          <button type="button" className="btn-dark-lg sm cancel" onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
