// 도면 아이콘의 제품 카드 (고객 도면 · 기사 도면 [정보 보기] 공통)
import React, { useState } from 'react';
import { ICONS } from './DrawingEditor.jsx';

// 제품 카드 (사진 누르면 크게)
export default function ProductCard({ icon, line }) {
  const [big, setBig] = useState(false);
  return (
    <div className="cust-product">
      {line?.photo && <img className={big ? 'big' : ''} src={line.photo} alt={line.name} onClick={() => setBig((v) => !v)} />}
      <div>
        <div className="bold-text">{line ? line.name : ICONS[icon.type]?.label}</div>
        <div className="sub-text">{ICONS[icon.type]?.label}{line?.qty > 1 ? ` · 이 제품 ${line.qty}개 시공` : ''}</div>
        {line?.detail && <div className="pre-wrap">{line.detail}</div>}
        {line?.spec && <div className="pre-wrap cust-product-spec">{line.spec}</div>}
        {!line && <div className="sub-text">제품 설명이 아직 등록되지 않았습니다.</div>}
      </div>
    </div>
  );
}
