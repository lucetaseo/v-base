// 특이 자재 달력 (기능 materialCalendar) — 자재요청 화면 · 자재 담당 주소(/업체/material) 공통
//   상품관리에서 '특이 자재'로 표시한 상품(실링팬·식탁등 등)이 든 계약만 시공일 기준으로 달력에 보임
//   날짜를 누르면 그날 현장 목록 → 자재 담당이 [발송] 체크 (안 보낸 것은 빨간 숫자)
import React, { useCallback, useEffect, useState } from 'react';
import { specialMaterials } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { today } from '../utils/date.js';
import { useRefreshOnReturn } from '../utils/useRefreshOnReturn.js';

const pad = (n) => String(n).padStart(2, '0');
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

export default function SpecialMaterialCalendar({ onOpenContract }) {
  const { can, handleError } = useAuth();
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() + 1 });
  const [picked, setPicked] = useState(today());
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState('');
  const canShip = can('material.manage');
  const from = `${ym.y}-${pad(ym.m)}-01`;
  const last = new Date(ym.y, ym.m, 0).getDate();
  const to = `${ym.y}-${pad(ym.m)}-${pad(last)}`;

  // 이 달 특이 자재 일정 불러오기
  const load = useCallback(async () => {
    try {
      setRows(await specialMaterials.calendar({ from, to }));
    } catch (e) {
      handleError(e);
      setRows([]);
    }
  }, [from, to, handleError]);
  useEffect(() => {
    load();
  }, [load]);
  useRefreshOnReturn(load);

  // 달 넘기기
  const move = (d) => {
    const t = new Date(ym.y, ym.m - 1 + d, 1);
    setYm({ y: t.getFullYear(), m: t.getMonth() + 1 });
  };
  // [발송] 체크 / 풀기
  const toggle = async (r) => {
    const key = `${r.contractId}-${r.stepIndex}`;
    setBusy(key);
    try {
      await specialMaterials.setShipped(r.contractId, r.stepIndex, !r.shipped);
      await load();
    } catch (e) {
      handleError(e);
    } finally {
      setBusy('');
    }
  };

  const list = rows || [];
  const on = (date) => list.filter((r) => r.date === date);
  const firstDay = new Date(ym.y, ym.m - 1, 1).getDay();
  const cells = [...Array(firstDay).fill(null), ...Array.from({ length: last }, (_, i) => `${ym.y}-${pad(ym.m)}-${pad(i + 1)}`)];
  const dayRows = on(picked);
  const waiting = list.filter((r) => !r.shipped && r.date >= today()).length;

  return (
    <div className="smc">
      <div className="smc-head">
        <button type="button" className="btn-preset" onClick={() => move(-1)}>
          ◀
        </button>
        <b>
          {ym.y}년 {ym.m}월
        </b>
        <button type="button" className="btn-preset" onClick={() => move(1)}>
          ▶
        </button>
        <span className="sub-text">
          {rows ? (waiting ? <span className="text-red">앞으로 보낼 것 {waiting}건</span> : '앞으로 보낼 것 없음') : '불러오는 중...'}
        </span>
      </div>
      <div className="smc-grid">
        {WEEK.map((w) => (
          <div key={w} className="smc-week">
            {w}
          </div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={`e${i}`} className="smc-cell empty" />;
          const items = on(d);
          const left = items.filter((r) => !r.shipped).length;
          return (
            <button key={d} type="button" className={`smc-cell ${d === picked ? 'picked' : ''} ${d === today() ? 'today' : ''}`} onClick={() => setPicked(d)}>
              <span className="smc-day">{Number(d.slice(8))}</span>
              {items.length > 0 && <span className={`smc-badge ${left ? 'left' : 'done'}`}>{left ? `${left}` : '✔'}</span>}
            </button>
          );
        })}
      </div>
      <h4 className="smc-title">
        {picked} 시공 · 특이 자재 {dayRows.length}건
      </h4>
      {!dayRows.length ? (
        <p className="no-data">이 날 특이 자재가 든 시공이 없습니다.</p>
      ) : (
        <ul className="smc-list">
          {dayRows.map((r) => {
            const key = `${r.contractId}-${r.stepIndex}`;
            return (
              <li key={key} className={r.shipped ? 'shipped' : ''}>
                <div className="smc-who">
                  <b>{r.customerName}</b> <span className="sub-text">{r.address}</span>
                  {r.time && <span className="sub-text"> · {r.time}</span>}
                  {onOpenContract && (
                    <button type="button" className="btn-link" onClick={() => onOpenContract(r.contractId)}>
                      계약 보기
                    </button>
                  )}
                </div>
                <div className="smc-items">📦 {r.items.map((l) => `${l.name}${l.qty > 1 ? ` ×${l.qty}` : ''}`).join(', ')}</div>
                <label className="smc-ship">
                  <input type="checkbox" checked={r.shipped} disabled={!canShip || busy === key} onChange={() => toggle(r)} /> {r.shipped ? `발송 완료 (${r.shippedBy} ${r.shippedAt.slice(5, 16).replace('T', ' ')})` : '발송 전'}
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <p className="sub-text">상품관리에서 &apos;특이 자재&apos;로 표시한 상품이 든 계약만 보입니다. {canShip ? '' : '발송 체크는 자재 요청 처리 권한이 있는 담당자가 합니다.'}</p>
    </div>
  );
}
