// 통계정보 > 기사정산 화면 (사무실)
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { settlements } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { navigateForward } from '../router.js';
import { downloadExcel } from '../utils/excel.js';
import { currentHasFeature } from '../constants.js';
import { won } from '../utils/format.js';
import { useRefreshOnReturn } from '../utils/useRefreshOnReturn.js';
import { halfOf, lineText, shiftHalf } from '../utils/settle.js';
import PhotoViewer from '../components/PhotoViewer.jsx';
import HelpButton from '../components/HelpButton.jsx';

// 통계정보 > 기사정산 (기능 engineerSettle, 권한 settle.manage)
//   기사가 품목마다 완료 사진 → 모든 품목에 사진이 있으면 '정산 대기' → 여기서 [정산 완료]
//   보름 단위 (1~15일 / 16일~말일, 시공 완료일 기준) — 진행 중은 기간과 상관없이 모두
const TABS = [
  ['정산 대기', '정산 대기'],
  ['정산 완료', '정산 완료'],
  ['진행 중', '진행 중 (사진 없는 품목)'],
  ['', '전체'],
];

// 기사정산 화면: 보름 기간 · 상태 · 기사로 골라 보고 [정산 완료]
export default function SettlePage() {
  const { can, handleError } = useAuth();
  const [period, setPeriod] = useState(() => halfOf());
  const [state, setState] = useState('정산 대기');
  const [rows, setRows] = useState(null);
  const [who, setWho] = useState('');
  const [photos, setPhotos] = useState(null);

  const load = useCallback(async () => {
    try {
      setRows(await settlements.list({ from: period.from, to: period.to }));
    } catch (e) {
      handleError(e);
      setRows([]);
    }
  }, [period, handleError]);
  // 기간이 바뀌면 다시 읽기 (화면으로 돌아와도)
  useEffect(() => {
    load();
  }, [load]);
  useRefreshOnReturn(load);

  // 기사별 합계 (기간 안 — 진행 중은 금액 미확정이라 건수만)
  const byEngineer = useMemo(() => {
    const m = new Map();
    (rows || []).forEach((r) => {
      const x = m.get(r.engineerId) || { id: r.engineerId, name: r.engineerName, wait: 0, waitN: 0, done: 0, doneN: 0, ing: 0 };
      if (r.state === '정산 대기') (x.wait += r.amount), x.waitN++;
      else if (r.state === '정산 완료') (x.done += r.amount), x.doneN++;
      else x.ing++;
      m.set(r.engineerId, x);
    });
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }, [rows]);
  // 지금 고른 상태·기사에 맞는 줄만
  const shown = (rows || []).filter((r) => (!state || r.state === state) && (!who || r.engineerId === who));
  // 상태 s 건수 (탭 옆 숫자)
  const count = (s) => (rows || []).filter((r) => (!s || r.state === s) && (!who || r.engineerId === who)).length;

  // [정산 완료]: 조정 금액·메모와 함께 확정
  const confirm = async (r, adjust, memo) => {
    try {
      await settlements.confirm(r.contractId, r.engineerId, { adjust, memo });
      load();
    } catch (e) {
      handleError(e);
    }
  };
  // 정산 완료 취소 → 정산 대기로
  const cancel = async (r) => {
    if (!window.confirm(`${r.customerName} · ${r.engineerName} 기사 정산 완료를 취소할까요? (정산 대기로 돌아갑니다)`)) return;
    try {
      await settlements.cancel(r.contractId, r.engineerId);
      load();
    } catch (e) {
      handleError(e);
    }
  };
  // 기사 세금계산서 발행 알림 [확인] / 확인 취소 (기능 settleInvoice)
  const checkInvoice = async (r, checked) => {
    try {
      await settlements.checkInvoice(r.contractId, r.engineerId, checked);
      load();
    } catch (e) {
      handleError(e);
    }
  };
  // 아직 확인 안 한 기사 계산서 알림 (이 기간)
  const invoiceOn = currentHasFeature('settleInvoice');
  const newInvoices = invoiceOn ? (rows || []).filter((r) => r.invoiceAt && !r.invoiceCheckedAt) : [];

  // 그 기사·계약의 완료 사진 보기
  const showPhotos = async (r) => {
    try {
      const list = await settlements.photos(r.contractId, r.engineerId);
      if (!list.length) return window.alert('사진이 없습니다.');
      setPhotos({ title: `${r.customerName} · ${r.engineerName} 기사 완료 사진`, images: list.map((p) => p.image) });
    } catch (e) {
      handleError(e);
    }
  };
  // 지금 목록 엑셀로 내려받기
  const excel = () =>
    downloadExcel(
      shown.map((r) => ({
        상태: r.state,
        '시공 완료일': r.finishedDate,
        기사: r.engineerName,
        계약번호: r.no,
        고객: r.customerName,
        현장: r.address,
        구분: r.category,
        품목: r.lines.map((l) => `${lineText(l)} (${won(l.price)})`).join(', '),
        도급가합계: r.base,
        '추가·차감': r.adjust,
        정산금액: r.amount,
        메모: r.memo,
        '사진 없는 품목': r.missingNames.join(', '),
        정산일: r.doneDate,
        처리자: r.doneBy,
        ...(invoiceOn ? { '기사 계산서 발행 알림': r.invoiceAt ? r.invoiceAt.slice(0, 10) : '', '계산서 확인': r.invoiceCheckedAt ? `${r.invoiceCheckedAt.slice(0, 10)} ${r.invoiceCheckedBy}` : '' } : {}),
      })),
      '기사정산',
      `기사정산_${period.from}_${period.to}`,
    );

  return (
    <div className="page-card">
      <div className="page-header">
        <h2>기사정산 <HelpButton topic="settle" /></h2>
        <ul className="notice-list">
          <li>기사님이 기사모바일 › 계약 › [품목 완료 사진]을 품목마다 올리면, 모든 품목에 사진이 생긴 계약은 <b>정산 대기</b>로 넘어옵니다.
            {currentHasFeature('installSettle') && currentHasFeature('drawingField') && ' 도면에서 그 품목 아이콘을 모두 설치 체크해도 완료로 칩니다 (사진 0장).'}</li>
          <li>금액 = 상품관리의 <b>도급가</b> × 수량. 도급가가 비어 있는 상품은 0원으로 잡히니 설정 › 상품관리에서 먼저 넣어 주세요.</li>
          <li>보름 단위 (1~15일 / 16일~말일, 마지막 품목 사진을 올린 날 기준). 진행 중은 기간과 상관없이 모두 보입니다.</li>
          {currentHasFeature('settleInContract') && <li>계약번호를 눌러 계약 상세 › 시공관리 <b>[기사 정산]</b> 칸에서 완료 기사·도급가를 바로 고치고 정산할 수 있습니다 (사진이 없어도 사무실이 완료 처리).</li>}
        </ul>
      </div>

      <div className="settle-period">
        <button type="button" className="btn-preset" onClick={() => setPeriod((p) => shiftHalf(p, -1))}>
          ‹ 이전
        </button>
        <strong>{period.label}</strong>
        <button type="button" className="btn-preset" onClick={() => setPeriod((p) => shiftHalf(p, 1))}>
          다음 ›
        </button>
        <button type="button" className="btn-preset" onClick={() => setPeriod(halfOf())}>
          이번 보름
        </button>
      </div>

      {byEngineer.length > 0 && (
        <div className="settle-sum">
          <button type="button" className={`settle-sum-card ${!who ? 'active' : ''}`} onClick={() => setWho('')}>
            <b>전체 기사</b>
            <span>대기 {won(byEngineer.reduce((s, x) => s + x.wait, 0))}원</span>
            <span>완료 {won(byEngineer.reduce((s, x) => s + x.done, 0))}원</span>
          </button>
          {byEngineer.map((x) => (
            <button key={x.id} type="button" className={`settle-sum-card ${who === x.id ? 'active' : ''}`} onClick={() => setWho(who === x.id ? '' : x.id)}>
              <b>{x.name}</b>
              <span>
                대기 {x.waitN}건 {won(x.wait)}원
              </span>
              <span>
                완료 {x.doneN}건 {won(x.done)}원
              </span>
              {x.ing > 0 && <span className="sub-text">진행 중 {x.ing}건</span>}
            </button>
          ))}
        </div>
      )}

      {newInvoices.length > 0 && (
        <button type="button" className="settle-invoice-alert" onClick={() => setState('정산 완료')}>
          🧾 기사 세금계산서 발행 알림 {newInvoices.length}건 — 확인해 주세요 ({[...new Set(newInvoices.map((r) => r.engineerName))].join(', ')})
        </button>
      )}

      <div className="tax-req-bar">
        {TABS.map(([k, label]) => (
          <button key={k || 'all'} type="button" className={`btn-preset ${state === k ? 'active' : ''}`} onClick={() => setState(k)}>
            {label} {rows && <span className="sub-text">{count(k)}</span>}
          </button>
        ))}
        {can('excel.export') && (
          <button type="button" className="btn-dark-lg sm" style={{ marginLeft: 'auto' }} onClick={excel} disabled={!shown.length}>
            엑셀 받기
          </button>
        )}
      </div>

      {!rows ? (
        <p className="page-loading">불러오는 중...</p>
      ) : !shown.length ? (
        <p className="no-data">{state === '정산 대기' ? '이 기간에 정산 대기인 건이 없습니다.' : '해당하는 건이 없습니다.'}</p>
      ) : (
        <div className="settle-list">
          {shown.map((r) => (
            <SettleRow key={`${r.contractId}-${r.engineerId}`} r={r} onConfirm={confirm} onCancel={cancel} onPhotos={showPhotos} onInvoice={invoiceOn ? checkInvoice : null} />
          ))}
        </div>
      )}
      {photos && <PhotoViewer images={photos.images} title={photos.title} onClose={() => setPhotos(null)} />}
    </div>
  );
}

// 정산 한 줄: 금액 · 조정 · 메모 · [정산 완료] / [취소]
function SettleRow({ r, onConfirm, onCancel, onPhotos, onInvoice }) {
  const [adjust, setAdjust] = useState('');
  const [memo, setMemo] = useState('');
  const [busy, setBusy] = useState(false);
  const adj = Number(String(adjust).replace(/[^\d-]/g, '')) || 0;
  const cls = r.state === '정산 완료' ? 'done' : r.state === '정산 대기' ? 'wait' : 'ing';
  return (
    <div className={`settle-row ${cls}`}>
      <div className="settle-row-head">
        <span className={`settle-chip ${cls}`}>{r.state}</span>
        <b>{r.engineerName} 기사</b>
        <button type="button" className="btn-link" onClick={() => navigateForward(`/contracts/${r.contractId}`)}>
          No.{r.no ?? '-'} {r.customerName}
        </button>
        <span className="sub-text">
          {r.address} · {r.category}
        </span>
        <span className="settle-amt">{won(r.amount)}원</span>
      </div>
      <ul className="settle-lines">
        {r.lines.map((l, i) => (
          <li key={i}>
            {lineText(l)} <span className="sub-text">{l.price ? `${won(l.price)} × ${l.qty} = ${won(l.price * l.qty)}` : '도급가 없음'}</span>
          </li>
        ))}
      </ul>
      <div className="settle-row-foot">
        {r.finishedDate && <span className="sub-text">시공 완료 {r.finishedDate}</span>}
        {r.missing > 0 && <span className="settle-warn">사진 없는 품목 {r.missing}줄: {r.missingNames.join(', ')}</span>}
        {r.noPrice > 0 && <span className="settle-warn">도급가 없는 품목 {r.noPrice}줄</span>}
        {r.state === '정산 완료' && (
          <span className="sub-text">
            {r.adjust ? `도급가 ${won(r.base)} + 추가·차감 ${won(r.adjust)}${r.memo ? ` (${r.memo})` : ''} · ` : ''}
            {r.doneDate} {r.doneBy} 정산
          </span>
        )}
        {onInvoice && r.invoiceAt && (
          <span className={`settle-invoice ${r.invoiceCheckedAt ? 'checked' : ''}`}>
            🧾 기사 계산서 발행 {r.invoiceAt.slice(0, 10)}
            {r.invoiceMemo && ` (${r.invoiceMemo})`}
            {r.invoiceCheckedAt ? ` · ${r.invoiceCheckedAt.slice(0, 10)} ${r.invoiceCheckedBy} 확인 ` : ' '}
            <button type="button" className={r.invoiceCheckedAt ? 'btn-link' : 'btn-dark-sm'} onClick={() => onInvoice(r, !r.invoiceCheckedAt)}>
              {r.invoiceCheckedAt ? '확인 취소' : '확인'}
            </button>
          </span>
        )}
        <span className="settle-actions">
          <button type="button" className="btn-sm" onClick={() => onPhotos(r)}>
            📷 사진
          </button>
          {r.state === '정산 대기' && (
            <>
              <input className="settle-adj" inputMode="numeric" placeholder="추가·차감 (예: -10000)" value={adjust} onChange={(e) => setAdjust(e.target.value)} />
              <input className="settle-memo" placeholder="사유" value={memo} onChange={(e) => setMemo(e.target.value)} />
              <button
                type="button"
                className="btn-dark-lg sm"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await onConfirm(r, adj, memo);
                  setBusy(false);
                }}
              >
                정산 완료 {adj ? `${won(r.base + adj)}원` : ''}
              </button>
            </>
          )}
          {r.state === '정산 완료' && (
            <button type="button" className="btn-sm" onClick={() => onCancel(r)}>
              정산 취소
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
