// 통계정보 > 재고체크 화면
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { products as productsApi, stocks } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { currentHasFeature, currentPurchaseCategories, exampleText } from '../constants.js';
import { today } from '../utils/date.js';
import { downloadExcel } from '../utils/excel.js';
import StockOrderModal from '../components/StockOrderModal.jsx';
import StockVendorsModal from '../components/StockVendorsModal.jsx';
import { orderNeed } from '../utils/stockOrder.js';

// 통계정보 > 재고체크: 페인트·자재 품목별 현재고, 입고 / 사용 / 실사(실제로 세어 본 수량) 기록
const MOVE_TYPES = [
  ['입고', '들어온 수량 (+)'],
  ['사용', '쓴 수량 (−)'],
  ['실사', '실제로 세어 본 남은 수량 (그 수량으로 맞춤)'],
];
// 수량을 읽기 쉽게 (1,234.5)
const num = (n) => (Number(n) || 0).toLocaleString('ko-KR', { maximumFractionDigits: 2 });
// 수량 입력에서 숫자·소수점만 남기기
const cleanQty = (v) => v.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');
// 최소 수량 이하인지 (부족 표시)
const low = (r) => r.minQty > 0 && r.qty <= r.minQty;

// 새 품목 입력 양식
const emptyItem = () => ({ name: '', category: '공통', spec: '', unit: '통', minQty: '', startQty: '', memo: '', productIds: [] });
// 새 입고·사용·실사 기록 입력 양식
const emptyMove = () => ({ itemId: '', date: today(), type: '사용', qty: '', memo: '' });

// 기록마다 그 시점의 재고 (최근 기록이 위로)
function withBalance(moves = []) {
  let q = 0;
  return [...moves]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .map((m) => {
      q = m.type === '실사' ? m.qty : m.type === '입고' ? q + m.qty : q - m.qty;
      return { ...m, after: Math.round(q * 100) / 100 };
    })
    .reverse();
}

// 재고체크 화면: 품목 목록 · 물품 사용/입고/실사 · 품목 등록
export default function StockPage() {
  const { can, company, handleError } = useAuth();
  const orderOn = currentHasFeature('stockOrder'); // 부족한 자재 주문서
  const [orderOpen, setOrderOpen] = useState(false);
  // 자재 거래처 (기능 vendorContact): 품목마다 지정 → 주문서에서 거래처별 문자·전화
  const vendorOn = currentHasFeature('vendorContact');
  const [vendors, setVendors] = useState([]);
  const [vendorOpen, setVendorOpen] = useState(false);
  useEffect(() => {
    if (vendorOn) stocks.vendors().then(setVendors).catch(handleError);
  }, [vendorOn, handleError]);
  const [rows, setRows] = useState([]);
  const [item, setItem] = useState(emptyItem);
  const [pickedId, setPickedId] = useState(null);
  const [move, setMove] = useState(emptyMove);
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState('use'); // 위쪽 입력창: 'use' 물품 사용(입고·실사) / 'item' 물품 등록
  const topRef = useRef(null);
  const qtyRef = useRef(null);
  // 계약 대비 재고 부족 (기능 stockShortage): 재고 품목에 상품 연결 → 시공일 잡힌 계약 수량과 비교
  const shortOn = currentHasFeature('stockShortage');
  const [productList, setProductList] = useState([]);
  const [shortage, setShortage] = useState({}); // { 재고 품목 번호: { need, short, contracts } }
  const [productQ, setProductQ] = useState('');
  const loadShortage = useCallback(() => {
    if (!shortOn) return;
    stocks
      .shortage()
      .then((list) => setShortage(Object.fromEntries(list.map((x) => [x.id, x]))))
      .catch(() => setShortage({}));
  }, [shortOn]);
  // 연결할 상품 목록 · 부족 계산 불러오기
  useEffect(() => {
    if (!shortOn) return;
    productsApi.list().then(setProductList).catch(() => setProductList([]));
    loadShortage();
  }, [shortOn, loadShortage]);

  const load = useCallback(
    () =>
      stocks
        .list({ includeInactive: true })
        .then((list) => {
          setRows(list);
          return list;
        })
        .catch(handleError),
    [handleError],
  );
  // 처음 열 때 불러오기 (품목이 없으면 품목 등록 화면부터)
  useEffect(() => {
    load().then((list) => {
      if (list && !list.some((r) => r.active !== false)) setMode('item'); // 품목이 없으면 등록부터
    });
  }, [load]);

  // 저장·삭제 공통: 처리 중 표시 → 목록 다시 읽기
  const run = async (fn) => {
    setSaving(true);
    try {
      await fn();
      await load();
      loadShortage();
    } catch (err) {
      handleError(err);
    } finally {
      setSaving(false);
    }
  };

  // 검색어·구분·부족만·사용 안 함 보기 조건에 맞는 품목만
  const shown = useMemo(() => {
    const q = query.trim();
    return rows.filter(
      (r) =>
        (showInactive || r.active !== false) &&
        (!cat || r.category === cat) &&
        (!lowOnly || low(r)) &&
        (!q || `${r.name} ${r.spec} ${r.memo}`.includes(q)),
    );
  }, [rows, query, cat, lowOnly, showInactive]);
  const picked = rows.find((r) => r.id === pickedId);
  const activeRows = rows.filter((r) => r.active !== false);
  const moveItem = rows.find((r) => r.id === Number(move.itemId));

  // 품목 줄의 [사용]/[입고]/[실사] → 위쪽 '물품 사용' 창에 그 품목·종류를 넣고 수량 칸으로
  const startMove = (r, type) => {
    setMode('use');
    setMove((m) => ({ ...m, itemId: r.id, type, qty: '' }));
    setPickedId(r.id);
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => qtyRef.current?.focus(), 300);
  };
  const lowCount = rows.filter((r) => r.active !== false && low(r)).length;
  const orderCount = rows.filter((r) => r.active !== false && orderNeed(r, shortage[r.id]?.need) > 0).length; // 주문할 품목 수
  // [주문함 지우기]: 취소했거나 잘못 표시했을 때
  const clearOrdered = (r) => window.confirm(`[${r.name}] 주문 중 ${num(r.ordered.qty)}${r.unit} 표시를 지울까요?`) && run(() => stocks.setOrdered([{ id: r.id, qty: 0 }]));
  const shortCount = Object.values(shortage).filter((x) => x.short > 0).length;

  // 품목 저장 (새로 / 수정)
  const saveItem = (e) => {
    e.preventDefault();
    run(async () => {
      const saved = await stocks.saveItem(item);
      setItem(emptyItem());
      if (!item.id) {
        setPickedId(saved.id);
        setMove((m) => ({ ...m, itemId: saved.id }));
      }
    });
  };

  // 품목 지우기 (기록이 있으면 '사용 안 함'으로만)
  const removeItem = (r) => {
    const msg = r.moves?.length ? `[${r.name}] 입출고 기록이 있어 '사용 안 함'으로 바꿉니다. 계속할까요?` : `[${r.name}] 품목을 삭제할까요?`;
    if (!window.confirm(msg)) return;
    run(async () => {
      await stocks.removeItem(r.id);
      if (pickedId === r.id) setPickedId(null);
    });
  };

  // 입고·사용·실사 기록 저장
  const addMove = (e) => {
    e.preventDefault();
    run(async () => {
      await stocks.addMove(moveItem.id, move);
      setPickedId(moveItem.id); // 아래에 그 품목 기록이 보이게
      setMove((m) => ({ ...emptyMove(), itemId: m.itemId, date: m.date, type: m.type }));
    });
  };

  // 기록 하나 지우기 (한 번 묻고)
  const removeMove = (m) => {
    if (!window.confirm(`${m.date} ${m.type} ${num(m.qty)}${picked.unit} 기록을 삭제할까요?`)) return;
    run(() => stocks.removeMove(picked.id, m.id));
  };

  return (
    <div className="page-card">
      <h2>재고체크</h2>
      <ul className="notice-list">
        <li>[물품 등록]으로 {exampleText('stockKind')} 품목을 만들고, [물품 사용]이나 목록의 [사용] 버튼으로 쓴 수량을 적으면 현재고가 자동으로 계산됩니다.</li>
        <li>실사: 창고에서 실제로 세어 본 남은 수량을 적으면 그 수량으로 맞춰집니다.</li>
        <li>[매입관리]에서 매입을 등록할 때 재고 품목을 고르면 입고가 함께 기록됩니다.</li>
        <li>부족 알림 수량을 정해 두면 그 이하로 남았을 때 빨간색으로 표시됩니다.</li>
        {shortOn && <li>품목 [수정]에서 <b>연결 상품</b>(예: 실링팬 상품)을 고르면, 오늘 이후 시공일이 잡힌 계약의 수량 합계와 재고를 비교해 모자라면 &apos;계약 예정&apos; 칸에 빨간색으로 보입니다.</li>}
      </ul>

      <div className="stock-mode" ref={topRef}>
        <button type="button" className={mode === 'use' ? 'active' : ''} onClick={() => setMode('use')}>
          ✏️ 물품 사용
        </button>
        <button type="button" className={mode === 'item' ? 'active' : ''} onClick={() => setMode('item')}>
          📦 물품 등록
        </button>
      </div>

      {mode === 'use' && (
        <form className="purchase-form" onSubmit={addMove}>
          <label className="wide">
            <span>품목</span>
            <select className="input-select" value={move.itemId} onChange={(e) => setMove({ ...move, itemId: e.target.value ? Number(e.target.value) : '' })} required>
              <option value="">품목을 고르세요</option>
              {activeRows.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                  {r.spec ? ` (${r.spec})` : ''} — 현재 {num(r.qty)}
                  {r.unit}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>날짜</span>
            <input type="date" className="input-date" value={move.date} onChange={(e) => setMove({ ...move, date: e.target.value })} required />
          </label>
          <div className="stock-move-types">
            {MOVE_TYPES.map(([t, help]) => (
              <label key={t} className={`radio-tag ${move.type === t ? 'selected' : ''}`} title={help}>
                <input type="radio" checked={move.type === t} onChange={() => setMove({ ...move, type: t })} />
                {t}
              </label>
            ))}
          </div>
          <label>
            <span>{move.type === '실사' ? '실제 남은 수량' : '수량'}{moveItem ? `(${moveItem.unit})` : ''}</span>
            <input ref={qtyRef} className="input-text text-right" inputMode="decimal" value={move.qty} onChange={(e) => setMove({ ...move, qty: cleanQty(e.target.value) })} placeholder="0" required />
          </label>
          <label className="wide">
            <span>메모</span>
            <input className="input-text" value={move.memo} onChange={(e) => setMove({ ...move, memo: e.target.value })} placeholder="예: ○○아파트 현장 사용" />
          </label>
          <div className="purchase-form-actions">
            <button type="submit" className="btn-dark-lg sm" disabled={saving || !moveItem}>
              {move.type} 기록
            </button>
          </div>
          <p className="sub-text stock-move-help">{MOVE_TYPES.find(([t]) => t === move.type)[1]}</p>
        </form>
      )}

      {mode === 'item' && (
      <form className="purchase-form" onSubmit={saveItem}>
        <label className="wide">
          <span>품목명</span>
          <input className="input-text" value={item.name} onChange={(e) => setItem({ ...item, name: e.target.value })} placeholder={`예: ${exampleText('stockName')}`} required />
        </label>
        <label>
          <span>구분</span>
          <select className="input-select" value={item.category} onChange={(e) => setItem({ ...item, category: e.target.value })}>
            {currentPurchaseCategories().map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          <span>색상·규격</span>
          <input className="input-text" value={item.spec} onChange={(e) => setItem({ ...item, spec: e.target.value })} placeholder={`예: ${exampleText('stockSpec')}`} />
        </label>
        <label>
          <span>단위</span>
          <input className="input-text" value={item.unit} onChange={(e) => setItem({ ...item, unit: e.target.value })} placeholder="통 / 개 / 박스" />
        </label>
        <label>
          <span>부족 알림 수량</span>
          <input className="input-text text-right" inputMode="decimal" value={item.minQty} onChange={(e) => setItem({ ...item, minQty: cleanQty(e.target.value) })} placeholder="0" />
        </label>
        {!item.id && (
          <label>
            <span>지금 남은 수량</span>
            <input className="input-text text-right" inputMode="decimal" value={item.startQty} onChange={(e) => setItem({ ...item, startQty: cleanQty(e.target.value) })} placeholder="0" />
          </label>
        )}
        {vendorOn && (
          <label>
            <span>거래처</span>
            <select className="input-select" value={item.vendorId || 0} onChange={(e) => setItem({ ...item, vendorId: Number(e.target.value) })}>
              <option value={0}>{vendors.length ? '지정 안 함' : '먼저 [📇 거래처] 등록'}</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          </label>
        )}
        <label className="wide">
          <span>메모</span>
          <input className="input-text" value={item.memo} onChange={(e) => setItem({ ...item, memo: e.target.value })} />
        </label>
        {shortOn && (
          <div className="wide stock-products">
            <span>
              연결 상품 <small className="sub-text">— 이 자재가 들어가는 상품(예: 실링팬)을 고르면 시공일 잡힌 계약 수량과 재고를 비교합니다.</small>
            </span>
            <input className="input-text" value={productQ} onChange={(e) => setProductQ(e.target.value)} placeholder="상품 이름 찾기" />
            <div className="stock-product-list">
              {productList
                .filter((p) => (item.productIds || []).includes(p.id) || (productQ.trim() && p.name.includes(productQ.trim())))
                .slice(0, 40)
                .map((p) => {
                  const on = (item.productIds || []).includes(p.id);
                  return (
                    <label key={p.id} className={`radio-item ${on ? 'on' : ''}`}>
                      <input type="checkbox" checked={on} onChange={() => setItem({ ...item, productIds: on ? item.productIds.filter((x) => x !== p.id) : [...(item.productIds || []), p.id] })} /> {p.name}
                      <small className="sub-text"> {p.category}</small>
                    </label>
                  );
                })}
              {!(item.productIds || []).length && !productQ.trim() && <span className="sub-text">상품 이름을 적으면 고를 수 있습니다.</span>}
            </div>
          </div>
        )}
        <div className="purchase-form-actions">
          <button type="submit" className="btn-dark-lg sm" disabled={saving}>
            {item.id ? '품목 수정 저장' : '+ 품목 등록'}
          </button>
          {item.id && (
            <button type="button" className="btn-dark-lg sm cancel" onClick={() => setItem(emptyItem())}>
              취소
            </button>
          )}
        </div>
      </form>
      )}

      <div className="filter-row">
        <input className="input-text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="품목·규격 검색" style={{ maxWidth: 200 }} />
        <select className="input-select" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">전체 구분</option>
          {currentPurchaseCategories().map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <label className="eng-done-only">
          <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} /> 부족만 보기
        </label>
        <label className="eng-done-only">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> 사용 안 함 포함
        </label>
        {vendorOn && (
          <button type="button" className="btn-dark-lg sm" style={{ marginLeft: 'auto' }} onClick={() => setVendorOpen(true)}>
            📇 거래처{vendors.length > 0 && ` (${vendors.length})`}
          </button>
        )}
        {orderOn && (
          <button type="button" className="btn-dark-lg sm" style={vendorOn ? undefined : { marginLeft: 'auto' }} onClick={() => setOrderOpen(true)}>
            🧾 부족한 자재 주문서{orderCount > 0 && ` (${orderCount})`}
          </button>
        )}
        {can('excel.export') && (
          <button
            type="button"
            className="btn-dark-lg sm"
            style={orderOn ? undefined : { marginLeft: 'auto' }}
            onClick={() =>
              downloadExcel(
                shown.map((r) => ({ 품목: r.name, 구분: r.category, 색상규격: r.spec, 현재고: r.qty, 단위: r.unit, 부족알림: r.minQty, 상태: low(r) ? '부족' : '', 메모: r.memo })),
                '재고',
                `재고_${today()}`,
              )
            }
          >
            📄 엑셀다운로드
          </button>
        )}
      </div>

      <div className="amount-cards">
        <div className="amount-card">
          <span>품목</span>
          <b>{rows.filter((r) => r.active !== false).length}개</b>
        </div>
        <div className={`amount-card ${lowCount ? 'due' : 'done'}`}>
          <span>부족 품목</span>
          <b>{lowCount}개</b>
          <small>부족 알림 수량 이하</small>
        </div>
        {shortOn && (
          <div className={`amount-card ${shortCount ? 'due' : 'done'}`}>
            <span>계약 대비 부족</span>
            <b>{shortCount}개</b>
            <small>시공일 잡힌 계약 수량보다 재고가 적음</small>
          </div>
        )}
      </div>

      <div className="table-responsive">
        <table className="customer-table">
          <thead>
            <tr>
              <th>품목</th>
              <th>구분</th>
              <th>색상·규격</th>
              <th>현재고</th>
              <th>부족 알림</th>
              {shortOn && <th>계약 예정</th>}
              <th>최근 기록</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={shortOn ? 8 : 7} className="no-data">등록된 재고 품목이 없습니다. 위에서 품목을 등록해 주세요.</td>
              </tr>
            )}
            {shown.map((r) => {
              const last = withBalance(r.moves)[0];
              return (
                <tr key={r.id} className={`clickable-row ${pickedId === r.id ? 'selected-row' : ''}`} onClick={() => setPickedId(r.id)}>
                  <td className="bold-text text-left">
                    {r.name}
                    {r.active === false && <span className="sub-text"> (사용 안 함)</span>}
                  </td>
                  <td className="nowrap">{r.category}</td>
                  <td>{r.spec || '-'}</td>
                  <td className={`text-right nowrap bold-text ${low(r) ? 'text-red' : ''}`}>
                    {num(r.qty)} {r.unit}
                    {low(r) && ' · 부족'}
                    {orderOn && r.ordered && (
                      <button type="button" className="stock-ordered" title={`${r.ordered.by} · ${r.ordered.at.slice(0, 10)} — 누르면 표시를 지웁니다`} onClick={(e) => { e.stopPropagation(); clearOrdered(r); }}>
                        주문 중 {num(r.ordered.qty)}
                      </button>
                    )}
                  </td>
                  <td className="text-right nowrap">{r.minQty ? `${num(r.minQty)} ${r.unit}` : '-'}</td>
                  {shortOn && (
                    <td className="text-right nowrap" title={(shortage[r.id]?.contracts || []).map((x) => `${x.date} ${x.customerName} ${num(x.qty)}${r.unit}`).join('\n')}>
                      {!shortage[r.id] ? (
                        <span className="sub-text">상품 연결 안 함</span>
                      ) : (
                        <>
                          {num(shortage[r.id].need)} {r.unit}
                          {shortage[r.id].short > 0 && <b className="text-red"> · {num(shortage[r.id].short)} 부족</b>}
                        </>
                      )}
                    </td>
                  )}
                  <td className="nowrap sub-text">{last ? `${last.date} ${last.type} ${num(last.qty)}` : '-'}</td>
                  <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                    {r.active !== false && (
                      <>
                        <button type="button" className="btn-dark-sm" onClick={() => startMove(r, '사용')}>
                          사용
                        </button>{' '}
                        <button type="button" className="btn-link" onClick={() => startMove(r, '입고')}>
                          입고
                        </button>{' '}
                        <button type="button" className="btn-link" onClick={() => startMove(r, '실사')}>
                          실사
                        </button>{' '}
                      </>
                    )}
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => {
                        setItem({ ...r, minQty: String(r.minQty || ''), productIds: r.productIds || [] });
                        setMode('item');
                        topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                    >
                      수정
                    </button>{' '}
                    <button type="button" className="btn-text-danger" onClick={() => removeItem(r)}>
                      삭제
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {vendorOpen && (
        <StockVendorsModal
          vendors={vendors}
          onError={handleError}
          onClose={() => setVendorOpen(false)}
          onSaved={(list) => {
            setVendors(list);
            setVendorOpen(false);
            load();
          }}
        />
      )}

      {orderOpen && (
        <StockOrderModal
          rows={rows}
          shortage={shortage}
          company={company}
          vendors={vendorOn ? vendors : null}
          onMarked={load}
          canExcel={can('excel.export')}
          onError={handleError}
          onClose={() => setOrderOpen(false)}
          onDone={() => {
            setOrderOpen(false);
            load();
          }}
        />
      )}

      {picked && (
        <div className="stock-panel">
          <h3>
            {picked.name}
            {picked.spec ? ` (${picked.spec})` : ''} — 현재고{' '}
            <span className={low(picked) ? 'text-red' : ''}>
              {num(picked.qty)} {picked.unit}
            </span>
            {picked.active !== false && (
              <button type="button" className="btn-dark-sm" style={{ marginLeft: 12 }} onClick={() => startMove(picked, '사용')}>
                사용 기록하기
              </button>
            )}
            <button type="button" className="btn-link" style={{ marginLeft: 8 }} onClick={() => setPickedId(null)}>
              닫기
            </button>
          </h3>
          {shortOn && shortage[picked.id]?.contracts.length > 0 && (
            <div className="stock-need">
              <b>시공일 잡힌 계약 {shortage[picked.id].contracts.length}건 · 필요 {num(shortage[picked.id].need)} {picked.unit}</b>
              {shortage[picked.id].short > 0 && <b className="text-red"> · {num(shortage[picked.id].short)} {picked.unit} 부족</b>}
              <ul>
                {shortage[picked.id].contracts.map((x) => (
                  <li key={x.id}>
                    {x.date} {x.customerName} — {num(x.qty)} {picked.unit}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="table-responsive">
            <table className="customer-table">
              <thead>
                <tr>
                  <th>날짜</th>
                  <th>종류</th>
                  <th>수량</th>
                  <th>기록 후 재고</th>
                  <th>메모</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {!picked.moves?.length && (
                  <tr>
                    <td colSpan={6} className="no-data">아직 기록이 없습니다.</td>
                  </tr>
                )}
                {withBalance(picked.moves).map((m) => (
                  <tr key={m.id}>
                    <td className="nowrap">{m.date}</td>
                    <td className={`nowrap ${m.type === '입고' ? 'text-done' : m.type === '사용' ? 'text-red' : ''}`}>{m.type}</td>
                    <td className="text-right nowrap">
                      {m.type === '입고' ? '+' : m.type === '사용' ? '−' : '='}
                      {num(m.qty)}
                    </td>
                    <td className="text-right nowrap">{num(m.after)} {picked.unit}</td>
                    <td className="text-left">{m.memo}</td>
                    <td className="nowrap">
                      {m.purchaseId ? (
                        <span className="sub-text">매입 연결</span>
                      ) : (
                        <button type="button" className="btn-text-danger" onClick={() => removeMove(m)}>
                          삭제
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
