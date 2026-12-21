// 통계정보 화면 — 기간별 매출·매입·차액, 월별·구분별·브랜드별 나눠 보기, 시공기사별 통계
import React, { useEffect, useMemo, useState } from 'react';
import { engineers as engineerApi, purchases as purchaseApi, reports } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { DATE_TYPES, categoryOrder, currentHasFeature } from '../constants.js';
import { calcAmounts, firstScheduleDate } from '../utils/contract.js';
import { presetRange, isoToDateKey } from '../utils/date.js';
import { won } from '../utils/format.js';
import { downloadExcel } from '../utils/excel.js';
import { withBase } from '../router.js';

// 나눠 보는 기준 (월별 · 구분별 · 브랜드별 …)
const GROUPS = [
  { key: 'month', label: '월별', fn: null },
  { key: 'category', label: '구분별', fn: (c) => c.category },
  { key: 'brand', label: '브랜드별', fn: (c) => c.brand },
  { key: 'receptionType', label: '접수형태별', fn: (c) => c.receptionType },
  { key: 'owner', label: '작성자별', fn: (c) => c.ownerName || '-' },
  { key: 'engineer', label: '시공기사별' }, // 시공 회차 날짜 기준 (아래 EngineerStats)
];
// 시공기사별 금액 칸 (관리자: '회사 매출 합계 보기' 권한일 때만 서버가 보내줌)
const MONEY = [
  ['total', '총금액'],
  ['discount', '할인'],
  ['deposit', '계약금'],
  ['paid', '입금'],
  ['balance', '잔액'],
];
// 금액 칸들 (표 한 줄)
const moneyCells = (m, cls = '') => MONEY.map(([k]) => <td key={k} className={`text-right nowrap ${k === 'balance' && m?.[k] > 0 ? 'text-red' : ''} ${cls}`}>{m ? won(m[k]) : ''}</td>);
// 금액 칸들 (엑셀 한 줄)
const moneyExcel = (m) => (m ? Object.fromEntries(MONEY.map(([k, label]) => [label, m[k]])) : {});

// 계약의 기준 날짜 (계약일 · 시공일 · 등록일 중 고른 것)
const dateOf = (c, dateType) =>
  dateType === 'scheduleDate'
    ? firstScheduleDate(c)
    : dateType === 'createdAt'
      ? isoToDateKey(c.createdAt)
      : c[dateType] || '';

// 통계 화면
export default function StatsPage() {
  const { can, handleError } = useAuth();
  const showAmount = can('sales.total'); // 매출 금액은 '회사 매출 합계 보기' 권한이 있는 계정만
  const showPurchase = can('purchase.manage') && currentHasFeature('purchases'); // 매입(통계정보 > 매입관리, 업체 기능 purchases)
  const [dateType, setDateType] = useState('contractDate');
  const [range, setRange] = useState(() => presetRange('3months'));
  const [group, setGroup] = useState('month');
  const [rows, setRows] = useState([]);
  const [engRows, setEngRows] = useState([]);
  const [engNames, setEngNames] = useState([]);
  const [engPick, setEngPick] = useState(''); // '' = 전체 기사
  const [ledger, setLedger] = useState([]); // 매입·매출관리에 적은 것 (그 날짜 기준)
  const showSettle = can('sales.total') && currentHasFeature('engineerSettle') && currentHasFeature('statsSettle'); // 기사 정산 비용 (기능 statsSettle)
  const [settleCosts, setSettleCosts] = useState([]); // 정산 완료한 기사 도급비 (정산한 날 기준)
  const buys = ledger.filter((p) => p.kind !== '매출'); // 매입 (쓴 돈)
  const extras = ledger.filter((p) => p.kind === '매출'); // 계약 외 매출 (박람회 현장 판매 등)
  const byEngineer = group === 'engineer';

  // 기사별 보기: 기사 이름 목록 불러오기
  useEffect(() => {
    if (byEngineer && !engNames.length) engineerApi.list().then((l) => setEngNames(l.filter((e) => e.active !== false).map((e) => e.name))).catch(() => {});
  }, [byEngineer]); // eslint-disable-line react-hooks/exhaustive-deps
  const engOptions = [...new Set([...engNames, ...engRows.map((r) => r.name)])].sort((a, b) => a.localeCompare(b));
  const engPicked = engRows.find((r) => r.name === engPick) || (engPick ? { name: engPick, assigned: 0, done: 0, postponed: 0, unable: 0, byCategory: {}, jobs: [] } : null);

  // 기간·기준이 바뀌면 계약(또는 기사별) 통계 다시 읽기
  useEffect(() => {
    if (byEngineer) reports.engineers({ from: range[0], to: range[1] }).then(setEngRows).catch(handleError);
    else reports.contracts({ dateType, from: range[0], to: range[1] }).then(setRows).catch(handleError);
  }, [byEngineer, dateType, range, handleError]);
  // 매입관리를 쓰는 업체: 같은 기간 매입·매출 내역 읽기
  useEffect(() => {
    if (showPurchase && !byEngineer) purchaseApi.list({ from: range[0], to: range[1] }).then(setLedger).catch(handleError);
  }, [showPurchase, byEngineer, range, handleError]);
  // 기사 정산 비용 (기능 statsSettle): 같은 기간 정산 완료 금액
  useEffect(() => {
    if (showSettle && !byEngineer) reports.settleCosts({ from: range[0], to: range[1] }).then(setSettleCosts).catch(handleError);
  }, [showSettle, byEngineer, range, handleError]);
  // 매입은 월별(매입일)·구분별로만 나눌 수 있음 — 그 외에는 위 합계 카드에서만
  const buyKey = group === 'month' ? (p) => p.date.slice(0, 7) : group === 'category' ? (p) => p.category : null;
  const buyCols = showPurchase && !!buyKey;
  const setCols = showSettle && showAmount && !!buyKey; // 기사 정산 칸 (월별·구분별)

  const table = useMemo(() => {
    const g = GROUPS.find((x) => x.key === group);
    if (!g.fn && g.key !== 'month') return [];
    const keyFn = g.fn || ((c) => dateOf(c, dateType).slice(0, 7) || '미정');
    const map = {};
    const rowOf = (k) => (map[k] = map[k] || { key: k, count: 0, done: 0, canceled: 0, actual: 0, paid: 0, balance: 0, purchase: 0, other: 0, settle: 0 });
    if (setCols) settleCosts.forEach((p) => (rowOf(buyKey(p)).settle += p.amount));
    if (buyCols) buys.forEach((p) => (rowOf(buyKey(p)).purchase += p.amount));
    if (buyCols) extras.forEach((p) => (rowOf(buyKey(p)).other += p.amount));
    rows.forEach((c) => {
      const r = rowOf(keyFn(c));
      r.count += 1;
      if (c.status === '시공완료') r.done += 1;
      if (c.status === '취소') {
        r.canceled += 1;
        return;
      }
      const a = calcAmounts(c);
      r.actual += a.actual;
      r.paid += a.paid;
      r.balance += a.balance;
    });
    return Object.values(map).sort((a, b) => a.key.localeCompare(b.key));
  }, [rows, group, dateType, ledger, buyCols, settleCosts, setCols]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = table.reduce(
    (s, r) => ({
      count: s.count + r.count,
      done: s.done + r.done,
      canceled: s.canceled + r.canceled,
      actual: s.actual + r.actual,
      paid: s.paid + r.paid,
      balance: s.balance + r.balance,
      purchase: s.purchase + r.purchase,
      other: s.other + r.other,
      settle: s.settle + r.settle,
    }),
    { count: 0, done: 0, canceled: 0, actual: 0, paid: 0, balance: 0, purchase: 0, other: 0, settle: 0 },
  );
  // 차액 계산
  const gap = (r) => r.actual + r.other - r.purchase - r.settle; // 차액 = 계약 매출 + 기타 매출 − 매입 − 기사 정산(기능 statsSettle)
  const gapCols = (buyCols || setCols) && showAmount; // 차액 칸
  // 위 카드: 기간 전체 매출(취소 제외 실계약금) · 매입 · 차액 (나누는 기준과 상관없이 같음)
  const salesSum = rows.reduce((t, c) => (c.status === '취소' ? t : t + calcAmounts(c).actual), 0);
  const buySum = buys.reduce((t, p) => t + p.amount, 0);
  const extraSum = extras.reduce((t, p) => t + p.amount, 0);
  const settleSum = showSettle ? settleCosts.reduce((t, p) => t + p.amount, 0) : 0;
  const net = salesSum + extraSum - buySum - settleSum;
  const cols = 5 + (showAmount ? 3 : 0) + (buyCols ? 2 : 0) + (setCols ? 1 : 0) + (gapCols ? 1 : 0);
  const maxCount = Math.max(1, ...table.map((r) => r.count));

  return (
    <div className="page-card">
      <h2>통계정보</h2>
      <div className="filter-row">
        {byEngineer ? (
          <>
            <select className="input-select eng-pick" value={engPick} onChange={(e) => setEngPick(e.target.value)} aria-label="시공기사 선택">
              <option value="">전체 기사 보기</option>
              {engOptions.map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
            <span className="stats-basis">시공일(①~④) 기준</span>
          </>
        ) : (
          <select className="input-select" value={dateType} onChange={(e) => setDateType(e.target.value)}>
            {DATE_TYPES.map((d) => <option key={d.value} value={d.value}>{d.label} 기준</option>)}
          </select>
        )}
        <input type="date" className="input-date" value={range[0]} onChange={(e) => setRange([e.target.value, range[1]])} />
        <span>~</span>
        <input type="date" className="input-date" value={range[1]} onChange={(e) => setRange([range[0], e.target.value])} />
        {['month', 'lastMonth', '3months'].map((p) => (
          <button key={p} type="button" className="btn-preset" onClick={() => setRange(presetRange(p))}>
            {{ month: '이번달', lastMonth: '지난달', '3months': '3개월' }[p]}
          </button>
        ))}
        <div className="radio-btn-group" style={{ marginLeft: 12 }}>
          {GROUPS.map((g) => (
            <label key={g.key} className={`radio-tag ${group === g.key ? 'selected' : ''}`}>
              <input type="radio" checked={group === g.key} onChange={() => setGroup(g.key)} />
              {g.label}
            </label>
          ))}
        </div>
        {can('excel.export') && (
          <button
            type="button"
            className="btn-dark-lg sm"
            style={{ marginLeft: 'auto' }}
            onClick={() =>
              byEngineer && engPicked
                ? downloadExcel(
                    engPicked.jobs.map((j) => ({ 시공일: j.date, 번호: j.no, 구분: j.category, 회차: `${j.step}차`, 고객: j.customerName, 현장: j.site, 상태: j.done ? '시공완료' : j.mobileStatus || '미완료', ...moneyExcel(j.money) })),
                    '시공목록',
                    `${engPicked.name}_${range[0]}_${range[1]}`,
                  )
                : byEngineer
                ? downloadExcel(
                    engRows.map((r) => ({
                      시공기사: r.name,
                      배정: r.assigned,
                      시공완료: r.done,
                      ...Object.fromEntries(categoryOrder().map((k) => [`완료_${k}`, r.byCategory[k] || 0])),
                      연기요청: r.postponed,
                      시공불가: r.unable,
                      ...moneyExcel(r.amounts),
                    })),
                    '시공기사별',
                    `시공기사별_${range[0]}_${range[1]}`,
                  )
                : downloadExcel(
                table.map((r) => ({
                  구분: r.key,
                  계약건수: r.count,
                  시공완료: r.done,
                  취소: r.canceled,
                  ...(showAmount ? { 실계약금: r.actual, 입금: r.paid, 잔액: r.balance } : {}),
                  ...(buyCols ? { 기타매출: r.other, 매입: r.purchase } : {}),
                  ...(setCols ? { 기사정산: r.settle } : {}),
                  ...(gapCols ? { 차액: gap(r) } : {}),
                })),
                '통계',
                '통계정보',
              )
            }
          >
            📄 엑셀다운로드
          </button>
        )}
      </div>

      {!byEngineer && (showPurchase || showSettle) && (
        <div className="amount-cards">
          {showAmount && (
            <div className="amount-card">
              <span>계약 매출 (실계약금, 취소 제외)</span>
              <b>{won(salesSum)}원</b>
              <small>{DATE_TYPES.find((d) => d.value === dateType)?.label} 기준</small>
            </div>
          )}
          {showPurchase && (
            <>
              <div className="amount-card">
                <span>기타 매출 (계약 외)</span>
                <b>{won(extraSum)}원</b>
                <small>{extras.length}건</small>
              </div>
              <div className="amount-card">
                <span>매입</span>
                <b>{won(buySum)}원</b>
                <small>{buys.length}건</small>
              </div>
            </>
          )}
          {showSettle && (
            <div className="amount-card">
              <span>기사 정산 (정산 완료)</span>
              <b>{won(settleSum)}원</b>
              <small>{settleCosts.length}건 · 정산한 날 기준</small>
            </div>
          )}
          {showAmount && (
            <div className={`amount-card ${net < 0 ? 'minus' : 'done'}`}>
              <span>차액 ({['계약 매출', showPurchase && '기타 매출'].filter(Boolean).join(' + ')}{showPurchase ? ' − 매입' : ''}{showSettle ? ' − 기사 정산' : ''})</span>
              <b>{won(net)}원</b>
            </div>
          )}
        </div>
      )}

      {byEngineer ? (
        engPicked ? <EngineerDetail r={engPicked} /> : <EngineerStats rows={engRows} onPick={setEngPick} />
      ) : (
      <div className="table-responsive">
        <table className="customer-table">
          <thead>
            <tr>
              <th>{GROUPS.find((g) => g.key === group).label.replace('별', '')}</th>
              <th>계약건수</th>
              <th style={{ width: '25%' }} />
              <th>시공완료</th>
              <th>취소</th>
              {showAmount && (
                <>
                  <th>실계약금(취소제외)</th>
                  <th>입금</th>
                  <th>잔액</th>
                </>
              )}
              {buyCols && <th>기타매출</th>}
              {buyCols && <th>매입</th>}
              {setCols && <th>기사 정산</th>}
              {gapCols && <th>차액</th>}
            </tr>
          </thead>
          <tbody>
            {table.length === 0 && (
              <tr>
                <td colSpan={cols} className="no-data">해당 기간에 데이터가 없습니다.</td>
              </tr>
            )}
            {table.map((r) => (
              <tr key={r.key}>
                <td className="bold-text">{r.key}</td>
                <td>{r.count}</td>
                <td>
                  <div className="bar" style={{ width: `${(r.count / maxCount) * 100}%` }} />
                </td>
                <td>{r.done}</td>
                <td>{r.canceled}</td>
                {showAmount && (
                  <>
                    <td className="text-right">{won(r.actual)}</td>
                    <td className="text-right">{won(r.paid)}</td>
                    <td className="text-right">{won(r.balance)}</td>
                  </>
                )}
                {buyCols && <td className="text-right">{won(r.other)}</td>}
                {buyCols && <td className="text-right">{won(r.purchase)}</td>}
                {setCols && <td className="text-right">{won(r.settle)}</td>}
                {gapCols && <td className={`text-right ${gap(r) < 0 ? 'text-red' : ''}`}>{won(gap(r))}</td>}
              </tr>
            ))}
            {table.length > 0 && (
              <tr className="total-row">
                <td>합계</td>
                <td>{total.count}</td>
                <td />
                <td>{total.done}</td>
                <td>{total.canceled}</td>
                {showAmount && (
                  <>
                    <td className="text-right">{won(total.actual)}</td>
                    <td className="text-right">{won(total.paid)}</td>
                    <td className="text-right">{won(total.balance)}</td>
                  </>
                )}
                {buyCols && <td className="text-right">{won(total.other)}</td>}
                {buyCols && <td className="text-right">{won(total.purchase)}</td>}
                {setCols && <td className="text-right">{won(total.settle)}</td>}
                {gapCols && <td className={`text-right ${gap(total) < 0 ? 'text-red' : ''}`}>{won(gap(total))}</td>}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      )}
    </div>
  );
}

// 시공기사별 전체: 기사마다 배정·완료 건수 + 구분별 완료 (줄을 누르면 그 기사만 보기)
function EngineerStats({ rows: all, onPick }) {
  const sharedRow = all.find((r) => r.shared); // 여러 기사 공동 시공 (금액만)
  const rows = all.filter((r) => !r.shared);
  const cats = categoryOrder().filter((k) => rows.some((r) => r.byCategory[k]));
  const maxDone = Math.max(1, ...rows.map((r) => r.done));
  const sum = rows.reduce((t, r) => ({ assigned: t.assigned + r.assigned, done: t.done + r.done, postponed: t.postponed + r.postponed, unable: t.unable + r.unable }), { assigned: 0, done: 0, postponed: 0, unable: 0 });
  const money = all.some((r) => r.amounts);
  const cols = 6 + cats.length + (money ? MONEY.length : 0);
  const moneySum = money && Object.fromEntries(MONEY.map(([k]) => [k, all.reduce((t, r) => t + (r.amounts?.[k] || 0), 0)])); // 공동 줄 포함 = 회사 전체

  return (
    <div className="table-responsive">
      <p className="sub-text">위에서 시공기사를 고르거나 줄을 누르면 그 기사의 시공 목록이 보입니다. 완료 = 기사가 '시공완료' 보고했거나 계약이 시공완료 상태 (취소 계약 제외).</p>
      <table className="customer-table eng-stats">
        <thead>
          <tr>
            <th>시공기사</th>
            <th>배정</th>
            <th>시공완료</th>
            <th style={{ width: '20%' }} />
            {cats.map((k) => (
              <th key={k}>{k}</th>
            ))}
            <th>연기요청</th>
            <th>시공불가</th>
            {money && MONEY.map(([k, label]) => <th key={k}>{label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={cols} className="no-data">해당 기간에 배정된 시공이 없습니다.</td>
            </tr>
          )}
          {rows.map((r) => (
            <tr key={r.name} className="clickable-row" onClick={() => onPick(r.name)}>
              <td className="bold-text text-left">{r.name}</td>
              <td>{r.assigned}</td>
              <td className="bold-text">{r.done}</td>
              <td>
                <div className="bar" style={{ width: `${(r.done / maxDone) * 100}%` }} />
              </td>
              {cats.map((k) => (
                <td key={k}>{r.byCategory[k] || '-'}</td>
              ))}
              <td>{r.postponed || '-'}</td>
              <td>{r.unable || '-'}</td>
              {money && moneyCells(r.amounts)}
            </tr>
          ))}
          {sharedRow && (
            <tr className="clickable-row shared-row" onClick={() => onPick(sharedRow.name)} title="1차·2차 담당이 다른 계약 — 금액은 여기에 한 번만">
              <td className="bold-text text-left">
                {sharedRow.name}
                <div className="sub-text">회차별 담당이 다른 계약 {sharedRow.assigned}건</div>
              </td>
              <td colSpan={5 + cats.length} className="sub-text">
                건수는 각 기사 줄에 포함, 금액만 여기로 따로 모음
              </td>
              {moneyCells(sharedRow.amounts)}
            </tr>
          )}
          {rows.length > 0 && (
            <tr className="total-row">
              <td>합계</td>
              <td>{sum.assigned}</td>
              <td>{sum.done}</td>
              <td />
              {cats.map((k) => (
                <td key={k}>{rows.reduce((t, r) => t + (r.byCategory[k] || 0), 0)}</td>
              ))}
              <td>{sum.postponed}</td>
              <td>{sum.unable}</td>
              {money && moneyCells(moneySum)}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// 선택한 기사 한 명: 요약 + 시공 목록 (완료만 보기 가능)
function EngineerDetail({ r }) {
  const [doneOnly, setDoneOnly] = useState(false);
  const jobs = doneOnly ? r.jobs.filter((j) => j.done) : r.jobs;
  const cats = categoryOrder().filter((k) => r.byCategory[k]);
  const money = !!r.amounts;
  const shown = money && (doneOnly ? r.doneAmounts : r.amounts);
  return (
    <>
      <div className="amount-cards eng-summary">
        <div className="amount-card">
          <span>{r.shared ? '계약' : '배정'}</span>
          <b>{r.assigned}건</b>
          <small>{r.shared ? '회차별 담당 기사가 다른 계약' : r.name}</small>
        </div>
        <div className="amount-card done">
          <span>시공완료</span>
          <b>{r.done}건</b>
          <small>{cats.map((k) => `${k} ${r.byCategory[k]}`).join(' · ') || '완료 없음'}</small>
        </div>
        <div className={`amount-card ${r.postponed + r.unable ? 'due' : ''}`}>
          <span>연기요청 · 시공불가</span>
          <b>{r.postponed} · {r.unable}</b>
          <small>미완료 {r.assigned - r.done}건</small>
        </div>
      </div>
      {money && (
        <div className="amount-cards eng-summary money">
          {MONEY.map(([k, label]) => (
            <div key={k} className={`amount-card ${k === 'balance' && shown[k] > 0 ? 'due' : ''}`}>
              <span>{label}{doneOnly ? ' (시공완료분)' : ''}</span>
              <b>{won(shown[k])}원</b>
            </div>
          ))}
        </div>
      )}
      <label className="eng-done-only">
        <input type="checkbox" checked={doneOnly} onChange={(e) => setDoneOnly(e.target.checked)} /> 시공완료만 보기
      </label>
      <div className="table-responsive">
        <table className="customer-table eng-jobs">
          <thead>
            <tr>
              <th>시공일</th>
              <th>번호</th>
              <th>구분</th>
              <th>회차</th>
              <th>고객</th>
              <th>현장</th>
              <th>상태</th>
              {r.shared && <th>담당 기사</th>}
              {money && MONEY.map(([k, label]) => <th key={k}>{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {jobs.length === 0 && (
              <tr>
                <td colSpan={7 + (r.shared ? 1 : 0) + (money ? MONEY.length : 0)} className="no-data">해당 기간에 시공이 없습니다.</td>
              </tr>
            )}
            {jobs.map((j) => (
              <tr key={`${j.contractId}-${j.step}`}>
                <td className="nowrap">{j.date}</td>
                <td>
                  <a href={withBase(`/contracts/${j.contractId}`)} target="_blank" rel="noreferrer">{j.no ?? '-'}</a>
                </td>
                <td className="nowrap">{j.category}{j.workType && j.workType !== '시공' ? ` · ${j.workType}` : ''}</td>
                <td>{j.step}차</td>
                <td className="nowrap">{j.customerName}</td>
                <td className="text-left">{j.site}</td>
                <td className={`nowrap ${j.done ? 'text-done' : j.mobileStatus ? 'text-red' : 'sub-text'}`}>{j.done ? '시공완료' : j.mobileStatus || '미완료'}</td>
                {r.shared && <td className="nowrap">{j.engineers.join(' · ')}</td>}
                {money &&
                  (j.money ? (
                    moneyCells(j.money)
                  ) : (
                    <td colSpan={MONEY.length} className="sub-text">
                      {j.sharedWith ? `공동 시공(${j.sharedWith.join('·')}) — 금액은 '여러 기사 공동 시공'에 따로 집계` : '같은 계약 (금액은 위 회차에 포함)'}
                    </td>
                  ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
