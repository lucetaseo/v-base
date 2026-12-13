// 자재요청 화면 (상단 메뉴 [자재요청])
import React, { useCallback, useEffect, useState } from 'react';
import { materials } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { navigateForward } from '../router.js';
import { downloadExcel } from '../utils/excel.js';
import { useRefreshOnReturn } from '../utils/useRefreshOnReturn.js';
import { MaterialCard } from '../components/MaterialRequests.jsx';

// 상단 [자재요청] (기능 materialRequest): 기사·사무실이 남긴 자재 요청을 자재 담당이 처리
//   처리할 것(요청·준비 중) / 끝난 것(발송 완료·불가) — 필요한 날 순
export default function MaterialPage({ onCount }) {
  const { can, handleError } = useAuth();
  const [state, setState] = useState('open');
  const [rows, setRows] = useState(null);
  const load = useCallback(async () => {
    try {
      const [list, cnt] = await Promise.all([materials.list({ state }), materials.count()]);
      setRows(list);
      onCount?.(cnt.count);
    } catch (e) {
      handleError(e);
      setRows([]);
    }
  }, [state, handleError, onCount]);
  // 처음 열 때 목록 불러오기 (화면으로 돌아오면 다시)
  useEffect(() => {
    load();
  }, [load]);
  useRefreshOnReturn(load);

  // 요청 상태 바꾸기 (준비 중 · 발송 완료 · 불가 등) → 목록 다시 읽기
  const update = async (r, patch) => {
    await materials.update(r.contractId, r.id, patch);
    load();
  };
  // 지금 목록을 엑셀로 내려받기
  const excel = () =>
    downloadExcel(
      (rows || []).map((r) => ({
        상태: r.status,
        '필요한 날': r.needDate,
        시공일: r.workDate,
        고객: r.customerName,
        현장: r.address,
        구분: r.category,
        자재: r.items,
        메모: r.note,
        요청: `${r.byKind === 'engineer' ? '기사' : '사무실'} ${r.byName}`,
        요청일시: r.at?.slice(0, 16).replace('T', ' '),
        '마지막 답글': r.replies.filter((x) => !x.system).slice(-1)[0]?.text || '',
      })),
      '자재요청',
      `자재요청_${state === 'open' ? '처리할것' : state === 'done' ? '끝난것' : '전체'}`,
    );

  return (
    <div className="page-card">
      <div className="page-header">
        <h2>자재요청</h2>
        <ul className="notice-list">
          <li>기사님(기사모바일 › 계약 › 자재 요청)과 사무실(계약 상세 › 시공관리)이 남긴 현장별 자재 요청입니다.</li>
          <li>{can('material.manage') ? '[→ 준비 중] [→ 발송 완료] 를 누르면 기사님 화면에 바로 보입니다. 답글로 날짜·대체품을 알려 주세요.' : "상태는 '자재 요청 처리' 권한이 있는 담당자가 바꿉니다. 답글은 누구나 남길 수 있습니다."}</li>
        </ul>
      </div>
      <div className="tax-req-bar">
        {[
          ['open', '처리할 것'],
          ['done', '끝난 것'],
          ['', '전체'],
        ].map(([k, label]) => (
          <button key={k || 'all'} type="button" className={`btn-preset ${state === k ? 'active' : ''}`} onClick={() => setState(k)}>
            {label}
          </button>
        ))}
        {can('excel.export') && (
          <button type="button" className="btn-dark-lg sm" style={{ marginLeft: 'auto' }} onClick={excel} disabled={!rows?.length}>
            엑셀 받기
          </button>
        )}
      </div>
      {!rows ? (
        <p className="page-loading">불러오는 중...</p>
      ) : !rows.length ? (
        <p className="no-data">{state === 'open' ? '처리할 자재 요청이 없습니다.' : '자재 요청이 없습니다.'}</p>
      ) : (
        <div className="mat-list">
          {rows.map((r) => (
            <MaterialCard
              key={`${r.contractId}-${r.id}`}
              r={r}
              side="office"
              canStatus={can('material.manage')}
              onUpdate={(patch) => update(r, patch)}
              onOpenContract={can('contract.view') ? () => navigateForward(`/contracts/${r.contractId}`) : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}
