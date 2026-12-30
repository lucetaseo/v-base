// 계약 목록 표 (계약관리 · AS관리) — PC 는 표, 휴대폰은 카드 (자세히 / 간단히)
import WarrantyChip from './WarrantyChip.jsx';
import React, { useState } from 'react';
import PaperChip from './PaperChip.jsx';
import { calcAmounts, itemsSummary, kindBreakdown, timeLabel } from '../utils/contract.js';
import { formatAddress, won } from '../utils/format.js';
import { ESIGN_STATUS, currentHasFeature } from '../constants.js';

// 시공 회차 번호 표시 (①②③④)
const CIRCLED = ['①', '②', '③', '④'];

// AS 최근 회차 (AS관리 목록 표시)
const asLast = (c) => c.asLogs?.at(-1) || c.asInfo || null;

// 진행 상태 → 글자 색
const STATUS_CLASS = {
  미정: 'st-gray',
  해피콜완료: 'st-blue',
  배정: 'st-blue',
  시공완료: 'st-green',
  시공연기: 'st-orange',
  취소: 'st-red',
};


// 서명 상태 → 글자 색
const ESIGN_CLASS = {
  [ESIGN_STATUS.NONE]: 'es-none',
  [ESIGN_STATUS.WAITING]: 'es-wait',
  [ESIGN_STATUS.SIGNED]: 'es-done',
};

// 휴대폰 목록 보기: 'full' 자세히(카드에 모든 항목) / 'compact' 간단히(이름·아파트·계약금액 한 줄) — 기기에 기억
const VIEW_KEY = 'uffice.mobileListView';
// 휴대폰 목록 보기 방식을 기억해 둔 값 (없으면 자세히)
const savedView = () => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'compact' ? 'compact' : 'full';
  } catch {
    return 'full';
  }
};

// 보기 칸 고르기 (기능 listColumns): 숨길 수 있는 칸 — 번호·구분·계약자·관리는 늘 보임. 고른 값은 이 기기(브라우저)에 기억
export const LIST_COLUMNS = [
  { key: 'brand', label: '브랜드' },
  { key: 'reception', label: '접수형태' },
  { key: 'status', label: '시공상태' },
  { key: 'schedule', label: '시공 등록' },
  { key: 'assignee', label: '시공담당' },
  { key: 'apt', label: '아파트명' },
  { key: 'amount', label: '계약금액', amount: true },
  { key: 'paid', label: '입금 / 잔액', amount: true },
];
const COLS_KEY = 'uffice.contractListHidden';
// 숨긴 칸 목록 (기억해 둔 값, 없으면 다 보임)
const savedHidden = () => {
  try {
    const v = JSON.parse(localStorage.getItem(COLS_KEY) || '[]');
    return Array.isArray(v) ? v.filter((k) => LIST_COLUMNS.some((c) => c.key === k)) : [];
  } catch {
    return [];
  }
};

// [보기 칸 ▾] 버튼 + 칸 고르기 상자
function ColumnPicker({ hidden, onChange, showAmount }) {
  const [open, setOpen] = useState(false);
  const cols = LIST_COLUMNS.filter((c) => showAmount || !c.amount);
  const n = cols.filter((c) => hidden.includes(c.key)).length;
  return (
    <div className="col-picker">
      <button type="button" className="btn-sm col-picker-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
        보기 칸 {n ? `(${n}개 숨김)` : ''} ▾
      </button>
      {open && (
        <div className="col-picker-box">
          <div className="sub-text">목록에 보일 칸을 고르세요 (이 기기에 기억)</div>
          {cols.map((c) => (
            <label key={c.key} className="col-picker-item">
              <input type="checkbox" checked={!hidden.includes(c.key)} onChange={(e) => onChange(e.target.checked ? hidden.filter((k) => k !== c.key) : [...hidden, c.key])} />
              {c.label}
            </label>
          ))}
          <div className="col-picker-foot">
            <button type="button" className="btn-link" onClick={() => onChange([])}>모두 보기</button>
            <button type="button" className="btn-link" onClick={() => onChange(['brand', 'reception', 'assignee'])} title="브랜드·접수형태·시공담당을 숨겨 좁은 화면에 맞춤">좁은 화면용</button>
            <button type="button" className="btn-link" onClick={() => setOpen(false)}>닫기</button>
          </div>
        </div>
      )}
    </div>
  );
}

// onOpen 이 있으면 줄에 마우스를 올렸을 때 강조되고, 누르면 계약 상세로 이동
export default function ContractTable(props) {
  const [view, setViewState] = useState(savedView);
  // 보기 방식 바꾸고 기억
  const setView = (v) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // 저장 안 되는 브라우저면 이번에만 적용
    }
  };
  const { contracts, showAmount, onOpen } = props;
  const colsOn = currentHasFeature('listColumns');
  const [hidden, setHiddenState] = useState(savedHidden);
  // 숨길 칸 바꾸고 기억
  const setHidden = (v) => {
    setHiddenState(v);
    try {
      localStorage.setItem(COLS_KEY, JSON.stringify(v));
    } catch {
      // 저장 안 되는 브라우저면 이번에만 적용
    }
  };
  return (
    <div className={`contract-list-wrap view-${view}`}>
      {/* 휴대폰에서만 보이는 보기 전환 */}
      <div className="mobile-view-toggle">
        <span>목록 보기</span>
        <button type="button" className={view === 'full' ? 'on' : ''} onClick={() => setView('full')}>
          자세히
        </button>
        <button type="button" className={view === 'compact' ? 'on' : ''} onClick={() => setView('compact')}>
          간단히
        </button>
      </div>
      {/* 간단히: 이름 · 아파트 · 계약금액 한 줄 (휴대폰에서만) */}
      <div className="contract-compact-list">
        {contracts.length === 0 && <p className="no-data">조건에 맞는 계약이 없습니다.</p>}
        {contracts.map((item) => (
          <button key={item.id} type="button" className="cc-row" onClick={onOpen ? () => onOpen(item) : undefined}>
            <span className="cc-name">{item.customerName}</span>
            <span className="cc-site">{formatAddress(item)}</span>
            {showAmount && !item.amountHidden && <span className="cc-amount">{won(calcAmounts(item).actual)}원</span>}
          </button>
        ))}
      </div>
      {colsOn && <ColumnPicker hidden={hidden} onChange={setHidden} showAmount={showAmount} />}
      <FullTable {...props} hidden={colsOn ? hidden : []} />
    </div>
  );
}

// PC 표: 체크 칸 · 계약 정보 칸들 · 금액(볼 수 있는 사람만) · 줄 끝 버튼
function FullTable({ contracts, selectedIds, onToggle, onToggleAll, showAmount, renderActions, onOpen, hidden = [] }) {
  const allChecked = contracts.length > 0 && contracts.every((c) => selectedIds.has(c.id));
  const colCount = showAmount ? 13 : 11;

  return (
    <div className="contract-table-container">
      <table className={['contract-table', ...hidden.map((k) => `hide-${k}`)].join(' ')}>
        <thead>
          <tr>
            <th>
              <input type="checkbox" checked={allChecked} onChange={(e) => onToggleAll(e.target.checked)} />
            </th>
            <th>번호</th>
            <th data-col="brand">브랜드</th>
            <th>구분</th>
            <th data-col="reception">접수형태</th>
            <th data-col="status">시공상태</th>
            <th data-col="schedule">시공 등록</th>
            <th data-col="assignee">시공담당</th>
            <th>계약자</th>
            <th data-col="apt">아파트명</th>
            {showAmount && (
              <>
                <th data-col="amount">계약금액</th>
                <th data-col="paid">입금 / 잔액</th>
              </>
            )}
            <th>관리</th>
          </tr>
        </thead>
        <tbody>
          {contracts.length === 0 && (
            <tr>
              <td colSpan={colCount} className="no-data">
                조건에 맞는 계약이 없습니다.
              </td>
            </tr>
          )}
          {contracts.map((item) => {
            const a = showAmount ? calcAmounts(item) : null;
            return (
              <tr
                key={item.id}
                className={onOpen ? 'clickable-row' : ''}
                onClick={onOpen ? () => onOpen(item) : undefined}
                title={onOpen ? '누르면 계약 상세로 이동합니다' : undefined}
              >
                <td data-label="선택" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={selectedIds.has(item.id)} onChange={() => onToggle(item.id)} />
                </td>
                <td data-label="번호" className="nowrap-cell">{item.no ?? '-'}</td>
                <td data-label="브랜드" className="nowrap-cell">{item.brand}</td>
                <td data-label="구분" className="nowrap-cell">
                  {item.category}
                  {item.workType && item.workType !== '시공' && <div className="sub-text">{item.workType}</div>}
                </td>
                <td data-label="접수형태" className="nowrap-cell">{item.receptionType}</td>
                <td data-label="시공상태">
                  <span className={`status-chip ${STATUS_CLASS[item.status] || ''}`}>{item.status}</span>
                </td>
                <td data-label="시공 등록" className="nowrap text-left">
                  {item.schedules.map((s, i) => (
                    <div key={i}>
                      {CIRCLED[i]} {s.date ? `${s.date} ${timeLabel(s)}`.trim() : '미정'}
                    </div>
                  ))}
                </td>
                <td data-label="시공담당" className="nowrap text-left">
                  {item.schedules.map((s, i) => (
                    <div key={i}>
                      {CIRCLED[i]} {s.assigneeName || '미배정'}
                      {s.mobileStatus && <span className="mobile-chip">{s.mobileStatus}</span>}
                    </div>
                  ))}
                </td>
                <td data-label="계약자" className="nowrap">
                  <div className="bold-text">
                    {item.customerName}
                  </div>
                  <div className="sub-text">{item.customerPhone}</div>
                  <span className={`esign-chip ${ESIGN_CLASS[item.esign?.status] || ''}`}>{item.esign?.status}</span>
                  <PaperChip contract={item} />
                  {item.taxReq && <span className={`tax-chip ${item.taxReq.endsWith('완료') ? 'done' : ''}`} title="고객 현금영수증·세금계산서 요청">🧾 {item.taxReq}</span>}
                </td>
                <td data-label="아파트명" className="text-left apt-cell">
                  <div>{formatAddress(item)}</div>
                  {asLast(item) && (
                    <div className="as-request">
                      🔧 AS{item.asLogs?.length > 1 ? ` ${item.asLogs.length}회` : ''} {asLast(item).date} · {asLast(item).request}{asLast(item).photoCount > 0 && ` 📷${asLast(item).photoCount}`}
                      {asLast(item).doneAt && <b> (완료)</b>}
                      {!asLast(item).doneAt && <WarrantyChip contract={item} date={asLast(item).date} />}
                      {!asLast(item).doneAt && asLast(item).engineerName && (
                        <div className="sub-text">
                          담당 {asLast(item).engineerName} · {asLast(item).visitDate ? `방문 ${asLast(item).visitDate}${asLast(item).visitTime ? ` ${asLast(item).visitTime}` : ''}` : <span className="text-red">방문일 미정</span>}
                          {asLast(item).mobileStatus && ` · 기사 보고: ${asLast(item).mobileStatus}`}
                        </div>
                      )}
                    </div>
                  )}
                  {itemsSummary(item) && <div className="sub-text ellipsis">{itemsSummary(item)}</div>}
                  <div className="sub-text">
                    계약일 {item.contractDate} · 작성 {item.ownerName}
                  </div>
                </td>
                {showAmount && item.amountHidden && (
                  // 다른 사람 계약('본인 계약만' 실장): 금액 비공개
                  <>
                    <td data-label="계약금액" className="text-right amount-cell sub-text">비공개</td>
                    <td data-label="입금 / 잔액" className="text-right amount-cell sub-text">-</td>
                  </>
                )}
                {showAmount && !item.amountHidden && (
                  <>
                    <td data-label="계약금액" className="text-right amount-cell">
                      <div className="amount-main nowrap">{won(a.actual)}원</div>
                      {(a.discount > 0 || a.voucher > 0) && (
                        <div className="sub-text kind-break">
                          총액 {won(a.total)}
                          {a.discount > 0 && ` · 할인 ${won(a.discount)}`}
                          {a.voucher > 0 && ` · 상품권 ${won(a.voucher)}`}
                        </div>
                      )}
                      {a.canceled > 0 && <div className="text-red sub-text">취소</div>}
                    </td>
                    <td data-label="입금 / 잔액" className="text-right amount-cell">
                      {/* 입금 합계 대신 항목별(계약금 50,000 · 잔금 …)만 — 항목이 없을 때만 '입금' 합계 */}
                      {kindBreakdown(a.byKind, won) ? (
                        <div className="sub-text kind-break">{kindBreakdown(a.byKind, won)}</div>
                      ) : (
                        a.paid > 0 && <div className="sub-text nowrap">입금 {won(a.paid)}</div>
                      )}
                      {a.refund > 0 && <div className="sub-text nowrap text-red">환불 {won(a.refund)}</div>}
                      <div className={`amount-main ${a.balance > 0 ? 'text-red' : 'text-done'}`}>
                        {a.balance > 0 ? `잔액 ${won(a.balance)}원` : a.balance < 0 ? `초과입금 ${won(-a.balance)}원` : a.canceled > 0 ? '취소' : '완납'}
                      </div>
                    </td>
                  </>
                )}
                <td data-label="관리" className="action-cell" onClick={(e) => e.stopPropagation()}>
                  {renderActions(item)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
