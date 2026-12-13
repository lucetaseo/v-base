// 현금영수증·세금계산서 요청 모아 보기 창
import React, { useEffect, useState } from 'react';
import { contracts as contractApi } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { backdrop } from '../utils/backdrop.js';
import { downloadExcel } from '../utils/excel.js';
import { currentHasFeature } from '../constants.js';
import { formatPhone, won } from '../utils/format.js';
import PhotoViewer from './PhotoViewer.jsx';

// 고객 현금영수증 · 세금계산서 요청 모아 보기 (기능 taxRequest)
//   계약 목록 위 [🧾 영수증·계산서 요청] → 요청/완료/전체 · 사업자등록증 사진 · [발급 완료] · 엑셀
const bizNo = (n) => (String(n).length === 10 ? `${n.slice(0, 3)}-${n.slice(3, 5)}-${n.slice(5)}` : formatPhone(n));
// 날짜만 (2026-12-13)
const day = (iso) => (iso ? iso.slice(0, 10) : '');

// 요청 목록 창 (onOpenContract: 계약 열기, onChanged: 발급 완료 뒤 목록 새로 고침)
export default function TaxRequestModal({ onClose, onOpenContract, onChanged }) {
  const { can, handleError } = useAuth();
  const [state, setState] = useState('요청');
  const [rows, setRows] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(0);

  // 요청 / 완료 / 전체 탭이 바뀌면 다시 불러오기
  useEffect(() => {
    let alive = true;
    setRows(null);
    contractApi
      .taxRequests({ state })
      .then((r) => alive && setRows(r))
      .catch((e) => {
        handleError(e);
        if (alive) setRows([]);
      });
    return () => {
      alive = false;
    };
  }, [state, handleError]);

  // [발급 완료] ↔ 되돌리기
  const toggleDone = async (r) => {
    if (r.state !== '완료' && !window.confirm(`${r.customerName} 고객 ${r.kind}를 국세청에서 발급하셨나요?\n[확인]을 누르면 '발급 완료'로 바뀌고 고객 화면에도 보입니다.`)) return;
    setBusy(r.contractId);
    try {
      const nr = await contractApi.setTaxDone(r.contractId, r.state !== '완료');
      setRows((list) => (state ? list.filter((x) => x.contractId !== r.contractId) : list.map((x) => (x.contractId === r.contractId ? { ...x, ...nr } : x))));
      onChanged?.();
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(0);
    }
  };
  // 사업자등록증 사진을 그때 불러와 크게 보기
  const showPhoto = async (r) => {
    try {
      const list = await contractApi.taxPhoto(r.contractId);
      if (!list.length) return alert('올린 사진이 없습니다.');
      setPhoto({ images: list.map((x) => x.image), title: `${r.customerName} — 사업자등록증` });
    } catch (e) {
      handleError(e);
    }
  };
  // 지금 목록 엑셀로 내려받기
  const excel = () =>
    downloadExcel(
      (rows || []).map((r) => ({
        상태: r.state === '완료' ? '발급 완료' : '요청',
        종류: r.kind,
        계약번호: r.no,
        고객명: r.customerName,
        연락처: formatPhone(r.customerPhone || ''),
        현장: r.address,
        구분: r.category,
        '발급 번호': bizNo(r.number),
        상호: r.name,
        이메일: r.email,
        ...(r.amount != null ? { 계약금액: r.amount } : {}),
        남긴말: r.memo,
        요청일: day(r.requestedAt),
        발급일: day(r.doneAt),
        처리자: r.doneByName,
      })),
      '영수증요청',
      `현금영수증_세금계산서_요청_${state || '전체'}`,
    );

  return (
    <div className="modal-overlay" {...backdrop(onClose)}>
      <div className="customer-reg-modal tax-req-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-top-bar">
          <h3>&gt; 고객 현금영수증 · 세금계산서 요청</h3>
          <button type="button" className="modal-close-x" onClick={onClose}>
            &times;
          </button>
        </div>
        <div className="tax-req-bar">
          {[
            ['요청', '발급할 것'],
            ['완료', '발급 완료'],
            ['', '전체'],
          ].map(([k, label]) => (
            <button key={k || 'all'} type="button" className={`btn-preset ${state === k ? 'active' : ''}`} onClick={() => setState(k)}>
              {label}
            </button>
          ))}
          {can('excel.export') && currentHasFeature('taxReqExcel') && (
            <button type="button" className="btn-dark-lg sm" style={{ marginLeft: 'auto' }} onClick={excel} disabled={!rows?.length}>
              엑셀 받기
            </button>
          )}
        </div>
        {!rows ? (
          <p className="no-data">불러오는 중...</p>
        ) : !rows.length ? (
          <p className="no-data">{state === '요청' ? '발급할 요청이 없습니다.' : '요청이 없습니다.'}</p>
        ) : (
          <div className="tax-req-scroll">
            <table className="customer-table tax-req-table">
              <thead>
                <tr>
                  <th>상태</th>
                  <th>종류</th>
                  <th>고객</th>
                  <th>발급 번호 · 상호</th>
                  <th>이메일</th>
                  <th>금액</th>
                  <th>요청일</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.contractId}>
                    <td>
                      <span className={`tax-chip ${r.state === '완료' ? 'done' : ''}`}>{r.state === '완료' ? `발급 ${day(r.doneAt)}` : '요청'}</span>
                    </td>
                    <td>{r.kind}</td>
                    <td>
                      <button type="button" className="btn-link" onClick={() => onOpenContract?.(r.contractId)}>
                        {r.customerName}
                      </button>
                      <div className="sub-text">{r.address}</div>
                    </td>
                    <td>
                      {bizNo(r.number)}
                      {r.name && <div className="sub-text">{r.name}</div>}
                      {r.memo && <div className="sub-text">💬 {r.memo}</div>}
                    </td>
                    <td>{r.email}</td>
                    <td className="text-right">{r.amount != null ? `${won(r.amount)}원` : ''}</td>
                    <td>{day(r.requestedAt)}</td>
                    <td className="nowrap">
                      {r.photoCount > 0 && (
                        <button type="button" className="btn-link" onClick={() => showPhoto(r)}>
                          사업자등록증
                        </button>
                      )}{' '}
                      {can('contract.edit') && (
                        <button type="button" className={r.state === '완료' ? 'btn-link' : 'btn-dark-sm'} onClick={() => toggleDone(r)} disabled={busy === r.contractId}>
                          {r.state === '완료' ? '완료 취소' : '발급 완료'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="sub-text">국세청(홈택스)에서 발급한 뒤 [발급 완료]를 누르면 계약의 현금영수증·세금계산서 칸이 '발행완료'로 바뀌고 고객 화면에도 보입니다.</p>
      </div>
      {photo && <PhotoViewer images={photo.images} title={photo.title} onClose={() => setPhoto(null)} />}
    </div>
  );
}
