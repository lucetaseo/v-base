// AS 보증기간 표시 (기능 asWarranty) — 접수일(date) 기준 무상·유상, 품목마다 다르면 아래에 품목별로
import React from 'react';
import { currentHasFeature } from '../constants.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { judgeWarranty, warrantyOf } from '../utils/warranty.js';
import { today } from '../utils/date.js';

// 이미 판단한 값 보여 주기 (기사모바일은 서버가 계산해서 보냄)
//   short: 표 안에서는 짧게 (품목별 내용은 마우스를 올리면)
export function WarrantyBadge({ value, prefix = '보증', short = false }) {
  if (!value) return null;
  return (
    <span className="warranty">
      <span className={`warranty-chip ${value.kind}`} title={value.detail.join('\n') || undefined}>{prefix} {value.label}</span>
      {!short && value.detail.map((t) => <small key={t}>{t}</small>)}
    </span>
  );
}

export default function WarrantyChip({ contract, date, prefix, short }) {
  const { company } = useAuth();
  if (!currentHasFeature('asWarranty') || !contract) return null;
  return <WarrantyBadge short={short} prefix={prefix} value={judgeWarranty(warrantyOf(contract, company?.warranty), date || today())} />;
}
