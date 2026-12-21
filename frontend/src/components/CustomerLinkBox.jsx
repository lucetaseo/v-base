// 계약 상세의 고객 링크 칸 + 고객 요청(현금영수증·세금계산서) 칸
import React, { useState } from 'react';
import { contracts as contractApi } from '../api/index.js';
import PhotoViewer from './PhotoViewer.jsx';
import { TaxDoneDialog, issueText } from './TaxRequestModal.jsx';
import { currentHasFeature } from '../constants.js';

// 사업자번호(10자리)·전화번호를 읽기 쉽게 하이픈(-) 넣기
const numText = (n) => (String(n).length === 10 ? `${n.slice(0, 3)}-${n.slice(3, 5)}-${n.slice(5)}` : String(n).replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3'));
// 날짜만 (예: 2026. 12. 13.)
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('ko-KR') : '');

// 글자를 클립보드에 복사 (안 되는 브라우저는 복사할 글자 창을 띄움)
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    window.prompt('아래 주소를 복사해 주세요.', text);
    return false;
  }
}

// 계약 상세 › 고객 링크: 계약마다 다른 난수 링크 — [링크 복사] (문자·카톡으로 직접 보낼 때) · [새 링크 만들기]
//   기능 customerLinkExpiry 가 켜져 있으면 30일 지나면 열리지 않음 → [링크 복사]를 누르면 새 링크로 바뀜
//   visits: 고객이 연 기록 [{ at, via }] (기능 customerAccessLog) — 마지막·횟수, 누르면 최근 기록
const VIA = { link: '링크', login: '이름·번호', open: '다시 열기' };
const when = (iso) => new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export function CustomerLinkBox({ contractId, canRenew, onError, visits }) {
  const [showVisits, setShowVisits] = useState(false);
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  // 고객 링크 받기 → 복사 (renew: 새 링크로 바꾸기 — 예전 링크는 막힘)
  const get = async (renew) => {
    if (renew && !window.confirm('새 링크를 만들면 지금까지 보낸 링크는 열리지 않습니다. 새로 만들까요?')) return;
    setBusy(true);
    try {
      const r = await contractApi.customerLink(contractId, renew ? { renew: true } : {});
      setLink(r);
      setCopied(await copyText(r.url));
      setTimeout(() => setCopied(false), 2500);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="cust-link-box">
      <button type="button" className="btn-dark-sm" onClick={() => get(false)} disabled={busy}>
        🔗 고객 링크 복사
      </button>
      {canRenew && link && (
        <button type="button" className="btn-link" onClick={() => get(true)} disabled={busy}>
          새 링크 만들기
        </button>
      )}
      {copied && <span className="text-done">복사했습니다</span>}
      {link ? (
        <>
          <span className="cust-link-url" title={link.url}>
            {link.url}
          </span>
          <span className="sub-text">{link.expiresAt ? `${day(link.expiresAt)}까지 열림 (${link.days}일)` : '기간 제한 없음'}</span>
        </>
      ) : (
        <span className="sub-text">고객이 이름·전화번호 입력 없이 바로 들어오는 이 계약 전용 링크 (문자·카톡에 붙여 넣기)</span>
      )}
      {currentHasFeature('customerAccessLog') && (
        <div className="cust-visits">
          {visits?.length ? (
            <>
              <button type="button" className="btn-link" onClick={() => setShowVisits((v) => !v)}>
                👀 고객이 열어 봄 {visits.length}번 · 마지막 {when(visits[visits.length - 1].at)} ({VIA[visits[visits.length - 1].via] || ''})
              </button>
              {showVisits && (
                <ul className="cust-visit-list">
                  {[...visits].reverse().map((v, i) => (
                    <li key={i}>
                      {when(v.at)} · {VIA[v.via] || v.via}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <span className="sub-text">👀 고객이 아직 고객 화면을 열지 않았습니다</span>
          )}
        </div>
      )}
    </div>
  );
}

// 계약 상세 › 고객 요청: 현금영수증 · 세금계산서 (기능 taxRequest)
export function TaxRequestLine({ contract, canEdit, onChanged, onError }) {
  const r = contract.taxRequest;
  const done = contract[r.kind === '세금계산서' ? 'taxInvoice' : 'cashReceipt'] === '발행완료';
  const [photo, setPhoto] = useState(null);
  const [asking, setAsking] = useState(false); // 승인번호 적는 창 (기능 taxIssueInfo)
  // 발급 완료 ↔ 다시 미발급 (고객 화면에도 반영) — info: 승인번호·금액·발급일
  const toggle = async (info = null) => {
    if (!done && !info && currentHasFeature('taxIssueInfo')) return setAsking(true);
    if (!done && !info && !window.confirm(`국세청에서 ${r.kind}를 발급하셨나요? [확인]을 누르면 '발급 완료'로 바뀌고 고객 화면에도 보입니다.`)) return;
    try {
      await contractApi.setTaxDone(contract.id, !done, info);
      setAsking(false);
      onChanged();
    } catch (e) {
      onError(e);
    }
  };
  // 고객이 올린 사업자등록증 사진을 그때 불러와 크게 보기
  const showPhoto = async () => {
    try {
      const list = await contractApi.taxPhoto(contract.id);
      if (!list.length) return alert('올린 사진이 없습니다.');
      setPhoto(list.map((x) => x.image));
    } catch (e) {
      onError(e);
    }
  };
  return (
    <div className="cust-link-box">
      <span className={`tax-chip ${done ? 'done' : ''}`}>{done ? `발급 완료 ${r.issueDate || day(r.doneAt)}` : '요청'}</span>
      {done && (r.issueNo || r.issueAmount != null) && <span className="sub-text">{issueText({ ...r, issueDate: '' })}</span>}
      <b>{r.kind}</b>
      <span>
        {numText(r.number)}
        {r.name && ` · ${r.name}`}
        {r.email && ` · ${r.email}`}
      </span>
      {r.memo && <span className="sub-text">💬 {r.memo}</span>}
      <span className="sub-text">요청 {day(r.requestedAt)}</span>
      {r.photoCount > 0 && (
        <button type="button" className="btn-link" onClick={showPhoto}>
          사업자등록증 보기
        </button>
      )}
      {canEdit && (
        <button type="button" className={done ? 'btn-link' : 'btn-dark-sm'} onClick={() => toggle()}>
          {done ? '완료 취소' : '발급 완료'}
        </button>
      )}
      {photo && <PhotoViewer images={photo} title={`${contract.customerName} — 사업자등록증`} onClose={() => setPhoto(null)} />}
      {asking && <TaxDoneDialog req={{ kind: r.kind, customerName: contract.customerName, amount: null }} onDone={(info) => toggle(info)} onClose={() => setAsking(false)} />}
    </div>
  );
}
