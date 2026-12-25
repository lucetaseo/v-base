// 견적서 창 (기능 estimate) — 계약 등록 화면(저장 전 내용 그대로)·계약 상세에서 열어 인쇄 / PDF 저장
//   contracts: 견적에 넣을 계약(또는 작성 중인 양식)들 — [+ 시공 추가]로 여러 시공이면 한 장에 모음
//   부가세: 포함(금액 ÷ 1.1) / 별도(합계에 10% 더함) / 표시 안 함(면세·간이과세)
import React, { useState } from 'react';
import { backdrop } from '../utils/backdrop.js';
import { formatAddress, won } from '../utils/format.js';
import { calcAmounts } from '../utils/contract.js';
import { addDays, today } from '../utils/date.js';
import { bankText } from '../constants.js';
import { koreanWon } from './StatementModal.jsx';

const VALID_DAYS = 14;
const DEFAULT_NOTE = '현장 상황과 제품 변경에 따라 금액이 달라질 수 있습니다.';

// 계약 하나 → 견적 줄 (품목이 없으면 시공 한 줄, 할인은 빼는 줄)
function rowsOf(c, tag) {
  const items = c.lineItems || [];
  const a = calcAmounts({ ...c, totalAmount: items.length ? items.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0) : c.totalAmount });
  const name = (v) => (tag ? `[${c.category}] ${v}` : v);
  const rows = items.length
    ? items.map((l) => ({ name: name(l.name), spec: l.detail || '', qty: Number(l.qty) || 0, price: Number(l.unitPrice) || 0 }))
    : [{ name: `${c.category || ''} 시공`, spec: c.items || '', qty: 1, price: a.total }];
  if (a.discount + a.voucher > 0) rows.push({ name: name('할인'), spec: c.discountReason || '', qty: 1, price: -(a.discount + a.voucher) });
  return rows;
}

export default function EstimateModal({ contracts, company, onClose }) {
  const head = contracts[0];
  const [date, setDate] = useState(today());
  const [until, setUntil] = useState(addDays(today(), VALID_DAYS));
  const [vat, setVat] = useState('in'); // in 포함 / add 별도 / none 표시 안 함
  const [note, setNote] = useState(DEFAULT_NOTE);
  const rows = contracts.flatMap((c) => rowsOf(c, contracts.length > 1));
  const amount = rows.reduce((n, r) => n + r.qty * r.price, 0);
  const supply = vat === 'in' ? Math.round(amount / 1.1) : amount;
  const tax = vat === 'in' ? amount - supply : vat === 'add' ? Math.round(amount * 0.1) : 0;
  const total = supply + tax;
  const bank = bankText(company);
  const place = formatAddress(head);

  return (
    <div className="modal-overlay" {...backdrop(onClose)}>
      <div className="customer-reg-modal wide printable" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-top-bar no-print">
          <h3>&gt; 견적서</h3>
          <button type="button" className="modal-close-x" onClick={onClose}>&times;</button>
        </div>
        <div className="inline-fields no-print stmt-opts est-opts">
          <label className="sub-text">
            견적일 <input type="date" className="input-text" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="sub-text">
            유효기간 <input type="date" className="input-text" value={until} min={date} onChange={(e) => setUntil(e.target.value)} />
          </label>
          <label className="sub-text">
            부가세{' '}
            <select className="input-select" value={vat} onChange={(e) => setVat(e.target.value)}>
              <option value="in">금액에 포함</option>
              <option value="add">별도 (10% 더함)</option>
              <option value="none">표시 안 함</option>
            </select>
          </label>
          <label className="sub-text est-note">
            안내 글 <textarea className="input-text" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>

        <div className="stmt">
          <h1 className="stmt-title">견 적 서</h1>
          <div className="stmt-meta">
            <span>견적일 {date}</span>
            {until && <span>유효기간 {until} 까지</span>}
          </div>
          <div className="stmt-parties">
            <table className="stmt-box">
              <tbody>
                <tr><th rowSpan={3} className="stmt-side">받는 분</th><th>성명</th><td><b>{head.customerName || '　　　'}</b> 귀하</td></tr>
                <tr><th>연락처</th><td>{head.customerPhone}</td></tr>
                <tr><th>현장</th><td>{place}</td></tr>
              </tbody>
            </table>
            <table className="stmt-box">
              <tbody>
                <tr><th rowSpan={4} className="stmt-side">공급자</th><th>등록번호</th><td colSpan={3}>{company?.bizNo}</td></tr>
                <tr><th>상호</th><td>{company?.name}</td><th>대표</th><td>{company?.ceo}</td></tr>
                <tr><th>주소</th><td colSpan={3}>{company?.address}</td></tr>
                <tr><th>전화</th><td colSpan={3}>{company?.csPhone || company?.mobile}</td></tr>
              </tbody>
            </table>
          </div>
          <div className="stmt-total">
            견적금액 <b>일금 {koreanWon(total)}원정</b> (₩{won(total)}) {vat !== 'none' ? '· 부가세 포함' : ''}
          </div>
          <table className="stmt-items">
            <thead>
              <tr><th>No</th><th>품목</th><th>규격·내용</th><th>수량</th><th>단가</th><th>금액</th></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="c">{i + 1}</td>
                  <td>{r.name}</td>
                  <td className="stmt-spec">{r.spec}</td>
                  <td className="r">{r.qty}</td>
                  <td className="r">{won(r.price)}</td>
                  <td className="r">{won(r.qty * r.price)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              {vat !== 'none' && (
                <>
                  <tr><th colSpan={5}>공급가액</th><td className="r">{won(supply)}</td></tr>
                  <tr><th colSpan={5}>부가세</th><td className="r">{won(tax)}</td></tr>
                </>
              )}
              <tr><th colSpan={5}>합계</th><td className="r"><b>{won(total)}</b></td></tr>
            </tfoot>
          </table>
          {note.trim() && <p className="est-note-print pre-wrap">{note}</p>}
          {bank && <p className="stmt-bank">입금 계좌: {bank}</p>}
          <p className="stmt-foot">위와 같이 견적합니다.</p>
        </div>

        <div className="form-bottom-btns no-print">
          <button type="button" className="btn-dark-lg" onClick={() => window.print()}>인쇄 / PDF 저장</button>
          <button type="button" className="btn-dark-lg cancel" onClick={onClose}>닫기</button>
        </div>
      </div>
    </div>
  );
}
