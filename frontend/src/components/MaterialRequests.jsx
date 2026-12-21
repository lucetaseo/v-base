import React, { useState } from 'react';
import { materials as materialsApi } from '../api/index.js';
import { CARRIERS, currentHasFeature } from '../constants.js';
import HelpButton from './HelpButton.jsx';

// 자재 요청 (기능 materialRequest) 공용 화면 조각 — 사무실 [자재요청] · 계약 상세 · 기사모바일
export const MATERIAL_STATUS = ['요청', '준비 중', '발송 완료', '불가'];
const STATUS_CLASS = { 요청: 'req', '준비 중': 'prep', '발송 완료': 'done', 불가: 'no' };
const when = (iso) => (iso ? new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const md = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '');

export function MaterialStatus({ status }) {
  return <span className={`mat-status ${STATUS_CLASS[status] || ''}`}>{status}</span>;
}

// 새 요청: 필요한 자재 · 필요한 날 · 회차 · 메모
//   fromDrawing: 있으면 [📐 도면 수량으로 채우기] — 도면 아이콘 수를 품목별로 센 글을 요청 칸에 넣음 (기능 drawingMaterial)
export function MaterialForm({ schedules = [], onSubmit, onCancel, fromDrawing }) {
  const dated = schedules.map((s, i) => ({ s, i })).filter(({ s }) => s.date);
  const [items, setItems] = useState('');
  const [stepIndex, setStepIndex] = useState(dated[0]?.i ?? 0);
  const [needDate, setNeedDate] = useState(dated[0]?.s.date || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fill = async () => {
    setError('');
    try {
      const r = await fromDrawing();
      if (!r?.count) return setError('도면에 아이콘이 없습니다. 시공 도면에 조명을 먼저 놓아 주세요.');
      if (items.trim() && !window.confirm('적어 둔 자재 내용을 도면 수량으로 바꿀까요?')) return;
      setItems(r.text);
    } catch (err) {
      setError(err.message);
    }
  };
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSubmit({ items, stepIndex, needDate, note });
      setItems('');
      setNote('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="mat-form" onSubmit={submit}>
      {fromDrawing && (
        <button type="button" className="btn-sm mat-fill" onClick={fill} disabled={busy}>
          📐 도면 수량으로 채우기
        </button>
      )}
      <textarea className="input-text" rows={3} value={items} onChange={(e) => setItems(e.target.value)} placeholder={'필요한 자재 (예: 실링팬 코타 화이트 1개, 식탁등 2개)'} required maxLength={1000} />
      <div className="mat-form-row">
        {dated.length > 1 && (
          <select
            className="input-text"
            value={stepIndex}
            onChange={(e) => {
              const i = Number(e.target.value);
              setStepIndex(i);
              setNeedDate(schedules[i]?.date || needDate);
            }}
          >
            {dated.map(({ s, i }) => (
              <option key={i} value={i}>
                {i + 1}차 {s.date}
              </option>
            ))}
          </select>
        )}
        <label className="mat-need">
          필요한 날 <input type="date" className="input-text" value={needDate} onChange={(e) => setNeedDate(e.target.value)} />
        </label>
      </div>
      <input className="input-text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="남길 말 (선택)" maxLength={500} />
      {error && <p className="login-error">{error}</p>}
      <div className="mat-form-btns">
        {onCancel && (
          <button type="button" className="btn-cancel" onClick={onCancel} disabled={busy}>
            취소
          </button>
        )}
        <button type="submit" className="btn-confirm" disabled={busy}>
          {busy ? '보내는 중...' : '자재 요청 보내기'}
        </button>
      </div>
    </form>
  );
}

// 요청 한 건: 내용 + 주고받은 답글 + 답글/상태 바꾸기
//   side: 'office' | 'engineer' — 내 쪽 답글은 오른쪽, 상대 답글은 왼쪽 / canStatus: 상태 버튼 (자재 처리 권한)
export function MaterialCard({ r, side, canStatus, showSite = true, onUpdate, onOpenContract }) {
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const unread = side === 'engineer' ? r.engNew : r.officeNew;
  const [ship, setShip] = useState(null); // 발송 완료 때 재고 빼기 고르기 (기능 materialStock): { items, picks }
  const stockOn = side === 'office' && canStatus && currentHasFeature('stocks') && currentHasFeature('materialStock');
  // 배송 상태 (기능 materialShipping): 발송 완료 때 택배사·송장번호·도착 예정일, 기사는 [📦 도착 확인]
  const shipOn = currentHasFeature('materialShipping');
  const shipInfoOn = shipOn && side === 'office' && canStatus;
  const shipped = r.status === '발송 완료';
  const arrived = shipped && !!r.ship?.arrivedAt;
  // [→ 발송 완료] 누름: 재고 고르기·배송 정보 칸 펼치기 (edit: 이미 발송 완료 → 배송 정보만 고치기)
  const openShip = async (edit = false) => {
    try {
      const items = !edit && stockOn ? await materialsApi.stockItems() : [];
      if (!items.length && !shipInfoOn) return send('발송 완료');
      const info = { carrier: r.ship?.carrier || '', trackingNo: r.ship?.trackingNo || '', eta: r.ship?.eta || '' };
      setShip({ items, picks: items.length ? [{ stockId: '', qty: 1 }] : [], info, edit });
    } catch (err) {
      setError(err.message);
    }
  };
  const send = async (status, stock, extra = {}) => {
    setBusy(true);
    setError('');
    try {
      const info = shipInfoOn && ship?.info && (ship.info.carrier || ship.info.trackingNo || ship.info.eta || ship.edit) ? { ship: ship.info } : {};
      await onUpdate({ reply, status, ...(stock?.length ? { stock } : {}), ...(status === '발송 완료' || ship?.edit ? info : {}), ...extra });
      setShip(null);
      setReply('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`mat-card ${unread ? 'unread' : ''}`}>
      <div className="mat-card-top">
        <MaterialStatus status={r.status} />
        {unread && <span className="mat-new">{r.replies.some((x) => !x.system) || side === 'engineer' ? '새 답글' : '새 요청'}</span>}
        {showSite && (
          <button type="button" className="btn-link mat-site" onClick={onOpenContract} disabled={!onOpenContract}>
            {r.customerName} · {r.address}
          </button>
        )}
        <span className="sub-text mat-when">
          {r.needDate ? `필요 ${md(r.needDate)}` : r.workDate ? `시공 ${md(r.workDate)}` : ''} · {r.byKind === 'engineer' ? '기사' : '사무실'} {r.byName} {when(r.at)}
        </span>
      </div>
      <div className="mat-items pre-wrap">{r.items}</div>
      {r.note && <div className="sub-text">💬 {r.note}</div>}
      {r.replies.length > 0 && (
        <div className="mat-thread">
          {r.replies.map((x, i) =>
            x.system ? (
              <div key={i} className="mat-sys">
                {x.byName} · {x.text} · {when(x.at)}
              </div>
            ) : (
              <div key={i} className={`mat-bubble ${(x.byKind === 'engineer') === (side === 'engineer') ? 'me' : ''}`}>
                <div>{x.text}</div>
                <div className="sub-text">
                  {x.byName} · {when(x.at)}
                </div>
              </div>
            ),
          )}
        </div>
      )}
      <div className="mat-reply">
        <input className="input-text" value={reply} onChange={(e) => setReply(e.target.value)} placeholder="답글 (예: 내일 오전 발송합니다)" maxLength={500} />
        <button type="button" className="btn-dark-sm" disabled={busy || !reply.trim()} onClick={() => send()}>
          보내기
        </button>
        {side === 'engineer' && unread && (
          <button type="button" className="btn-link" disabled={busy} onClick={() => send()}>
            확인
          </button>
        )}
      </div>
      {canStatus && (
        <div className="mat-status-btns">
          {MATERIAL_STATUS.filter((s) => s !== r.status).map((s) => (
            <button key={s} type="button" className={`mat-st-btn ${STATUS_CLASS[s]}`} disabled={busy} onClick={() => (s === '발송 완료' && (stockOn || shipInfoOn) ? openShip() : r.stockUsed?.length && !window.confirm(`상태를 '${s}'(으)로 바꾸면 재고에서 뺀 ${r.stockUsed.map((u) => `${u.name} ${u.qty}${u.unit}`).join(', ')}이(가) 재고로 다시 돌아갑니다. 바꿀까요?`) ? null : send(s))}>
              → {s}
            </button>
          ))}
        </div>
      )}
      {ship && (
        <div className="mat-ship">
          {shipInfoOn && (
            <div className="mat-ship-info">
              <b>🚚 배송 정보</b> <span className="sub-text">— 기사님 화면에 보입니다 (모르면 비워 둬도 됨)</span>
              <div className="mat-ship-row">
                <select className="input-text" value={ship.info.carrier} onChange={(e) => setShip({ ...ship, info: { ...ship.info, carrier: e.target.value } })}>
                  <option value="">택배사·방법</option>
                  {CARRIERS.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
                <input className="input-text" placeholder="송장번호" value={ship.info.trackingNo} maxLength={40} onChange={(e) => setShip({ ...ship, info: { ...ship.info, trackingNo: e.target.value } })} />
                <label className="sub-text mat-eta">
                  도착 예정 <input type="date" className="input-text" value={ship.info.eta} onChange={(e) => setShip({ ...ship, info: { ...ship.info, eta: e.target.value } })} />
                </label>
              </div>
            </div>
          )}
          {ship.items.length > 0 && <><b>재고에서 뺄 품목</b> <span className="sub-text">— 재고체크에 '사용'으로 기록됩니다</span></>}
          {ship.picks.map((p, i) => {
            const it = ship.items.find((x) => x.id === Number(p.stockId));
            const set = (patch) => setShip({ ...ship, picks: ship.picks.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
            return (
              <div key={i} className="mat-ship-row">
                <select className="input-text" value={p.stockId} onChange={(e) => set({ stockId: e.target.value })}>
                  <option value="">품목 고르기</option>
                  {ship.items.map((x) => (
                    <option key={x.id} value={x.id}>
                      {[x.name, x.spec].filter(Boolean).join(' ')} (지금 {x.qty}{x.unit})
                    </option>
                  ))}
                </select>
                <input type="number" className="input-text" min="0" step="any" value={p.qty} onChange={(e) => set({ qty: e.target.value })} />
                <span className="sub-text">{it?.unit || '개'}</span>
                <button type="button" className="btn-link" onClick={() => setShip({ ...ship, picks: ship.picks.filter((_, j) => j !== i) })}>
                  ✕
                </button>
              </div>
            );
          })}
          {!ship.items.length ? (
            <div className="mat-form-btns">
              <button type="button" className="btn-cancel" disabled={busy} onClick={() => setShip(null)}>
                취소
              </button>
              <button type="button" className="btn-confirm" disabled={busy} onClick={() => (ship.edit ? send() : send('발송 완료'))}>
                {ship.edit ? '배송 정보 저장' : '발송 완료'}
              </button>
            </div>
          ) : (
          <div className="mat-form-btns">
            <button type="button" className="btn-link" onClick={() => setShip({ ...ship, picks: [...ship.picks, { stockId: '', qty: 1 }] })}>
              + 품목 더
            </button>
            <button type="button" className="btn-cancel" disabled={busy} onClick={() => setShip(null)}>
              취소
            </button>
            <button type="button" className="btn-cancel" disabled={busy} onClick={() => send('발송 완료')}>
              재고 안 빼고 발송 완료
            </button>
            <button
              type="button"
              className="btn-confirm"
              disabled={busy || !ship.picks.some((p) => p.stockId && Number(p.qty) > 0)}
              onClick={() => send('발송 완료', ship.picks.filter((p) => p.stockId && Number(p.qty) > 0).map((p) => ({ stockId: Number(p.stockId), qty: Number(p.qty) })))}
            >
              재고에서 빼고 발송 완료
            </button>
          </div>
          )}
        </div>
      )}
      {/* 배송 상태 (기능 materialShipping) */}
      {shipOn && shipped && (
        <div className={`mat-shipping ${arrived ? 'arrived' : ''}`}>
          <b>{arrived ? '✅ 도착' : '🚚 배송 중'}</b>
          {r.ship?.carrier && <span>{r.ship.carrier}</span>}
          {r.ship?.trackingNo && <span>송장 {r.ship.trackingNo}</span>}
          {!arrived && r.ship?.eta && <span>도착 예정 {md(r.ship.eta)}</span>}
          {arrived && <span className="sub-text">{when(r.ship.arrivedAt)} {r.ship.arrivedBy}</span>}
          {!arrived && (side === 'engineer' || canStatus) && (
            <button type="button" className="btn-dark-sm" disabled={busy} onClick={() => send(undefined, undefined, { arrived: true })}>
              📦 도착 확인
            </button>
          )}
          {arrived && (side === 'engineer' || canStatus) && (
            <button type="button" className="btn-link" disabled={busy} onClick={() => window.confirm('도착 확인을 취소할까요?') && send(undefined, undefined, { arrived: false })}>
              취소
            </button>
          )}
          {shipInfoOn && !ship && (
            <button type="button" className="btn-link" disabled={busy} onClick={() => openShip(true)}>
              배송 정보 {r.ship?.carrier || r.ship?.trackingNo || r.ship?.eta ? '고치기' : '넣기'}
            </button>
          )}
        </div>
      )}
      {r.stockUsed?.length > 0 && <div className="sub-text">📦 재고에서 뺌: {r.stockUsed.map((u) => `${u.name} ${u.qty}${u.unit}`).join(', ')}</div>}
      {error && <p className="login-error">{error}</p>}
    </div>
  );
}

// 한 계약의 자재 요청 (계약 상세 › 시공관리 / 기사모바일 계약 화면): 목록 + [+ 자재 요청]
//   api: { list(), create(input), update(r, { reply, status }), drawingItems?() } — drawingItems 가 있으면 [📐 도면 수량으로 채우기]
export function ContractMaterials({ api, schedules, side, canStatus, onError }) {
  const [rows, setRows] = useState(null);
  const [adding, setAdding] = useState(false);
  // api 는 화면이 그릴 때마다 새로 만들어 넘기므로 최신 것만 기억 (다시 불러오기가 끝없이 돌지 않게 — 계약이 바뀌면 key 로 새로 그림)
  const apiRef = React.useRef(api);
  apiRef.current = api;
  const load = React.useCallback(() => {
    apiRef.current
      .list()
      .then(setRows)
      .catch((e) => {
        onError?.(e);
        setRows([]);
      });
  }, [onError]);
  React.useEffect(() => {
    load();
  }, [load]);
  return (
    <div className="mat-contract">
      <h3 className="form-section-title">
        &gt; 자재 요청 {rows?.length ? `(${rows.length})` : ''}
        <HelpButton topic={side === 'engineer' ? 'materialEngineer' : 'material'} />
        {!adding && (
          <button type="button" className="btn-dark-sm mat-add" onClick={() => setAdding(true)}>
            + 자재 요청
          </button>
        )}
      </h3>
      {adding && (
        <MaterialForm
          schedules={schedules}
          fromDrawing={api.drawingItems}
          onCancel={() => setAdding(false)}
          onSubmit={async (input) => {
            await api.create(input);
            setAdding(false);
            load();
          }}
        />
      )}
      {rows && !rows.length && !adding && <p className="sub-text">특이한 자재가 필요하면 [+ 자재 요청]으로 남겨 주세요. 처리 상황이 여기 보입니다.</p>}
      {(rows || []).map((r) => (
        <MaterialCard
          key={r.id}
          r={r}
          side={side}
          canStatus={canStatus}
          showSite={false}
          onUpdate={async (patch) => {
            await api.update(r, patch);
            load();
          }}
        />
      ))}
    </div>
  );
}
