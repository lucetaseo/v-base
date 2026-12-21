// 계약 안에서 기사 정산 (기능 settleInContract) — 계약 상세 › 시공관리 [기사 정산] 칸
//   따로 기사정산 화면에 가지 않고 이 계약에서 바로:
//   1) 품목 줄마다 완료 기사 고르기 (사진이 없어도 사무실이 완료 처리) · 이 계약만 도급가 바꾸기
//   2) 기사마다 정산 금액 확인 → 추가·차감·메모 → [정산 완료] / [정산 취소]
//   정산 완료된 기사의 줄은 잠김 (먼저 [정산 취소])
import { useCallback, useEffect, useState } from 'react';
import { settlements } from '../api/index.js';
import { won } from '../utils/format.js';
import HelpButton from './HelpButton.jsx';

export default function ContractSettle({ contractId, onError, onChanged }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const [adj, setAdj] = useState({}); // { 기사번호: { adjust, memo } }

  const load = useCallback(() => {
    settlements.ofContract(contractId).then(setData).catch(onError);
  }, [contractId, onError]);
  useEffect(() => {
    // 계약이 바뀌면 다시 불러오기
    load();
  }, [load]);

  // 저장 후 화면 새로 (계약 변경이력도 바뀌므로 부모에게 알림)
  const run = async (key, fn) => {
    setBusy(key);
    try {
      const r = await fn();
      if (r?.engineers) setData(r); // editLine 은 칸 전체 모양을 돌려줌 (confirm·cancel 은 다시 불러옴)
      else load();
      onChanged?.();
    } catch (e) {
      onError(e);
      load();
    } finally {
      setBusy('');
    }
  };
  const setEngineer = (l, engineerId) => run(l.key, () => settlements.editLine(contractId, l.key, { engineerId: Number(engineerId) || 0 }));
  const setPrice = (l, text) => {
    const v = String(text).replace(/[^\d]/g, '');
    const price = v === '' ? null : Number(v);
    if ((price == null && !l.custom) || price === l.price) return;
    run(l.key, () => settlements.editLine(contractId, l.key, { price }));
  };
  const confirm = (r) => {
    const a = adj[r.engineerId] || {};
    const adjust = Number(String(a.adjust || '').replace(/[^\d-]/g, '')) || 0;
    if (!window.confirm(`${r.engineerName} 기사 ${won(r.base + adjust)}원으로 정산 완료할까요?`)) return;
    run(`s${r.engineerId}`, () => settlements.confirm(contractId, r.engineerId, { adjust, memo: a.memo || '' }));
  };
  const cancel = (r) => {
    if (!window.confirm(`${r.engineerName} 기사 정산 완료를 취소할까요? (품목을 다시 고칠 수 있게 됩니다)`)) return;
    run(`s${r.engineerId}`, () => settlements.cancel(contractId, r.engineerId));
  };

  if (!data) return null;
  if (!data.lines.length) return null;
  const doneN = data.lines.filter((l) => l.engineerId).length;
  return (
    <div className="contract-settle">
      <h3 className="form-section-title">
        &gt; 기사 정산 <span className="sub-text">완료 {doneN}/{data.lines.length}줄</span>
        <HelpButton topic="settleContract" />
      </h3>
      <div className="table-responsive">
        <table className="detail-table cs-table">
          <thead>
            <tr>
              <th>품목</th>
              <th>수량</th>
              <th>도급가</th>
              <th>금액</th>
              <th>완료 기사</th>
              <th>확인</th>
            </tr>
          </thead>
          <tbody>
            {data.lines.map((l) => (
              <tr key={l.key} className={l.settled ? 'cs-locked' : ''}>
                <td className="text-left">
                  {l.name}
                  {l.detail && <span className="sub-text"> {l.detail}</span>}
                </td>
                <td>{l.qty}</td>
                <td>
                  <input
                    key={`${l.key}-${l.price}`}
                    className="input-text cs-price"
                    inputMode="numeric"
                    defaultValue={l.price ? won(l.price) : ''}
                    placeholder="0"
                    disabled={l.settled || busy === l.key}
                    onBlur={(e) => setPrice(l, e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                    title={`상품관리 도급가 ${won(l.productPrice)}원 — 이 계약만 바꿀 수 있습니다 (지우면 상품관리 값)`}
                  />
                  {l.custom && <div className="sub-text">이 계약만 (상품 {won(l.productPrice)})</div>}
                </td>
                <td className="nowrap">{won(l.amount)}원</td>
                <td>
                  <select value={l.engineerId || ''} disabled={l.settled || busy === l.key} onChange={(e) => setEngineer(l, e.target.value)}>
                    <option value="">미완료</option>
                    {data.engineers.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                    {l.engineerId && !data.engineers.some((e) => e.id === l.engineerId) && <option value={l.engineerId}>{l.engineerName}</option>}
                  </select>
                </td>
                <td className="sub-text nowrap">
                  {l.settled ? '🔒 정산 완료' : l.count ? `📷 사진 ${l.count}장` : l.install ? '🔧 설치 체크' : l.manual ? '✍ 사무실 처리' : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.rows.length > 0 && (
        <div className="cs-rows">
          {data.rows.map((r) => {
            const a = adj[r.engineerId] || {};
            const adjust = Number(String(a.adjust || '').replace(/[^\d-]/g, '')) || 0;
            const done = r.state === '정산 완료';
            return (
              <div key={r.engineerId} className={`cs-row ${done ? 'done' : ''}`}>
                <b>{r.engineerName} 기사</b>
                <span className={`cs-state cs-${r.state === '정산 완료' ? 'done' : r.state === '정산 대기' ? 'wait' : 'ing'}`}>{r.state}</span>
                {done ? (
                  <>
                    <span>
                      <b>{won(r.amount)}원</b>
                      {r.adjust ? <span className="sub-text"> (기본 {won(r.base)} {r.adjust > 0 ? '+' : ''}{won(r.adjust)})</span> : null}
                      {r.memo && <span className="sub-text"> · {r.memo}</span>}
                      <span className="sub-text"> · {r.doneDate} {r.doneBy}</span>
                    </span>
                    <button type="button" className="btn-sm" disabled={busy === `s${r.engineerId}`} onClick={() => cancel(r)}>
                      정산 취소
                    </button>
                  </>
                ) : (
                  <>
                    <span>
                      {won(r.base)}원
                      {r.noPrice > 0 && <span className="text-red sub-text"> · 도급가 0원 {r.noPrice}줄</span>}
                    </span>
                    <input
                      className="input-text cs-adj"
                      inputMode="numeric"
                      placeholder="추가·차감 (예: -10000)"
                      value={a.adjust || ''}
                      onChange={(e) => setAdj({ ...adj, [r.engineerId]: { ...a, adjust: e.target.value } })}
                    />
                    <input className="input-text cs-memo" placeholder="메모" value={a.memo || ''} onChange={(e) => setAdj({ ...adj, [r.engineerId]: { ...a, memo: e.target.value } })} />
                    {r.state === '정산 대기' ? (
                      <button type="button" className="btn-dark-sm" disabled={busy === `s${r.engineerId}`} onClick={() => confirm(r)}>
                        {won(r.base + adjust)}원 정산 완료
                      </button>
                    ) : (
                      <span className="sub-text">미완료 품목: {r.missingNames.join(', ')} — 위에서 완료 기사를 고르면 정산할 수 있습니다</span>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
