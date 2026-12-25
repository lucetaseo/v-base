// 기사모바일의 기사 정산 화면 조각 — 품목별 완료 사진(LineWork) · 내 정산(MySettle)
import React, { useCallback, useEffect, useState } from 'react';
import { engineerApp } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { navigateForward } from '../router.js';
import { compressImage, sitePhotoOptions, thumbOf } from '../utils/image.js';
import { won } from '../utils/format.js';
import { useRefreshOnReturn } from '../utils/useRefreshOnReturn.js';
import { halfOf, lineText, shiftHalf } from '../utils/settle.js';
import PhotoPickButton from './CameraButton.jsx';
import PhotoViewer from './PhotoViewer.jsx';
import { currentHasFeature } from '../constants.js';
import HelpButton from './HelpButton.jsx';

// 사진을 몇 장씩 나눠 보낼지
const PER_SEND = 5; // 서버가 한 번에 받는 장수 (stepPhotos.js STEP_PHOTOS_PER_SEND)

// 기사모바일 › 계약: 품목 줄마다 [📷 완료 사진] (기능 engineerSettle)
//   모든 품목에 사진이 생기면 정산 대기 — 내 품목은 도급가도 보임
export function LineWork({ contractId }) {
  const { user, handleError } = useAuth();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const [view, setView] = useState(null);
  const load = useCallback(() => {
    engineerApp
      .lineWork(contractId)
      .then(setData)
      .catch((e) => {
        handleError(e);
        setData({ lines: [], settled: false });
      });
  }, [contractId, handleError]);
  // 처음 열 때 품목·사진 현황 불러오기
  useEffect(() => {
    load();
  }, [load]);

  // 품목 l 의 완료 사진 올리기: 줄여서 몇 장씩 나눠 보냄
  const upload = async (l, e) => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    if (!files.length) return;
    try {
      const { opts, perSend } = sitePhotoOptions(currentHasFeature('photoHigh'), PER_SEND); // 고화질이면 크게·3장씩
      const images = [];
      for (let i = 0; i < files.length; i++) {
        setBusy(`${l.key}|사진 줄이는 중 ${i + 1}/${files.length}`);
        const image = await compressImage(files[i], opts);
        const thumb = currentHasFeature('photoThumb') ? await thumbOf(image) : ''; // 작은 미리보기도 함께
        images.push({ image, takenAt: files[i].lastModified ? new Date(files[i].lastModified).toISOString() : undefined, ...(thumb ? { thumb } : {}) });
      }
      for (let i = 0; i < images.length; i += perSend) {
        setBusy(`${l.key}|올리는 중 ${Math.min(i + perSend, images.length)}/${images.length}`);
        setData(await engineerApp.addLinePhotos(contractId, l.key, images.slice(i, i + perSend)));
      }
    } catch (err) {
      handleError(err);
      load();
    } finally {
      setBusy('');
    }
  };
  // 품목 l 의 사진 크게 보기
  const open = async (l) => {
    try {
      const list = await engineerApp.linePhotos(contractId, l.key);
      setView({ line: l, list });
    } catch (e) {
      handleError(e);
    }
  };

  if (!data) return null;
  if (!data.lines.length) return null;
  const doneN = data.lines.filter((l) => l.done).length;
  const mine = data.lines.filter((l) => l.mine);
  // 화면 보기 편하게(uiTidy): 도급가 0원 품목은 '도급가 없음' 대신 아래에 한 번만 안내
  const tidy = currentHasFeature('uiTidy');
  const noPrice = mine.filter((l) => l.price != null && !l.price).length;
  const all = doneN === data.lines.length;
  return (
    <div className="line-work">
      <h3 className="form-section-title">
        &gt; 품목 완료 사진 <span className="sub-text">{doneN}/{data.lines.length}줄</span>
        <HelpButton topic="lineWork" />
      </h3>
      <p className="sub-text">
        시공을 끝낸 품목마다 사진을 올려 주세요{currentHasFeature('installSettle') && currentHasFeature('drawingField') ? ' (도면에서 그 품목 아이콘을 모두 설치 체크해도 완료)' : ''}. 모든 품목이 완료되면 <b>정산 대기</b>로 넘어갑니다.
        {data.settled && ' (이 계약은 정산 완료)'}
      </p>
      <ul className="line-work-list">
        {data.lines.map((l) => {
          const [bk, bt] = busy.split('|');
          return (
            <li key={l.key} className={l.done ? (l.mine ? 'mine' : 'other') : ''}>
              <div className="line-work-name">
                {l.done ? '✅' : '⬜'} {lineText(l)}
                {l.mine && l.price != null && (l.price || !tidy) && <span className="sub-text"> · {l.price ? `${won(l.amount)}원` : '도급가 없음'}</span>}
                {l.done && !l.mine && <span className="sub-text"> · {l.by} 기사</span>}
                {l.install && <span className="sub-text"> · 🔧 설치 체크로 완료</span>}
                {l.manual && !l.count && !l.install && <span className="sub-text"> · ✍ 사무실에서 완료 처리</span>}
              </div>
              <div className="line-work-btns">
                {l.count > 0 && (
                  <button type="button" className="btn-sm" onClick={() => open(l)}>
                    사진 {l.count}
                  </button>
                )}
                {(!l.done || l.mine) && !data.settled && (
                  <PhotoPickButton className="btn-sm btn-line-photo" onChange={(e) => upload(l, e)} disabled={!!busy}>
                    {bk === l.key ? bt : l.done ? '+ 사진' : '📷 완료 사진'}
                  </PhotoPickButton>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {mine.length > 0 && (
        <div className="line-work-sum">
          내 품목 {mine.length}줄 · 도급가 합계 <b>{won(mine.reduce((s, l) => s + (l.amount || 0), 0))}원</b>
          {' '}
          <span className="sub-text">{data.settled ? '정산 완료' : all ? '정산 대기' : `사진 없는 품목 ${data.lines.length - doneN}줄 남음`}</span>
          {tidy && noPrice > 0 && <div className="sub-text">도급가가 아직 안 정해진 품목 {noPrice}줄 — 금액은 사무실에 확인해 주세요.</div>}
        </div>
      )}
      {view && (
        <LinePhotoModal
          view={view}
          canDelete={(p) => view.line.mine && !data.settled && p.byEngineerId === user.engineerId}
          onRemove={async (p) => {
            if (!window.confirm('이 사진을 지울까요?')) return;
            try {
              setData(await engineerApp.removeLinePhoto(contractId, p.id));
              const list = await engineerApp.linePhotos(contractId, view.line.key);
              if (list.length) setView({ ...view, list });
              else setView(null);
            } catch (e) {
              handleError(e);
            }
          }}
          onClose={() => setView(null)}
        />
      )}
    </div>
  );
}

// 품목 사진 보기 창 (자기 사진은 지울 수 있음)
function LinePhotoModal({ view, canDelete, onRemove, onClose }) {
  const [big, setBig] = useState(null);
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="line-photo-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-top-bar">
          <h3>{lineText(view.line)} 완료 사진</h3>
          <button type="button" className="modal-close-x" onClick={onClose}>
            &times;
          </button>
        </div>
        <div className="line-photo-grid">
          {view.list.map((p, i) => (
            <div key={p.id} className="line-photo-cell">
              <img src={p.thumb || p.image} alt="" loading="lazy" onClick={() => setBig(i)} />
              <div className="sub-text">{(p.takenAt || p.createdAt || '').slice(5, 16).replace('T', ' ')}</div>
              {canDelete(p) && (
                <button type="button" className="btn-sm" onClick={() => onRemove(p)}>
                  지우기
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
      {big !== null && <PhotoViewer images={view.list.map((p) => p.image)} start={big} title={lineText(view.line)} onClose={() => setBig(null)} />}
    </div>
  );
}

// 기사모바일 [정산] 탭: 보름마다 진행 중 / 정산 대기 / 지급(정산) 완료
export function MySettle() {
  const { handleError } = useAuth();
  const [period, setPeriod] = useState(() => halfOf());
  const [rows, setRows] = useState(null);
  const load = useCallback(() => {
    engineerApp
      .mySettlements({ from: period.from, to: period.to })
      .then(setRows)
      .catch((e) => {
        handleError(e);
        setRows([]);
      });
  }, [period, handleError]);
  // 기간이 바뀌면 내 정산 다시 읽기 (화면으로 돌아와도)
  useEffect(() => {
    load();
  }, [load]);
  useRefreshOnReturn(load);

  // 상태 s 인 정산 금액 합계
  const sum = (s) => (rows || []).filter((r) => r.state === s).reduce((t, r) => t + r.amount, 0);
  // 상태 s 인 정산 건수
  const n = (s) => (rows || []).filter((r) => r.state === s).length;
  // 세금계산서 발행 알림 (기능 settleInvoice): 정산 완료 건 중 아직 안 알린 것 / 알렸지만 사무실이 아직 확인 안 한 것
  const invoiceOn = currentHasFeature('settleInvoice');
  const doneRows = (rows || []).filter((r) => r.state === '정산 완료');
  const notSent = doneRows.filter((r) => !r.invoiceAt);
  const waiting = doneRows.filter((r) => r.invoiceAt && !r.invoiceCheckedAt);
  const [memo, setMemo] = useState('');
  const [sending, setSending] = useState(false);
  // [🧾 계산서 발행했어요] / [알림 취소]
  const sendInvoice = async (send) => {
    if (!send && !window.confirm('세금계산서 발행 알림을 취소할까요? (사무실이 아직 확인하지 않은 것만 취소됩니다)')) return;
    setSending(true);
    try {
      const r = await engineerApp.invoiceIssued({ from: period.from, to: period.to, memo, send });
      if (send) window.alert(`${r.count}건 ${won(r.amount)}원 — 사무실에 세금계산서 발행을 알렸습니다.`);
      setMemo('');
      load();
    } catch (e) {
      handleError(e);
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="engineer-body">
      <div className="settle-period">
        <button type="button" className="btn-preset" onClick={() => setPeriod((p) => shiftHalf(p, -1))}>
          ‹
        </button>
        <strong>{period.label}</strong>
        <button type="button" className="btn-preset" onClick={() => setPeriod((p) => shiftHalf(p, 1))}>
          ›
        </button>
      </div>
      <div className="my-settle-cards">
        <div className="my-settle-card ing">
          <span>진행 중</span>
          <b>{n('진행 중')}건</b>
          <small>{won(sum('진행 중'))}원 예정</small>
        </div>
        <div className="my-settle-card wait">
          <span>정산 대기</span>
          <b>{won(sum('정산 대기'))}원</b>
          <small>{n('정산 대기')}건</small>
        </div>
        <div className="my-settle-card done">
          <span>정산 완료</span>
          <b>{won(sum('정산 완료'))}원</b>
          <small>{n('정산 완료')}건</small>
        </div>
      </div>
      {invoiceOn && doneRows.length > 0 && (
        <div className="my-invoice-box">
          {notSent.length > 0 ? (
            <>
              <b>
                🧾 정산 완료 {notSent.length}건 {won(notSent.reduce((t, r) => t + r.amount, 0))}원
              </b>
              <span className="sub-text">세금계산서를 발행하셨으면 눌러 주세요. 사무실 기사정산 화면에 바로 표시됩니다.</span>
              <input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="남길 말 (예: 승인번호, 발행일)" maxLength={200} />
              <button type="button" className="btn-dark-lg" disabled={sending} onClick={() => sendInvoice(true)}>
                🧾 계산서 발행했어요
              </button>
            </>
          ) : (
            <span>🧾 이 기간 계산서 발행 알림 보냄 · 사무실 확인 {doneRows.length - waiting.length}/{doneRows.length}건</span>
          )}
          {waiting.length > 0 && (
            <button type="button" className="btn-link" disabled={sending} onClick={() => sendInvoice(false)}>
              알림 취소
            </button>
          )}
        </div>
      )}
      <p className="sub-text">계약 › [품목 완료 사진]을 모든 품목에 올리면 정산 대기로 넘어갑니다. 진행 중은 기간과 상관없이 모두 보입니다.</p>
      {!rows ? (
        <p className="page-loading">불러오는 중...</p>
      ) : !rows.length ? (
        <p className="no-data">이 기간에 정산할 건이 없습니다.</p>
      ) : (
        <div className="settle-list">
          {rows.map((r) => {
            const cls = r.state === '정산 완료' ? 'done' : r.state === '정산 대기' ? 'wait' : 'ing';
            return (
              <button key={r.contractId} type="button" className={`settle-row ${cls} as-button`} onClick={() => navigateForward(`/m/contract/${r.contractId}`)}>
                <div className="settle-row-head">
                  <span className={`settle-chip ${cls}`}>{r.state}</span>
                  <b>{r.customerName}</b>
                  <span className="settle-amt">{won(r.amount)}원</span>
                </div>
                <div className="sub-text">
                  {r.lines.map(lineText).join(', ')}
                  {r.adjust ? ` · 추가·차감 ${won(r.adjust)}${r.memo ? ` (${r.memo})` : ''}` : ''}
                </div>
                {r.missing > 0 && <div className="settle-warn">사진 없는 품목: {r.missingNames.join(', ')}</div>}
                {r.finishedDate && <div className="sub-text">시공 완료 {r.finishedDate}{r.doneDate ? ` · 정산 ${r.doneDate}` : ''}</div>}
                {invoiceOn && r.invoiceAt && <div className="sub-text">🧾 계산서 발행 알림 {r.invoiceAt.slice(0, 10)}{r.invoiceCheckedAt ? ' · 사무실 확인' : ' · 확인 기다림'}</div>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
