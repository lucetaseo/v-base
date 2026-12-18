// 계약 목록 위 검색 칸 (기간·구분·상태·이름 등)
import React, { useState } from 'react';
import {
  WORK_TYPES,
  BRANDS,
  currentCategories,
  DATE_TYPES,
  ESIGN_STATUS,
  RECEPTION_TYPES,
  SORT_OPTIONS,
  WORK_STATUS,
  hasFeature,
} from '../constants.js';
import { presetRange } from '../utils/date.js';
import { useAuth } from '../auth/AuthContext.jsx';
import AptSearchInput from './AptSearchInput.jsx';

// 아무 조건도 없는 검색 (처음 상태 · [초기화])
export const EMPTY_FILTER = {
  dateType: 'contractDate',
  startDate: '',
  endDate: '',
  aptName: '',
  dong: '',
  ho: '',
  customerName: '',
  phone: '',
  brand: '',
  category: '',
  receptionType: '',
  status: '',
  workType: '',
  esignStatus: '',
  ownerId: '',
  engineerId: '',
  sort: 'contractDate_desc',
};

// 기간 바로 고르기 버튼
const PRESETS = [
  { key: 'today', label: '오늘' },
  { key: 'week', label: '이번주' },
  { key: 'month', label: '이번달' },
  { key: 'lastMonth', label: '지난달' },
  { key: '3months', label: '3개월' },
];

// 텍스트/날짜 입력은 [검색] 시 반영, 드롭다운은 선택 즉시 반영
export default function SearchFilter({ filter, onSearch, staff = [], engineers = [], actions }) {
  const { company } = useAuth();
  const brands = company?.brands?.length ? company.brands : BRANDS; // 업체에 등록된 브랜드
  const [draft, setDraft] = useState(filter);
  // 화면 보기 편하게 (기능 uiTidy): 휴대폰에서는 기간·드롭다운 조건을 [조건 더보기] 안에 접어 둠 (이름·전화 검색만 바로)
  const tidy = hasFeature(company, 'uiTidy');
  const [moreOpen, setMoreOpen] = useState(false);
  const moreCount = ['startDate', 'endDate', 'brand', 'category', 'receptionType', 'status', 'workType', 'esignStatus', 'ownerId', 'engineerId'].filter((k) => filter[k]).length;

  // 입력 칸 값 바꾸기 (아직 검색은 안 함)
  const set = (name, value) => setDraft((prev) => ({ ...prev, [name]: value }));

  // 드롭다운은 고르면 바로 검색
  const applySelect = (name, value) => {
    const next = { ...draft, [name]: value };
    setDraft(next);
    onSearch(next);
  };

  // [검색]: 시작일이 종료일보다 늦으면 막고 검색
  const handleSubmit = (e) => {
    e.preventDefault();
    if (draft.startDate && draft.endDate && draft.startDate > draft.endDate) {
      alert('시작일이 종료일보다 늦습니다.');
      return;
    }
    onSearch(draft);
  };

  // [오늘]·[이번주] 등 → 그 기간으로 바로 검색
  const handlePreset = (key) => {
    const [startDate, endDate] = presetRange(key);
    const next = { ...draft, startDate, endDate };
    setDraft(next);
    onSearch(next);
  };

  // [초기화]: 조건 모두 지우고 다시 검색
  const handleReset = () => {
    setDraft(EMPTY_FILTER);
    onSearch(EMPTY_FILTER);
  };

  // 글자 입력 칸 만들기
  const input = (name, placeholder, className = 'input-search') => (
    <input
      type="text"
      placeholder={placeholder}
      value={draft[name]}
      onChange={(e) => set(name, e.target.value)}
      className={className}
    />
  );

  // 드롭다운 만들기
  const select = (name, placeholder, options) => (
    <select value={draft[name]} onChange={(e) => applySelect(name, e.target.value)} className="input-select">
      {placeholder && <option value="">{placeholder}</option>}
      {options.map((o) =>
        typeof o === 'string' ? (
          <option key={o} value={o}>
            {o}
          </option>
        ) : (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ),
      )}
    </select>
  );

  return (
    <div className={`filter-box ${moreOpen ? 'more-open' : ''}`}>
      <form onSubmit={handleSubmit}>
        <div className="filter-row filter-more">
          <select value={draft.dateType} onChange={(e) => set('dateType', e.target.value)} className="input-select">
            {DATE_TYPES.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
          <input type="date" value={draft.startDate} onChange={(e) => set('startDate', e.target.value)} className="input-date" />
          <span>~</span>
          <input type="date" value={draft.endDate} onChange={(e) => set('endDate', e.target.value)} className="input-date" />
          <div className="preset-group">
            {PRESETS.map((p) => (
              <button key={p.key} type="button" className="btn-preset" onClick={() => handlePreset(p.key)}>
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="filter-row">
          <AptSearchInput value={draft.aptName} onChange={(v) => set('aptName', v)} className="input-search wide" placeholder="아파트명" />
          {input('dong', '동', 'input-search narrow')}
          {input('ho', '호', 'input-search narrow')}
          {input('customerName', '계약자명')}
          {input('phone', '계약자 전화번호', 'input-search wide')}
          <button type="submit" className="btn-search-submit">
            🔍 검색
          </button>
          <button type="button" className="btn-reset" onClick={handleReset}>
            초기화
          </button>
          {tidy && (
            <button type="button" className="btn-filter-more" aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)}>
              조건 더보기{moreCount > 0 ? ` (${moreCount})` : ''} {moreOpen ? '▴' : '▾'}
            </button>
          )}
        </div>

        <div className="filter-row filter-more">
          {select('brand', '브랜드선택', brands)}
          {select('category', '구분', currentCategories())}
          {select('sort', null, SORT_OPTIONS)}
          {select('receptionType', '접수형태', RECEPTION_TYPES)}
          {select('status', '시공상태', WORK_STATUS)}
          {select('workType', '시공종류', WORK_TYPES)}
          {select('esignStatus', '전자계약상태', Object.values(ESIGN_STATUS))}
          {staff.length > 0 && select('ownerId', '작성자선택', staff.map((s) => ({ value: String(s.id), label: s.name })))}
          {select('engineerId', '시공담당(기사)', engineers.map((e) => ({ value: String(e.id), label: `${e.name}(${e.category})` })))}
          <div className="filter-actions">{actions}</div>
        </div>
      </form>
    </div>
  );
}
