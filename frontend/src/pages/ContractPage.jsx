// 계약관리 화면 — 계약 목록 / 상세 / 등록·수정을 주소에 따라 보여 줌 (AS관리·휴지통도 같은 목록)
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { contracts as contractApi, engineers as engineerApi, users as userApi } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { ROLES, isOwnScopeOnly } from '../auth/permissions.js';
import SearchFilter, { EMPTY_FILTER } from '../components/SearchFilter.jsx';
import ContractTable from '../components/ContractTable.jsx';
import ContractEditor from './ContractEditor.jsx';
import ContractDetail from './ContractDetail.jsx';
import TaxRequestModal from '../components/TaxRequestModal.jsx';
import ContractViewModal from '../components/ContractViewModal.jsx';
import KakaoModal from '../components/KakaoModal.jsx';
import AsModal, { sendAs } from '../components/AsModal.jsx';
import Pagination from '../components/Pagination.jsx';
import { calcAmounts, itemsSummary, summarize, timeLabel } from '../utils/contract.js';
import { formatAddress, won } from '../utils/format.js';
import { downloadExcel } from '../utils/excel.js';
import { currentHasFeature } from '../constants.js';
import { goBack, match, navigate, navigateForward } from '../router.js';

// 한 쪽에 보일 계약 수
const PAGE_SIZE = 20;
// 검색 조건을 기억해 둘 이름 (탭을 닫으면 지워짐)
const FILTER_KEY = 'uffice.contractFilter';
// 보던 쪽 번호를 기억해 둘 이름
const PAGE_KEY = 'uffice.contractPage';

// 잔금 남은 계약만 보기 (기능 unpaidFilter) — 상세에 갔다 와도 그대로 있게 기억
const UNPAID_KEY = 'uffice.unpaidOnly';
export function rememberUnpaidOnly(on) {
  try {
    if (on) {
      sessionStorage.removeItem(FILTER_KEY); // 오늘 할 일에서 올 때 예전 검색 조건이 섞이지 않게
      sessionStorage.setItem(UNPAID_KEY, '1');
    } else sessionStorage.removeItem(UNPAID_KEY);
    sessionStorage.removeItem(`${PAGE_KEY}.main`);
  } catch {
    /* 저장소를 못 쓰는 브라우저는 무시 */
  }
}

// 왼쪽 위 로고 → 메인화면: 기억해 둔 검색조건·쪽 번호를 지워 처음 목록으로
export function resetContractListView() {
  try {
    sessionStorage.removeItem(FILTER_KEY);
    sessionStorage.removeItem(UNPAID_KEY);
    Object.keys(sessionStorage)
      .filter((k) => k.startsWith(`${PAGE_KEY}.`))
      .forEach((k) => sessionStorage.removeItem(k));
  } catch {
    /* 저장소를 못 쓰는 브라우저는 무시 */
  }
}

// 기억해 둔 검색 조건 꺼내기 (없으면 빈 조건)
function loadSavedFilter() {
  try {
    return { ...EMPTY_FILTER, ...JSON.parse(sessionStorage.getItem(FILTER_KEY) || '{}') };
  } catch {
    return EMPTY_FILTER;
  }
}

// 주소에 따라 목록 / 상세 / 작성 화면을 보여줌 (브라우저 뒤로가기로 이전 화면 이동)
export default function ContractPage({ route }) {
  const { can } = useAuth();
  const [engineers, setEngineers] = useState([]);
  // 기사 목록 불러오기 (목록·상세에서 기사 이름 표시용)
  useEffect(() => {
    engineerApi.list().then(setEngineers).catch(() => {});
  }, []);
  const { path, query } = route;

  // 저장: 이전 화면이 상세면 뒤로, 아니면 새 계약 상세로 / 취소: 이전 화면으로
  const closeEditor = (saved) => {
    if (saved && !window.history.state?.canGoBack) navigate(`/contracts/${saved.id}`, { replace: true });
    else goBack('/contracts');
  };

  if (path === '/contracts/new') {
    if (!can('contract.create')) return <NoPermission />;
    const from = query.get('from');
    const category = query.get('category') || '';
    const copy = currentHasFeature('contractCopy') ? query.get('copy') : null; // 계약 복사
    return <ContractEditor key={`new-${from || ''}-${category}-${copy || ''}`} contractId={null} prefillFrom={from} prefillCategory={category} prefillCopy={copy} engineers={engineers} onClose={closeEditor} />;
  }
  const edit = match('/contracts/:id/edit', path);
  if (edit) {
    if (!can('contract.edit')) return <NoPermission />;
    return <ContractEditor key={`edit-${edit.id}`} contractId={Number(edit.id)} autoQuote={query.get('quote') === '1'} engineers={engineers} onClose={closeEditor} />;
  }
  const detail = match('/contracts/:id', path);
  if (detail && /^\d+$/.test(detail.id)) {
    return (
      <ContractDetail
        key={detail.id}
        contractId={Number(detail.id)}
        initialTab={query.get('tab') || undefined}
        focus={query.get('focus') || undefined}
        onBack={() => goBack('/contracts')}
        onEdit={(c, opts) => navigateForward(`/contracts/${c.id}/edit${opts?.quote ? '?quote=1' : ''}`)}
        onNewWork={(c, category) => navigateForward(`/contracts/new?from=${c.id}${category ? `&category=${encodeURIComponent(category)}` : ''}`)}
        onCopy={(c) => navigateForward(`/contracts/new?copy=${c.id}`)}
        onOpenGroup={(id) => navigateForward(`/contracts/${id}`)}
        engineers={engineers}
      />
    );
  }
  const mode = path === '/contracts/trash' ? 'trash' : path === '/contracts/as' ? 'as' : 'main';
  if (mode === 'trash' && !can('contract.delete')) return <NoPermission />;
  if (mode === 'as' && !currentHasFeature('as')) return <NoPermission />;
  return <ContractList key={mode} mode={mode} engineers={engineers} />;
}

// 권한 없음 안내
function NoPermission() {
  return (
    <div className="page-card">
      <p className="no-data">이 화면을 볼 권한이 없습니다.</p>
    </div>
  );
}

// 최근에 받은 계약 목록 (화면을 옮겼다 돌아와도 바로 보여주고, 서버에는 '바뀐 게 있는지'만 물어봄)
//   계정·휴지통·검색조건별로 따로 기억. 새로고침하면 비워짐
const listCache = new Map();
// mode: 'main' 계약관리 / 'as' AS관리 / 'trash' 휴지통
const listKey = (userId, filter, mode) => `${userId}|${mode}|${JSON.stringify(filter)}`;

// 다른 화면(상담홈)에서도 같은 기억을 씀 — 받아 둔 목록을 먼저 쓰고, 서버에는 바뀐 게 있는지만 물어봄
export const cachedContractRows = (userId, filter = EMPTY_FILTER) => listCache.get(listKey(userId, filter, 'main'))?.rows || null;
export async function fetchContractRows(userId, filter = EMPTY_FILTER) {
  const key = listKey(userId, filter, 'main');
  const cached = listCache.get(key);
  const r = await contractApi.listCached({ ...filter, trash: false }, cached?.version || '');
  if (r.unchanged && cached) return cached.rows;
  listCache.set(key, { version: r.version, rows: r.rows, hiddenOld: r.hiddenOld || 0 });
  if (listCache.size > 20) listCache.delete(listCache.keys().next().value);
  return r.rows;
}

// 계약 목록 화면: 검색 · 쪽 넘기기 · 여러 건 선택 처리 · 엑셀
function ContractList({ mode = 'main', engineers }) {
  const trash = mode === 'trash';
  const asMode = mode === 'as';
  const { user, can, handleError } = useAuth();
  const showAmount = can('contract.amount');
  const showTotals = showAmount && can('sales.total'); // 회사 전체 매출 합계는 관리자가 허락한 계정만

  const [savedFilter, setFilter] = useState(loadSavedFilter);
  // 최근 1년만 받기(기능 recentList): [전체 보기]를 누르면 이 화면에서는 전체
  const [allYears, setAllYears] = useState(false);
  // 잔금 남은 계약만 (기능 unpaidFilter): 오래된 미수도 빠지지 않게 전체 기간에서 찾음
  const unpaidOn = mode === 'main' && showAmount && currentHasFeature('unpaidFilter');
  const [unpaid, setUnpaid] = useState(() => unpaidOn && sessionStorage.getItem(UNPAID_KEY) === '1');
  const toggleUnpaid = (on) => {
    setUnpaid(on);
    if (on) sessionStorage.setItem(UNPAID_KEY, '1');
    else sessionStorage.removeItem(UNPAID_KEY);
    setPage(1);
  };
  const filter = useMemo(() => (allYears || unpaid ? { ...savedFilter, allYears: true } : savedFilter), [savedFilter, allYears, unpaid]);
  const cacheKey = listKey(user.id, filter, mode);
  const [hiddenOld, setHiddenOld] = useState(() => listCache.get(cacheKey)?.hiddenOld || 0);
  const [rows, setRows] = useState(() => listCache.get(cacheKey)?.rows || []);
  const [loading, setLoading] = useState(() => !listCache.has(cacheKey));
  // 쪽 번호는 기억해 두어, 상세에서 뒤로 왔을 때 같은 쪽을 보여줌
  const [page, setPageState] = useState(() => Number(sessionStorage.getItem(`${PAGE_KEY}.${mode}`)) || 1);
  // 쪽 바꾸고 기억
  const setPage = (n) => {
    setPageState(n);
    sessionStorage.setItem(`${PAGE_KEY}.${mode}`, String(n));
  };
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [staff, setStaff] = useState([]);
  const [viewId, setViewId] = useState(null);
  const [taxOpen, setTaxOpen] = useState(false); // 고객 현금영수증·세금계산서 요청 (기능 taxRequest)
  const taxWaiting = useMemo(() => rows.filter((r) => r.taxReq && !r.taxReq.endsWith('완료')).length, [rows]);
  const [kakaoTarget, setKakaoTarget] = useState(null);
  const [asOpen, setAsOpen] = useState(false); // AS 접수 창 (선택 AS관리로)
  const [asFilter, setAsFilter] = useState('all'); // AS관리: 전체 / 처리중 / 완료

  const load = useCallback(async () => {
    const cached = listCache.get(cacheKey);
    if (cached) {
      setRows(cached.rows); // 기억해 둔 목록을 먼저 보여주고
      setHiddenOld(cached.hiddenOld || 0);
    } else setLoading(true);
    try {
      const r = await contractApi.listCached({ ...filter, trash, as: asMode }, cached?.version || '');
      if (r.unchanged && cached) return; // 바뀐 게 없으면 그대로 (받는 데이터 거의 없음)
      listCache.set(cacheKey, { version: r.version, rows: r.rows, hiddenOld: r.hiddenOld || 0 });
      setHiddenOld(r.hiddenOld || 0);
      if (listCache.size > 20) listCache.delete(listCache.keys().next().value); // 오래된 검색조건부터 비움
      setRows(r.rows);
    } catch (e) {
      handleError(e);
    } finally {
      setLoading(false);
    }
  }, [filter, trash, asMode, handleError, cacheKey]);

  // 검색 조건이 바뀌면 목록 다시 읽기
  useEffect(() => {
    load();
  }, [load]);

  // 검색 조건이 바뀌면 첫 쪽으로 (처음 열릴 때는 기억한 쪽 유지)
  const firstFilter = useRef(true);
  useEffect(() => {
    setSelectedIds(new Set());
    if (firstFilter.current) {
      firstFilter.current = false;
      return;
    }
    setPage(1);
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // 본인 건만 보는 실장에게는 작성자 필터가 의미 없으므로 숨김
    if (!isOwnScopeOnly(user)) userApi.staffOptions().then(setStaff).catch(() => {});
  }, [user]);

  // 검색 조건 적용하고 기억
  const handleSearch = (next) => {
    setFilter(next);
    sessionStorage.setItem(FILTER_KEY, JSON.stringify(next));
  };

  // AS관리: 처리중(완료 안 된 회차가 있음) / 완료
  const asOpenOf = (c) => (c.asLogs ? c.asLogs.some((l) => !l.doneAt) : !!c.asInfo);
  const shown = useMemo(() => {
    if (asMode && asFilter !== 'all') return rows.filter((c) => asOpenOf(c) === (asFilter === 'open'));
    return unpaid ? rows.filter((c) => !c.amountHidden && calcAmounts(c).balance > 0) : rows;
  }, [rows, asMode, asFilter, unpaid]);
  const summary = useMemo(() => summarize(shown), [shown]);
  const maxPage = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const currentPage = Math.min(page, maxPage); // 기억한 쪽이 범위를 넘으면 마지막 쪽
  const pageRows = shown.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  // 계약 하나 선택·해제
  const toggle = (id) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // 이 쪽 계약 모두 선택·해제
  const toggleAll = (checked) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      pageRows.forEach((r) => (checked ? next.add(r.id) : next.delete(r.id)));
      return next;
    });

  // 선택한 계약들에 한꺼번에 하기 (action: 계약 서비스 함수 이름 — 삭제·복구 등, 한 번 묻고)
  const bulk = async (action, confirmMsg, ...args) => {
    if (!selectedIds.size) {
      alert('선택된 계약이 없습니다.');
      return;
    }
    if (!window.confirm(`${selectedIds.size}건을 ${confirmMsg}`)) return;
    try {
      await contractApi[action]([...selectedIds], ...args);
      await load();
    } catch (e) {
      handleError(e);
    }
  };

  // 지금 목록 엑셀로 내려받기
  const handleExport = () => {
    downloadExcel(
      shown.map((c) => {
        const a = calcAmounts(c);
        const row = {
          번호: c.no,
          브랜드: c.brand,
          구분: c.category,
          접수형태: c.receptionType,
          시공상태: c.status,
          전자계약: c.esign?.status,
          계약일: c.contractDate,
          시공종류: c.workType,
          '시공 등록': c.schedules.map((s) => s.date && `${s.date} ${timeLabel(s)}`.trim()).filter(Boolean).join(', ') || '미정',
          시공담당: c.schedules.map((s) => s.assigneeName).filter(Boolean).join(', ') || '미배정',
          모바일웹: c.schedules.map((s) => s.mobileStatus || '입력 전').join(', '),
          입주예정일: c.moveInDate,
          시공완료일: c.completedDate,
          취소일: c.canceledDate,
          계약자: c.customerName,
          연락처: c.customerPhone,
          연락처2: c.customerPhone2,
          '아파트명/현장': formatAddress(c),
          평수: c.area,
          시공내용: itemsSummary(c),
          취소사유: c.cancelReason,
          작성자: c.ownerName,
        };
        if (showTotals && !c.amountHidden) {
          Object.assign(row, {
            시공총액: a.total,
            할인: a.discount,
            상품권: a.voucher,
            실계약금: a.actual,
            매출취소: a.canceled,
            입금: a.paid,
            환불: a.refund,
            잔액: a.balance,
          });
        }
        return row;
      }),
      '계약목록',
      trash ? '계약관리_휴지통' : asMode ? 'AS관리_목록' : '계약관리_목록',
    );
  };

  // 줄 끝 버튼 (휴지통이면 삭제일)
  const renderActions = (item) =>
    trash ? (
      <span className="sub-text">삭제 {item.deletedAt?.slice(0, 10)}</span>
    ) : (
      <div className="row-actions">
        <button type="button" className="btn-dark-action" onClick={() => setViewId(item.id)}>
          계약서
        </button>
        {can('contract.edit') && !item.readOnly && (
          <button type="button" className="btn-outline-action" onClick={() => navigateForward(`/contracts/${item.id}/edit`)}>
            수정
          </button>
        )}
        {currentHasFeature('alimtalk') && (
          <button type="button" className="btn-kakao-talk sm" onClick={() => setKakaoTarget(item)}>
            알림톡
          </button>
        )}
      </div>
    );

  return (
    <div className="page-card">
      <div className="page-title-row">
        <h2>{trash ? '🗑️ 휴지통' : asMode ? '🔧 AS관리' : '계약관리'}</h2>
        {asMode && (
          <div className="as-filter">
            {[
              ['all', '전체'],
              ['open', '처리중'],
              ['done', '완료'],
            ].map(([k, label]) => (
              <button key={k} type="button" className={asFilter === k ? 'on' : ''} onClick={() => (setAsFilter(k), setPage(1))}>
                {label} {k === 'all' ? rows.length : rows.filter((c) => asOpenOf(c) === (k === 'open')).length}
              </button>
            ))}
          </div>
        )}
        {unpaidOn && (
          <div className="as-filter unpaid">
            <button type="button" className={unpaid ? 'on' : ''} aria-pressed={unpaid} onClick={() => toggleUnpaid(!unpaid)}>
              💰 잔금 남은 계약만{unpaid ? ' ✕' : ''}
            </button>
          </div>
        )}
        {user.role === ROLES.MANAGER && isOwnScopeOnly(user) && <span className="scope-badge">본인 작성 계약만 표시</span>}
      </div>

      <SearchFilter
        filter={savedFilter}
        onSearch={handleSearch}
        staff={staff}
        engineers={engineers}
        actions={
          <>
            {can('excel.export') && (
              <button type="button" className="btn-dark-lg sm" onClick={handleExport}>
                📄 엑셀다운로드
              </button>
            )}
            {!trash && currentHasFeature('taxRequest') && (
              <button type="button" className="btn-dark-lg sm tax-req-btn" onClick={() => setTaxOpen(true)} title="고객이 요청한 현금영수증·세금계산서">
                🧾 영수증·계산서 요청{taxWaiting > 0 && <b> {taxWaiting}</b>}
              </button>
            )}
          </>
        }
      />

      <div className="summary-box">
        <div>
          <span className="summary-label">총 {summary.count}건</span>
          <span className="sub-text">(시공완료 {summary.completed}건 · 취소 {summary.canceled}건)</span>
          {hiddenOld > 0 && (
            <span className="recent-note">
              · 최근 1년만 표시 — 1년 지난 끝난 계약 {hiddenOld}건 숨김{' '}
              <button type="button" className="btn-link" onClick={() => setAllYears(true)}>전체 보기</button>
            </span>
          )}
          {allYears && (
            <span className="recent-note">
              · 전체 기간 표시 <button type="button" className="btn-link" onClick={() => setAllYears(false)}>최근 1년만</button>
            </span>
          )}
        </div>
        {showTotals && (
          <>
            <div>
              <span className="summary-label">실계약금액</span>
              {won(summary.actual)}원 <span className="sub-text">(할인 {won(summary.discount)} · 상품권 {won(summary.voucher)})</span>
            </div>
            <div>
              <span className="summary-label">입금액</span>
              {won(summary.paid)}원{' '}
              <span className="sub-text">
                ({Object.entries(summary.paidBy).map(([k, v]) => `${k} ${won(v)}`).join(' · ') || '-'})
              </span>
            </div>
            <div>
              <span className="summary-label">매출취소총액</span>
              {won(summary.canceledAmount)}원 <span className="sub-text">(취소 건은 합계에서 제외)</span>
            </div>
            <div>
              <span className="summary-label">환불금액</span>
              {won(summary.refund)}원
            </div>
            <div>
              <span className="summary-label">남은금액</span>
              <strong>{won(summary.balance)}원</strong>
            </div>
          </>
        )}
      </div>

      {(can('contract.delete') || can('contract.edit')) && (
        <div className="bulk-bar">
          <span className="sub-text">선택 {selectedIds.size}건</span>
          {!trash && can('contract.edit') && currentHasFeature('as') && (
            <button
              type="button"
              className="btn-outline-action"
              onClick={() => (asMode ? bulk('setAs', 'AS 완료 처리하시겠습니까?', false) : selectedIds.size ? setAsOpen(true) : alert('선택된 계약이 없습니다.'))}
            >
              {asMode ? '선택 AS 완료' : '선택 AS관리로'}
            </button>
          )}
          {!can('contract.delete') ? null : trash ? (
            <>
              <button type="button" className="btn-outline-action" onClick={() => bulk('restore', '복구하시겠습니까?')}>
                복구
              </button>
              <button type="button" className="btn-text-danger" onClick={() => bulk('purge', '영구삭제하시겠습니까? 되돌릴 수 없습니다.')}>
                영구삭제
              </button>
            </>
          ) : (
            <button type="button" className="btn-text-danger" onClick={() => bulk('moveToTrash', '휴지통으로 이동하시겠습니까?')}>
              선택 삭제(휴지통)
            </button>
          )}
        </div>
      )}

      {loading ? (
        <div className="page-loading">불러오는 중...</div>
      ) : (
        <>
          <ContractTable
            contracts={pageRows}
            selectedIds={selectedIds}
            onToggle={toggle}
            onToggleAll={toggleAll}
            showAmount={showAmount}
            renderActions={renderActions}
            onOpen={trash ? undefined : (c) => navigateForward(`/contracts/${c.id}`)}
          />
          <Pagination page={currentPage} total={shown.length} pageSize={PAGE_SIZE} onChange={setPage} />
        </>
      )}

      {taxOpen && <TaxRequestModal onClose={() => setTaxOpen(false)} onOpenContract={(id) => navigateForward(`/contracts/${id}`)} onChanged={load} />}
      {viewId && <ContractViewModal contractId={viewId} onClose={() => setViewId(null)} onChanged={load} />}
      {kakaoTarget && <KakaoModal contract={kakaoTarget} onClose={() => setKakaoTarget(null)} />}
      {asOpen && (
        <AsModal
          title={`선택한 ${selectedIds.size}건`}
          engineers={engineers}
          contract={selectedIds.size === 1 ? rows.find((x) => selectedIds.has(x.id)) : null}
          bulk={selectedIds.size > 1}
          defaultEngineerId={selectedIds.size === 1 ? (() => { const c = rows.find((x) => selectedIds.has(x.id)); return c?.schedules?.[0]?.assignType !== 'team' ? c?.schedules?.[0]?.engineerId : undefined; })() : undefined}
          onClose={() => setAsOpen(false)}
          onSave={async (info) => {
            await sendAs(contractApi, [...selectedIds], info);
            setAsOpen(false);
            setSelectedIds(new Set());
            await load();
          }}
        />
      )}
    </div>
  );
}
