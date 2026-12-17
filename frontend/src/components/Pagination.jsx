// 목록 아래 쪽 번호 버튼 (1 2 3 … 다음) — 계약 목록 등 긴 목록 공통
import React from 'react';

// page: 지금 쪽, total: 전체 개수, pageSize: 한 쪽 개수, onChange(쪽): 쪽을 누르면
//   쪽 번호는 지금 쪽 근처 10개만 보여 줌, 1쪽뿐이면 아무것도 안 그림
export default function Pagination({ page, total, pageSize, onChange }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const start = Math.max(1, Math.min(page - 4, pages - 9));
  const nums = Array.from({ length: Math.min(10, pages) }, (_, i) => start + i);
  return (
    <div className="pagination">
      <button type="button" disabled={page === 1} onClick={() => onChange(page - 1)}>
        &lt;
      </button>
      {nums.map((n) => (
        <button key={n} type="button" className={n === page ? 'active' : ''} onClick={() => onChange(n)}>
          {n}
        </button>
      ))}
      <button type="button" disabled={page === pages} onClick={() => onChange(page + 1)}>
        &gt;
      </button>
    </div>
  );
}
