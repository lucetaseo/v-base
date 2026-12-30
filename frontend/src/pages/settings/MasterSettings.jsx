// 설정 > 기초코드 화면들 — 기사 · 팀 · 상품 · 아파트 · 일정 설정
//   공통 틀 MasterPage(목록·검색·등록/수정 창) 위에 화면마다 칸만 다르게
import React, { useCallback, useEffect, useState } from 'react';
import { drawingInfo, apartments, engineers, products, scheduleSettings, teams } from '../../api/index.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import { DrawingIcon, ICONS, pickTypes } from '../../components/DrawingEditor.jsx';
import { guessIcon } from '../../utils/drawingGuess.js';
import { iconImages, setIconImages } from '../../utils/drawingSymbols.js';
import { iconFileToImage, useIconImage } from '../../utils/iconImages.js';
import ProductIconModal from '../../components/ProductIconModal.jsx';
import { currentHasFeature, currentWorkCategories, PRODUCT_KINDS, teamColor, exampleText, scheduleSettingsOf } from '../../constants.js';
import { formatPhone, won } from '../../utils/format.js';
import Pagination from '../../components/Pagination.jsx';
import MoneyInput from '../../components/MoneyInput.jsx';
import { backdrop } from '../../utils/backdrop.js';
import { goBack, match, navigate, navigateForward } from '../../router.js';
import { REGIONS, SIDO_LIST } from '../../utils/regions.js';
import EngineerForm from './EngineerForm.jsx';
import InviteModal from '../../components/InviteModal.jsx';
import { resetAptCache } from '../../components/AptSearchInput.jsx';
import { compressImage } from '../../utils/image.js';
import { AptTypesModal, aptTypeSummary } from '../../components/AptTypePlans.jsx';

// 한 쪽에 보일 줄 수
const PAGE_SIZE = 20;

// ------------------------------------------------------------
// 설정 > 기초코드 공통 화면 (목록 + 검색 + 등록/수정 모달)
//   columns: [{ key, label, render?, className? }]
//   fields:  [{ key, label, type: text|select|textarea|number|checkbox|tel, options?, required? }]
//   filters: [{ key, placeholder, options }]  → 드롭다운 필터
// ------------------------------------------------------------
//   onAdd/onEdit: 주면 팝업 대신 별도 화면으로 이동 (기사관리)
//   pagePath: 주면 등록/수정을 별도 화면(pagePath/new, pagePath/번호)으로 (상품·아파트)
//   fields type 추가: radio(options), custom(render(form, setField, rows)), textarea(rows), checkbox(note)
//   extraActions(reload): 목록 위에 추가 버튼, onChanged: 저장/삭제 후 호출
function MasterPage({ title, notices, api, columns, fields, filters = [], searchKeys, emptyForm, removeConfirm, onAdd, onEdit, pagePath, path = '', formTitle, extraActions, onChanged }) {
  const { handleError } = useAuth();
  const [rows, setRows] = useState([]);
  const [query, setQuery] = useState('');
  const [applied, setApplied] = useState('');
  const [filterValues, setFilterValues] = useState({});
  const [page, setPage] = useState(1);
  const [form, setForm] = useState(null);

  const [loaded, setLoaded] = useState(false);
  const load = useCallback(
    () =>
      api
        .list({ includeInactive: true })
        .then((r) => {
          setRows(r);
          setLoaded(true);
          onChanged?.();
        })
        .catch(handleError),
    [api, handleError],
  );
  // 처음 열 때 목록 불러오기
  useEffect(() => {
    load();
  }, [load]);

  // 별도 화면 등록/수정: /settings/products/new, /settings/products/12
  const pageId = pagePath ? (match(`${pagePath}/new`, path) ? 'new' : match(`${pagePath}/:id`, path)?.id) : null;
  // 시공팀 목록 (기사 목록의 팀 이름 표시용)
  useEffect(() => {
    if (!pageId) return setForm(null);
    if (pageId === 'new') return setForm({ ...emptyForm });
    if (!loaded) return;
    const row = rows.find((r) => r.id === Number(pageId));
    if (row) setForm({ ...row });
    else navigate(pagePath, { replace: true });
  }, [pageId, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  // [등록]: 별도 화면 또는 창 열기
  const openAdd = () => (pagePath ? navigateForward(`${pagePath}/new`) : onAdd ? onAdd() : setForm({ ...emptyForm }));
  // 줄을 눌러 수정: 별도 화면 또는 창 열기
  const openEdit = (r) => (pagePath ? navigateForward(`${pagePath}/${r.id}`) : onEdit ? onEdit(r) : setForm({ ...r }));
  // 창 닫기 (별도 화면이면 목록으로)
  const closeForm = () => (pagePath ? goBack(pagePath) : setForm(null));

  // 번호: 업체 안에서 등록 순서대로 1, 2, 3 … (목록은 최신 번호가 위)
  const seq = new Map([...rows].sort((a, b) => a.id - b.id).map((r, i) => [r.id, i + 1]));
  const filtered = [...rows].sort((a, b) => b.id - a.id).filter(
    (r) =>
      (!applied || searchKeys.some((k) => String(r[k] ?? '').includes(applied))) &&
      filters.every((f) => !filterValues[f.key] || (f.match ? f.match(r, filterValues[f.key]) : String(r[f.key]) === filterValues[f.key])),
  );
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // [저장]: 새로 등록 또는 수정 → 목록 다시 읽기
  const save = async (e) => {
    e.preventDefault();
    try {
      await api.save(form);
      load();
      closeForm();
    } catch (err) {
      handleError(err);
    }
  };

  // 줄 지우기 (한 번 묻고)
  const remove = async (row) => {
    if (!window.confirm(removeConfirm ? removeConfirm(row) : `[${row.name}] 을(를) 삭제하시겠습니까?`)) return;
    try {
      await api.remove(row.id);
      load();
    } catch (err) {
      handleError(err);
    }
  };

  // 입력 칸 바꾸기
  const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  // 칸 종류(글·선택·체크 등)에 맞는 입력 칸 그리기
  const renderField = (f) => {
    const value = form[f.key] ?? '';
    switch (f.type) {
      case 'select':
        return (
          <select className="input-text" value={value} onChange={(e) => setField(f.key, e.target.value)}>
            {f.options.map((o) => (
              <option key={o.value ?? o} value={o.value ?? o}>
                {o.label ?? o}
              </option>
            ))}
          </select>
        );
      case 'textarea':
        return <textarea className="input-text full" rows={f.rows || 3} value={value} onChange={(e) => setField(f.key, e.target.value)} />;
      case 'radio':
        return (
          <div className="radio-row">
            {f.options.map((o) => (
              <label key={o} className="radio-item">
                <input type="radio" checked={value === o} onChange={() => setField(f.key, o)} /> {o}
              </label>
            ))}
          </div>
        );
      case 'custom':
        return f.render(form, setField, rows);
      case 'checkbox':
        return (
          <label className="radio-item">
            <input type="checkbox" checked={f.offByDefault ? !!value : value !== false} onChange={(e) => setField(f.key, e.target.checked)} /> {f.checkLabel}
            {f.note && <span className="field-note"> ⓘ {f.note}</span>}
          </label>
        );
      case 'password':
        return (
          <input
            type="password"
            className="input-text"
            value={value}
            autoComplete="new-password"
            placeholder={form.id && form.hasPassword ? '변경할 때만 입력' : ''}
            onChange={(e) => setField(f.key, e.target.value)}
          />
        );
      case 'money':
        return <MoneyInput value={value ?? ''} onChange={(v) => setField(f.key, v)} />;
      case 'tel':
        return <input type="tel" className="input-text" value={value} onChange={(e) => setField(f.key, formatPhone(e.target.value))} placeholder="010-0000-0000" required={f.required} />;
      default:
        return (
          <input
            type={f.type || 'text'}
            className={`input-text ${f.wide ? 'full' : ''}`}
            value={value}
            min={f.type === 'number' ? 0 : undefined}
            onChange={(e) => setField(f.key, e.target.value)}
            required={f.required}
          />
        );
    }
  };

  const formBody = form && (
    <form onSubmit={save} className="reg-table-form">
      <table className="form-grid-table master-form">
        <tbody>
          {fields.map((f) => (
            <tr key={f.key}>
              <td className="label-col">
                {f.label}
                {f.required && <span className="star">*</span>}
              </td>
              <td className="input-col">
                {renderField(f)}
                {f.help && <div className="sub-text">{f.help}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="form-bottom-btns">
        <button type="submit" className="btn-dark-lg sm">{pagePath ? '확인' : '저장'}</button>
        <button type="button" className="btn-dark-lg sm cancel" onClick={closeForm}>{pagePath ? '목록' : '취소'}</button>
      </div>
    </form>
  );

  if (pageId) {
    return (
      <div className="page-card">
        <h3 className="section-title">&gt; {formTitle || title} {pageId === 'new' ? '등록' : '수정'}</h3>
        {formBody || <div className="page-loading">불러오는 중...</div>}
      </div>
    );
  }

  return (
    <div className="page-card">
      <div className="page-header">
        <h2>{title}</h2>
        <ul className="notice-list">
          {notices.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </div>

      <div className="customer-action-bar">
        {filters.map((f) => (
          <select
            key={f.key}
            className="input-select"
            value={filterValues[f.key] || ''}
            onChange={(e) => {
              setFilterValues({ ...filterValues, [f.key]: e.target.value });
              setPage(1);
            }}
          >
            <option value="">{f.placeholder}</option>
            {f.options.map((o) => (
              <option key={o} value={o}>{o}</option>
            ))}
          </select>
        ))}
        <form
          className="search-box"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(query.trim());
            setPage(1);
          }}
        >
          <input className="customer-search-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="검색어" />
          <button type="submit" className="btn-search-icon">🔍</button>
        </form>
        <button type="button" className="btn-add-customer" onClick={openAdd}>
          + 등록하기
        </button>
        {extraActions?.(load)}
        <span className="sub-text" style={{ marginLeft: 'auto', alignSelf: 'center' }}>총 {filtered.length}건</span>
      </div>

      <div className="table-responsive">
        <table className="customer-table master-list">
          <thead>
            <tr>
              <th>번호</th>
              {columns.map((c) => (
                <th key={c.key}>{c.label}</th>
              ))}
              <th>관리</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.length === 0 && (
              <tr>
                <td colSpan={columns.length + 2} className="no-data">등록된 항목이 없습니다.</td>
              </tr>
            )}
            {pageRows.map((r) => (
              <tr
                key={r.id}
                className={`${r.active === false || r.visible === false ? 'inactive-row' : ''} ${onEdit || pagePath ? 'clickable-row' : ''}`}
                onClick={onEdit || pagePath ? (e) => !e.target.closest('button') && openEdit(r) : undefined}
              >
                <td>{seq.get(r.id)}</td>
                {columns.map((c) => (
                  <td key={c.key} className={c.className || ''}>
                    {c.render ? c.render(r) : r[c.key] || '-'}
                  </td>
                ))}
                <td>
                  <div className="table-action-btns">
                    <button type="button" className="btn-edit-icon" title="수정" onClick={() => openEdit(r)}>✏️</button>
                    <button type="button" className="btn-delete-icon" title="삭제" onClick={() => remove(r)}>🗑️</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination page={page} total={filtered.length} pageSize={PAGE_SIZE} onChange={setPage} />

      {form && !pagePath && (
        <div className="modal-overlay" {...backdrop(() => setForm(null))}>
          <div className="customer-reg-modal" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-top-bar">
              <h3>&gt; {title} {form.id ? '수정' : '등록'}</h3>
              <button type="button" className="modal-close-x" onClick={() => setForm(null)}>&times;</button>
            </div>
            {formBody}
          </div>
        </div>
      )}
    </div>
  );
}

// 설정 > 기사관리
export function EngineerSettings({ path = '' }) {
  const [crewTeams, setCrewTeams] = useState([]);
  const { company, handleError } = useAuth();
  const [invite, setInvite] = useState(null); // 초대 링크 창 (기능 easyLogin)
  const [tick, setTick] = useState(0); // 초대 뒤 목록 다시 불러오기 ('초대 보냄' 표시)
  const easy = currentHasFeature('easyLogin');
  // [🔗 초대]: 기사님께 보낼 링크 만들기 (예전 링크는 못 씀)
  const openInvite = async (r) => {
    if (r.hasPassword && !window.confirm(`${r.name} 기사님은 이미 비밀번호가 있습니다. 새 초대 링크로 비밀번호를 다시 정하게 할까요? (비밀번호를 잊었을 때)`)) return;
    try {
      setInvite(await engineers.invite(r.id));
    } catch (e) {
      handleError(e);
    }
  };
  // 저장된 사진 불러오기
  useEffect(() => {
    teams.list().then((t) => setCrewTeams(t.filter((x) => x.kind === '시공팀'))).catch(() => {});
  }, []);
  // /settings/engineers/new, /settings/engineers/:id → 기사 등록/수정 화면
  if (match('/settings/engineers/new', path)) return <EngineerForm />;
  const edit = match('/settings/engineers/:id', path);
  if (edit) return <EngineerForm key={edit.id} engineerId={edit.id} />;

  // 팀 번호 → 이름
  const teamName = (id) => crewTeams.find((t) => t.id === id)?.name || '-';
  return (
    <>
    <MasterPage
      key={tick}
      title="기사 관리"
      notices={[
        '시공을 진행하는 기사 정보를 등록하는 페이지입니다. 계약 등록/일정관리에서 기사를 배정할 때 사용됩니다.',
        easy
          ? "기사님께 [🔗 초대] 링크를 보내면 기사님이 직접 비밀번호를 정하고 '기사모바일'(내 일정·시공 보고·휴무)을 바로 씁니다. 비밀번호를 잊었을 때도 [🔗 다시 초대]."
          : "아이디와 비밀번호를 등록하면 기사가 같은 로그인 화면에서 '기사모바일'(내 일정 확인, 시공상태 보고, 휴무 설정)을 사용할 수 있습니다.",
        '기사를 누르면 정보 수정과 휴무일 관리(달력)를 할 수 있습니다. 주소는 시공 현장과의 거리 확인에 사용됩니다.',
        '계약에 배정된 적이 있는 기사는 삭제 시 기록 보존을 위해 “미사용” 처리됩니다.',
      ]}
      api={engineers}
      searchKeys={['name', 'phone', 'region', 'serviceArea', 'specialty', 'loginId', 'address']}
      filters={[{ key: 'category', placeholder: '담당시공', options: currentWorkCategories(), match: (r, v) => (r.categories || []).includes(v) }]}
      removeConfirm={(r) => `[${r.name}] 기사를 삭제하시겠습니까?\n(배정 이력이 있으면 미사용 처리됩니다)`}
      onAdd={() => navigateForward('/settings/engineers/new')}
      onEdit={(r) => navigateForward(`/settings/engineers/${r.id}`)}
      columns={[
        { key: 'name', label: '이름', className: 'text-left bold-text' },
        { key: 'category', label: '담당시공' },
        { key: 'teamId', label: '소속팀', render: (r) => (r.teamId ? teamName(r.teamId) : '-') },
        { key: 'loginId', label: '아이디' },
        {
          key: 'hasPassword',
          label: '모바일 로그인',
          render: (r) => (
            <>
              {r.loginId && r.hasPassword ? '가능' : r.invitedAt ? <span className="invite-badge">초대 보냄</span> : <span className="sub-text">미설정</span>}
              {easy && r.active !== false && (
                <button type="button" className="btn-link" onClick={(e) => { e.stopPropagation(); openInvite(r); }}>
                  🔗 {r.hasPassword ? '다시 초대' : '초대'}
                </button>
              )}
            </>
          ),
        },
        { key: 'phone', label: '연락처' },
        { key: 'address', label: '주소', className: 'text-left', render: (r) => [r.address, r.addressDetail].filter(Boolean).join(' ') || '-' },
        { key: 'specialty', label: '지역 · 전문 분야', className: 'text-left', render: (r) => [r.serviceArea || r.region, r.specialty].filter(Boolean).join(' / ') || '-' },
        { key: 'active', label: '사용', render: (r) => (r.active === false ? <span className="text-red">미사용</span> : '사용') },
      ]}
      fields={[]}
    />
    {invite && (
      <InviteModal
        invite={invite}
        companyName={company?.name}
        onClose={() => {
          setInvite(null);
          setTick((t) => t + 1);
        }}
      />
    )}
    </>
  );
}

// 설정 > 팀 관리 (부서 · 시공팀)
export function TeamSettings() {
  const { handleError } = useAuth();
  return (
    <MasterPage
      title="팀 관리"
      notices={[
        '부서(상담팀/박람회팀 등)와 시공팀(예: 목수팀·전선팀·조명팀)을 관리합니다.',
        '부서는 사용자관리에서 직원에게, 시공팀은 기사관리에서 기사에게 지정하며 계약서의 [팀배정]에 사용됩니다.',
      ]}
      api={teams}
      searchKeys={['name', 'description']}
      emptyForm={{ name: '', kind: '부서', description: '' }}
      extraActions={(reload) => (
        <button
          type="button"
          className="btn-add-customer outline"
          title="조명업체용 시공팀 예시: 목수팀·전선팀·조명팀 (이미 있는 팀은 건너뜀)"
          onClick={async () => {
            try {
              const r = await teams.addLightingTeams();
              alert(r.added.length ? `${r.added.join(', ')}을(를) 시공팀으로 추가했습니다.` : '목수팀·전선팀·조명팀이 이미 모두 있습니다.');
              reload();
            } catch (e) {
              handleError(e);
            }
          }}
        >
          + 목수팀·전선팀·조명팀 넣기
        </button>
      )}
      removeConfirm={(r) => `[${r.name}] 팀을 삭제하시겠습니까?\n소속된 사용자는 '팀 없음'으로 변경됩니다.`}
      columns={[
        { key: 'name', label: '팀명', className: 'bold-text' },
        { key: 'kind', label: '종류' },
        { key: 'description', label: '설명', className: 'text-left' },
        ...(currentHasFeature('scheduleTeamColor') ? [{ key: 'color', label: '달력 색', render: (r) => (r.kind === '시공팀' ? <span className="team-dot" style={{ background: teamColor(r) }} /> : '-') }] : []),
      ]}
      fields={[
        { key: 'name', label: '팀명', required: true },
        { key: 'kind', label: '종류', type: 'select', options: ['부서', '시공팀'], help: "시공팀은 계약서 '팀배정'과 기사 소속팀에 사용됩니다." },
        { key: 'description', label: '설명', wide: true },
        ...(currentHasFeature('scheduleTeamColor')
          ? [
              {
                key: 'color',
                label: '달력 색',
                type: 'custom',
                render: (form, setField) => (
                  <span className="team-color-field">
                    <input type="color" value={form.color || teamColor(form.id ? form : null)} onChange={(e) => setField('color', e.target.value)} />
                    {form.color ? (
                      <button type="button" className="btn-link" onClick={() => setField('color', '')}>
                        자동 색으로
                      </button>
                    ) : (
                      <span className="sub-text">자동 (고르면 일정 달력에 이 색)</span>
                    )}
                  </span>
                ),
              },
            ]
          : []),
      ]}
    />
  );
}


// 설정 > 상품관리
export function ProductSettings({ path = '' }) {
  const WORK_CATEGORIES = currentWorkCategories(); // 업체 구분 (운영자가 정한 순서)
  const productInfo = currentHasFeature('drawings') && currentHasFeature('customerDrawings'); // 고객 도면 제품 설명 (사양·사진)
  const [iconModal, setIconModal] = useState(null); // 아이콘 한 번에 바꾸기 창: 닫은 뒤 목록을 다시 읽을 함수
  return (
    <>
    {iconModal && <ProductIconModal onClose={() => setIconModal(null)} onSaved={iconModal.reload} />}
    <MasterPage
      extraActions={currentHasFeature('productIconBulk') ? (reload) => <button type="button" className="btn-dark-sm" onClick={() => setIconModal({ reload })}>🎨 아이콘 한 번에</button> : undefined}
      title="상품관리"
      formTitle="상품"
      pagePath="/settings/products"
      path={path}
      notices={[
        '계약서 등록 시 사용되는 상품코드 관리 페이지입니다.',
        '상품을 미리 등록해 두면 계약 등록 시 [시공선택]의 패키지 · 추가시공품목 칸에서 골라 시공내용과 금액이 자동 입력됩니다.',
        '사용하지 않는 상품은 비활성화 하세요. 비활성화 하시면 계약서 작성 시 상품리스트에 표시되지 않습니다.',
      ]}
      api={products}
      searchKeys={['name', 'detail', 'freeDetail']}
      filters={[
        { key: 'category', placeholder: '시공 구분', options: WORK_CATEGORIES },
        { key: 'kind', placeholder: '상품 종류', options: PRODUCT_KINDS },
      ]}
      emptyForm={{ name: '', kind: PRODUCT_KINDS[0], category: WORK_CATEGORIES[0], detail: '', freeDetail: '', price: '', contractPrice: '', drawingIcon: '', drawingColor: '', warranty: '', spec: '', special: false, visible: true }}
      columns={[
        { key: 'name', label: '상품명', className: 'text-left' },
        { key: 'kind', label: '상품 종류' },
        { key: 'category', label: '시공 구분' },
        { key: 'detail', label: '상세품목', className: 'text-left' },
        { key: 'price', label: '금액', className: 'text-right', render: (r) => won(r.price) },
        ...(currentHasFeature('drawingIconColors')
          ? [{ key: 'drawingIcon', label: '아이콘', render: (r) => <DrawingIcon iconKey={`p${r.id}`} type={r.drawingIcon || guessIcon(r.name, r.detail)} style={{ position: 'static', transform: 'none', pointerEvents: 'none', ...(r.drawingColor ? { background: r.drawingColor } : {}) }} /> }]
          : []),
        ...(currentHasFeature('engineerSettle') ? [{ key: 'contractPrice', label: '도급가', className: 'text-right', render: (r) => (r.contractPrice ? won(r.contractPrice) : <span className="sub-text">미입력</span>) }] : []),
        ...(currentHasFeature('paintContract') ? [{ key: 'warranty', label: '품질보증', render: (r) => r.warranty || '-' }] : []),
        ...(productInfo ? [{ key: 'hasPhoto', label: '제품 사진', render: (r) => (r.hasPhoto ? '있음' : '-') }] : []),
        ...(currentHasFeature('materialCalendar') ? [{ key: 'special', label: '특이 자재', render: (r) => (r.special ? '📦 특이' : '-') }] : []),
        { key: 'visible', label: '활성화', render: (r) => (r.visible === false ? <span className="text-red">비활성</span> : '활성') },
      ]}
      fields={[
        { key: 'name', label: '상품명', required: true },
        { key: 'kind', label: '상품 종류', type: 'radio', options: PRODUCT_KINDS.slice(0, 2), help: '계약 등록 [시공선택]에서 패키지 칸 / 추가시공품목 칸 중 어디에 나올지 정합니다.' },
        { key: 'category', label: '시공 구분', type: 'radio', options: WORK_CATEGORIES, help: `계약 등록의 시공 구분(${exampleText('categories')}…)과 같습니다. 패키지·추가시공품목 모두 같은 시공 구분일 때만 보입니다.` },
        { key: 'detail', label: '상세품목', type: 'textarea', rows: 10 },
        { key: 'freeDetail', label: '무료시공내역', type: 'textarea', rows: 10 },
        { key: 'price', label: '금액', type: 'money', help: '계약 등록 [시공선택]에서 이 상품을 고르면 이 금액이 단가로 들어갑니다.' },
        ...(currentHasFeature('drawingIconColors')
          ? [
              {
                key: 'drawingIcon',
                label: '도면 아이콘',
                type: 'select',
                options: [{ value: '', label: currentHasFeature('drawingIconSmart') ? '자동 (상품 분류·이름으로 짐작)' : '자동 (상품명으로 짐작)' }, ...pickTypes().map((value) => ({ value, label: ICONS[value].label }))],
                help: '시공 도면에서 이 상품을 [계약 품목] 버튼으로 놓을 때 쓰는 아이콘입니다.',
              },
              ...(currentHasFeature('productIconImage') ? [{ key: 'iconImage', label: '이 상품만의 아이콘 이미지', type: 'custom', render: (form) => <ProductIconField id={form.id} />, help: '올리면 도면에서 이 상품 아이콘이 이 이미지로 보입니다 (사무실 · 기사 · 고객). 비우면 위에서 고른 아이콘으로 보입니다.' }] : []),
              {
                key: 'drawingColor',
                label: '도면 아이콘 색',
                type: 'custom',
                render: (form, setField) => (
                  <span className="team-color-field">
                    <input type="color" value={form.drawingColor || ICONS[form.drawingIcon || guessIcon(form.name, form.detail)]?.color || '#94a3b8'} onChange={(e) => setField('drawingColor', e.target.value)} />
                    {['#ef4444', '#2563eb', '#16a34a', '#9333ea'].map((c) => (
                      <button key={c} type="button" className="team-color-swatch" style={{ background: c }} onClick={() => setField('drawingColor', c)} title={c === '#ef4444' ? '빨강 (예: 세트 상품)' : '색'} />
                    ))}
                    {form.drawingColor ? (
                      <button type="button" className="btn-link" onClick={() => setField('drawingColor', '')}>
                        기본 색으로
                      </button>
                    ) : (
                      <span className="sub-text">기본 색 (아이콘 종류 색)</span>
                    )}
                  </span>
                ),
              },
            ]
          : []),
        ...(currentHasFeature('engineerSettle') ? [{ key: 'contractPrice', label: '도급가', type: 'money', help: '기사에게 주는 금액 (1개당). 기사가 이 품목 완료 사진을 올리면 도급가 × 수량이 그 기사 정산에 들어갑니다.' }] : []),
        ...(currentHasFeature('paintContract') ? [{ key: 'warranty', label: '품질보증', help: 'A/S 기간 (예: 10년). 탄성·페인트 계약서의 품질보증 칸에 들어갑니다.' }] : []),
        ...(productInfo
          ? [
              { key: 'spec', label: '제품 사양', type: 'textarea', rows: 4, help: '고객 확인 페이지의 시공 도면에서 이 제품 아이콘을 누르면 보입니다. (예: 3인치 LED 6W, 색온도 4000K, 화이트)' },
              { key: 'photo', label: '제품 사진', type: 'custom', render: (form) => <ProductPhotoField id={form.id} /> },
            ]
          : []),
        ...(currentHasFeature('materialCalendar')
          ? [{ key: 'special', label: '특이 자재', type: 'checkbox', offByDefault: true, checkLabel: '특이 자재 (실링팬·식탁등 등)', note: '체크하면 이 상품이 든 계약이 자재요청 › 특이 자재 달력에 시공일 기준으로 뜨고, 자재 담당이 발송 여부를 체크합니다.' }]
          : []),
        { key: 'visible', label: '활성화', type: 'checkbox', checkLabel: '활성화', note: '사용하지 않는 상품은 비활성화 하세요. 비활성화 하시면 계약서 작성 시 상품리스트에 표시되지 않습니다.' },
      ]}
    />
    </>
  );
}

// 이 상품만의 도면 아이콘 이미지 (기능 productIconImage) — 고르면 바로 저장
function ProductIconField({ id }) {
  const image = useIconImage('', `p${id}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!id) return <span className="field-note">ⓘ 상품을 먼저 저장한 뒤 [수정]에서 이미지를 올릴 수 있습니다.</span>;
  const put = async (file) => {
    try {
      setBusy(true);
      setError('');
      const img = file ? await iconFileToImage(file, 120) : '';
      await drawingInfo.setIcon(`p${id}`, img);
      const { [`p${id}`]: _old, ...rest } = iconImages(); // eslint-disable-line no-unused-vars
      setIconImages(img ? { ...rest, [`p${id}`]: img } : rest);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="inline-fields">
      {image ? <img src={image} alt="이 상품의 도면 아이콘" style={{ width: 56, height: 56, objectFit: 'contain' }} /> : <span className="sub-text">이미지 없음</span>}
      <label className="btn-link">
        {busy ? '올리는 중...' : image ? '이미지 바꾸기' : '+ 이미지 올리기'}
        <input
          type="file"
          accept="image/*"
          hidden
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) put(f);
          }}
        />
      </label>
      {image && <button type="button" className="btn-text-danger" disabled={busy} onClick={() => put(null)}>이미지 지우기</button>}
      {error && <span className="text-red">{error}</span>}
    </div>
  );
}

// 제품 사진 (기능 customerDrawings): 고객 도면에서 아이콘을 누르면 보이는 사진 — 상품을 먼저 저장한 뒤 올림
function ProductPhotoField({ id }) {
  const [image, setImage] = useState(null); // null: 불러오는 중
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  // 저장된 일정 설정 불러오기
  useEffect(() => {
    if (!id) return;
    products.photo(id).then((r) => setImage(r.image || ''), (e) => setError(e.message));
  }, [id]);
  if (!id) return <span className="field-note">ⓘ 상품을 먼저 저장한 뒤 [수정]에서 사진을 올릴 수 있습니다.</span>;
  // 사진 고르기 → 줄여서 저장
  const upload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setBusy('올리는 중...');
      setError('');
      const img = await compressImage(file, { maxSize: 1200, quality: 0.8, maxBytes: 500 * 1024 });
      await products.setPhoto(id, img);
      setImage(img);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };
  // 사진 지우기
  const remove = async () => {
    if (!window.confirm('제품 사진을 지울까요?')) return;
    try {
      await products.setPhoto(id, '');
      setImage('');
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <div className="inline-fields">
      {image ? <img src={image} alt="제품 사진" style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 6, border: '1px solid #e5e7eb' }} /> : <span className="sub-text">{image === null ? '불러오는 중...' : '사진 없음'}</span>}
      <label className="btn-link">
        {busy || (image ? '사진 바꾸기' : '+ 사진 올리기')}
        <input type="file" accept="image/*" onChange={upload} hidden disabled={!!busy} />
      </label>
      {image && <button type="button" className="btn-text-danger" onClick={remove}>사진 지우기</button>}
      {error && <span className="text-red">{error}</span>}
    </div>
  );
}

// 아파트 등록: 지역코드(시/도 → 시/군/구) + 아파트명, 같은 지역·이름이 이미 있으면 안내
function RegionSelect(form, setField) {
  const sigungus = REGIONS[form.sido] || [];
  return (
    <div className="inline-fields">
      <select className="input-text" value={form.sido || ''} onChange={(e) => { setField('sido', e.target.value); setField('sigungu', ''); }}>
        <option value="">선택</option>
        {!SIDO_LIST.includes(form.sido) && form.sido && <option value={form.sido}>{form.sido}</option>}
        {SIDO_LIST.map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
      <select className="input-text" value={form.sigungu || ''} onChange={(e) => setField('sigungu', e.target.value)}>
        <option value="">선택</option>
        {!sigungus.includes(form.sigungu) && form.sigungu && <option value={form.sigungu}>{form.sigungu}</option>}
        {sigungus.map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
    </div>
  );
}

// 아파트 이름 칸 (같은 지역·이름이 이미 있으면 알려 줌)
function AptNameInput(form, setField, rows) {
  const name = String(form.name || '').trim();
  const dup = name && rows.find((r) => r.id !== form.id && r.name.trim() === name && (r.sido || '') === (form.sido || '') && (r.sigungu || '') === (form.sigungu || ''));
  return (
    <>
      <div className="inline-fields">
        <input className="input-text" value={form.name || ''} onChange={(e) => setField('name', e.target.value)} placeholder="아파트명" required />
        <span className="sub-text">ⓘ 기존 데이터와 지역코드, 아파트명이 일치하는 경우 아래영역에 안내문구가 표시됩니다.</span>
      </div>
      {dup && <div className="off-error">이미 등록된 아파트입니다: {[dup.sido, dup.sigungu, dup.name].filter(Boolean).join(' ')}</div>}
    </>
  );
}

// 설정 > 아파트관리 (타입·기본 도면 창 포함)
export function ApartmentSettings({ path = '' }) {
  const { handleError } = useAuth();
  const [typesOf, setTypesOf] = useState(null); // 타입·기본 도면 창 (기능 aptTypePlans)
  const reloadRef = React.useRef(null);
  const withTypes = currentHasFeature('aptTypePlans');
  return (
    <>
    {typesOf && (
      <AptTypesModal
        apt={typesOf}
        onError={handleError}
        onClose={() => {
          setTypesOf(null);
          resetAptCache();
          reloadRef.current?.();
        }}
      />
    )}
    <MasterPage
      title="아파트 관리"
      formTitle="아파트"
      pagePath="/settings/apartments"
      path={path}
      notices={[
        '계약 등록 시 사용되는 아파트 기초코드입니다. 계약서 작성·계약 검색의 현장 칸에 글자 일부만 쳐도 여기 등록된 아파트가 추천됩니다.',
        '[계약에서 불러오기]를 누르면 지금까지 계약에 적힌 현장 이름 중 아직 없는 것을 한 번에 등록합니다. (지역은 나중에 수정)',
        ...(withTypes ? ['[🏢 타입 · 기본 도면]: 아파트마다 타입(84A 등)과 평면도를 등록하면, 같은 아파트·타입 계약의 시공 도면에서 바로 불러옵니다.'] : []),
      ]}
      onChanged={resetAptCache}
      extraActions={(reload) => {
        reloadRef.current = reload; // 타입 창을 닫으면 목록 새로 읽기
        return (
        <button
          type="button"
          className="btn-add-customer outline"
          onClick={async () => {
            try {
              const r = await apartments.fromContracts();
              alert(r.created ? `계약에 적힌 현장 ${r.created}곳을 아파트 목록에 등록했습니다.` : '새로 등록할 현장이 없습니다. (이미 모두 등록됨)');
              reload();
            } catch (e) {
              alert(e.message);
            }
          }}
        >
          계약에서 불러오기
        </button>
        );
      }}
      api={apartments}
      searchKeys={['name', 'sido', 'sigungu']}
      filters={[{ key: 'sido', placeholder: '시/도', options: SIDO_LIST }]}
      emptyForm={{ sido: '', sigungu: '', name: '' }}
      columns={[
        { key: 'region', label: '지역', className: 'text-left', render: (r) => [r.sido, r.sigungu].filter(Boolean).join(' / ') || '-' },
        { key: 'name', label: '아파트', className: 'text-left' },
        ...(withTypes
          ? [
              {
                key: 'types',
                label: '타입 · 기본 도면',
                className: 'text-left',
                render: (r) => (
                  <button
                    type="button"
                    className="btn-link"
                    onClick={(e) => {
                      e.stopPropagation();
                      setTypesOf(r);
                    }}
                  >
                    🏢 {aptTypeSummary(r)}
                  </button>
                ),
              },
            ]
          : []),
      ]}
      fields={[
        { key: 'region', label: '지역코드', type: 'custom', render: RegionSelect },
        { key: 'name', label: '아파트명', type: 'custom', render: AptNameInput },
      ]}
    />
    </>
  );
}

// 설정 > 일정 설정 (하루 배정 한도 등)
export function ScheduleSettings() {
  const { handleError, refresh, company } = useAuth();
  const [form, setForm] = useState(null);

  useEffect(() => {
    scheduleSettings.get().then(setForm).catch(handleError);
  }, [handleError]);

  if (!form) return <div className="page-card page-loading">불러오는 중...</div>;

  // [저장]: 일정 설정 저장 → 업체 정보 다시 읽기
  const save = async (e) => {
    e.preventDefault();
    try {
      await scheduleSettings.save(form);
      await refresh(); // 다른 화면의 시간 선택 목록에 바로 반영
      alert('저장되었습니다.');
    } catch (err) {
      handleError(err);
    }
  };

  // 숫자 입력 칸 하나 그리기
  const f = (key, props = {}) => (
    <input className="input-text" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />
  );

  return (
    <div className="page-card">
      <div className="page-header">
        <h2>일정관리설정</h2>
        <ul className="notice-list">
          <li>계약서/일정관리의 시간 선택 목록과 기사 휴무(오전/오후) 판단 기준을 설정합니다.</li>
          <li>기사 1인 하루 최대 배정 건수를 정하면 초과 배정이 차단됩니다. (0 = 제한 없음)</li>
          <li>시공 자재 목록은 기사 모바일 시공완료 보고 때 고르는 목록입니다. 기사는 자재를 고르고 {exampleText('materialGuide')}만 적습니다. (예: {exampleText('materialNo')})</li>
        </ul>
      </div>
      <form onSubmit={save}>
        <table className="form-grid-table narrow-table">
          <tbody>
            <tr>
              <td className="label-col">오전/오후 기준</td>
              <td className="input-col">
                {f('amEnd', { type: 'time' })} 이전 시작 = 오전, 이후 = 오후
              </td>
            </tr>
            <tr>
              <td className="label-col">시간 선택 범위</td>
              <td className="input-col inline-fields">
                {f('startTime', { type: 'time' })} ~ {f('endTime', { type: 'time' })}
              </td>
            </tr>
            <tr>
              <td className="label-col">시간 간격</td>
              <td className="input-col">
                <select className="input-text" value={form.interval} onChange={(e) => setForm({ ...form, interval: Number(e.target.value) })}>
                  {[10, 15, 20, 30, 60].map((m) => <option key={m} value={m}>{m}분</option>)}
                </select>
              </td>
            </tr>
            <tr>
              <td className="label-col">하루 최대 배정</td>
              <td className="input-col">
                {f('maxPerDay', { type: 'number', min: 0, style: { width: 80 } })} 건 / 기사 1인
              </td>
            </tr>
            <tr>
              <td className="label-col">시공 자재 목록</td>
              <td className="input-col">
                <textarea
                  className="input-text full"
                  rows={6}
                  value={(form.materials || []).join('\n')}
                  onChange={(e) => setForm({ ...form, materials: e.target.value.split('\n') })}
                  placeholder={`한 줄에 하나씩\n${exampleText('materialList')}`}
                />
                <div className="sub-text">한 줄에 자재 하나씩 적어 주세요. {exampleText('materialGuide')}은(는) 기사가 현장에서 적습니다.</div>
              </td>
            </tr>
          </tbody>
        </table>
        <div className="form-bottom-btns under-narrow">
          <button type="submit" className="btn-dark-lg">저장</button>
          <button type="button" className="btn-dark-lg cancel" onClick={() => setForm(scheduleSettingsOf(company, null))}>기본값으로</button>
        </div>
      </form>
    </div>
  );
}
