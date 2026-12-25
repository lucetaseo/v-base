// 시공 확인 서명 (기능 workConfirm)
//   WorkConfirm: 시공이 끝나면 고객이 서명하는 칸 — 기사모바일 계약 상세(side 'engineer')·고객 페이지(side 'customer')
//   WorkConfirmOffice: 사무실 계약 상세 > 시공관리 — 서명 보기·지우기
import React, { useRef, useState } from 'react';
import { contracts as contractApi } from '../api/index.js';
import SignPad from './SignPad.jsx';
import PhotoViewer from './PhotoViewer.jsx';

const when = (at) => new Date(at).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });

// confirm: { ready, at, name } / save({ name, signature, note }) → 저장하는 함수
export default function WorkConfirm({ confirm, customerName, side, save }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(customerName || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pad = useRef(null);
  if (!confirm || (!confirm.ready && !confirm.at)) return null;
  if (confirm.at)
    return (
      <div className="work-confirm done">
        ✅ <b>시공 확인 서명 완료</b>
        <span className="sub-text"> {confirm.name}님 · {when(confirm.at)}</span>
      </div>
    );
  const submit = async () => {
    const signature = pad.current?.image();
    if (!name.trim()) return setError('서명하시는 분의 성함을 적어 주세요.');
    if (!signature) return setError('서명 칸에 서명해 주세요.');
    setBusy(true);
    setError('');
    try {
      await save({ name, signature, note });
    } catch (e) {
      setError(e.message || '저장하지 못했습니다. 다시 눌러 주세요.');
      setBusy(false);
    }
  };
  return (
    <div className="work-confirm">
      {!open ? (
        <>
          <p>{side === 'engineer' ? '시공이 모두 끝났습니다. 고객님께 확인 서명을 받아 주세요.' : '시공이 모두 끝났습니다. 확인하셨으면 서명해 주세요.'}</p>
          <button type="button" className="btn-confirm big" onClick={() => setOpen(true)}>
            ✍ {side === 'engineer' ? '고객 확인 서명 받기' : '시공 확인 서명하기'}
          </button>
        </>
      ) : (
        <>
          <p>
            <b>시공이 완료된 것을 확인했습니다.</b>
          </p>
          <label>
            성함 <input className="input-text" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            남기실 말 (없으면 비워 두세요)
            <textarea className="input-text" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <SignPad ref={pad} />
          {error && <p className="login-error">{error}</p>}
          <div className="work-confirm-btns">
            <button type="button" className="btn-cancel" onClick={() => setOpen(false)} disabled={busy}>취소</button>
            <button type="button" className="btn-confirm" onClick={submit} disabled={busy}>{busy ? '저장 중...' : '서명 완료'}</button>
          </div>
        </>
      )}
    </div>
  );
}

// 사무실: 받은 서명 보기 · 잘못 받았으면 지우기
export function WorkConfirmOffice({ contract: c, canEdit, onChanged, onError }) {
  const [image, setImage] = useState('');
  const w = c.workConfirm;
  const show = () => contractApi.workConfirmSign(c.id).then((r) => setImage(r.image)).catch(onError);
  const clear = async () => {
    if (!window.confirm('이 서명을 지울까요? 지우면 고객님께 다시 받아야 합니다.')) return;
    try {
      await contractApi.clearWorkConfirm(c.id);
      onChanged();
    } catch (e) {
      onError(e);
    }
  };
  return (
    <>
      <h3 className="form-section-title">&gt; 시공 확인 서명 — {c.category}</h3>
      {w ? (
        <div className="work-confirm-office">
          <span>
            ✅ <b>{w.name}</b>님이 서명 · {when(w.at)} · {w.via === 'engineer' ? `${w.by} 기사 휴대폰` : '고객 페이지'}
          </span>
          <button type="button" className="btn-outline-action" onClick={show}>서명 보기</button>
          {canEdit && <button type="button" className="btn-text-danger" onClick={clear}>지우기</button>}
          {w.note && <p className="pre-wrap">남긴 말: {w.note}</p>}
        </div>
      ) : (
        <p className="sub-text">아직 받지 않았습니다. 시공이 모두 끝나면 기사님 휴대폰과 고객 페이지에 서명 단추가 나옵니다.</p>
      )}
      {image && <PhotoViewer images={[image]} title={`시공 확인 서명 — ${w?.name || ''}`} onClose={() => setImage('')} />}
    </>
  );
}
