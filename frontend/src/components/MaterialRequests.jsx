import React, { useState } from 'react';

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
  const send = async (status) => {
    setBusy(true);
    setError('');
    try {
      await onUpdate({ reply, status });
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
            <button key={s} type="button" className={`mat-st-btn ${STATUS_CLASS[s]}`} disabled={busy} onClick={() => send(s)}>
              → {s}
            </button>
          ))}
        </div>
      )}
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
