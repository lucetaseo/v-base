// 계정관리 화면 — 운영자: 업체·업체 관리자·기능 스위치 / 업체 관리자: 실장 계정·권한
import React, { useCallback, useEffect, useState } from 'react';
import { companies as companyApi, contracts as contractApi, teams as teamApi, users as userApi } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import {
  DATA_SCOPES,
  DEFAULT_MANAGER_PERMISSIONS,
  CHECKABLE_PERMISSIONS as PERMISSIONS,
  ROLES,
  permissionsOf,
} from '../auth/permissions.js';
import { CATEGORIES, DEPARTMENTS, LIGHTING_CATEGORIES, FEATURES, positionsFor, companyCategories, currentHasFeature, hasFeature } from '../constants.js';

// 업체 기능 스위치 → { key: true/false } (화면 체크박스용)
// 세부 기능은 저장된 값(없으면 기본) 그대로 — 큰 기능이 꺼져 있어도 고른 상태를 기억 (hasFeature 는 큰 기능이 꺼지면 false)
const featureMap = (company) =>
  Object.fromEntries(FEATURES.map((f) => [f.key, f.parent ? (typeof company?.features?.[f.key] === 'boolean' ? company.features[f.key] : f.on) : hasFeature(company, f.key)]));
import { addDays, today } from '../utils/date.js';
import { formatPhone } from '../utils/format.js';
import { backdrop } from '../utils/backdrop.js';
import { appUrl } from '../utils/install.js';
import InviteModal from '../components/InviteModal.jsx';

// 로그인한 사람에 따라 운영자 화면 또는 실장 계정 화면
export default function AccountManagement() {
  const { user } = useAuth();
  return user.role === ROLES.SUPER ? <SuperAdminView /> : <ManagerAccountsView />;
}

// ------------------------------------------------------------
// 운영자: 업체 + 업체 관리자 계정 발급
// ------------------------------------------------------------
function SuperAdminView() {
  const { handleError } = useAuth();
  const [list, setList] = useState([]);
  const [companyForm, setCompanyForm] = useState(null);
  const [adminForm, setAdminForm] = useState(null);

  const load = useCallback(() => companyApi.list().then(setList).catch(handleError), [handleError]);
  const [sampleBusy, setSampleBusy] = useState(null);

  // 시연용 샘플 계약 넣기/지우기 (가짜 이름·010-0000 번호, 변경이력·수정로그 안 남김)
  const addSample = async (c) => {
    const input = window.prompt(`[${c.name}] 에 시연용 샘플 계약을 몇 건 넣을까요? (최대 200)\n가짜 이름·010-0000-xxxx 번호로 만들고, 변경이력·수정로그는 남기지 않습니다.`, '100');
    if (input === null) return;
    setSampleBusy(c.id);
    try {
      const r = await contractApi.sampleAdd(c.id, Number(input));
      alert(`샘플 계약 ${r.created}건을 넣었습니다. (이 업체 샘플 합계 ${r.total}건)`);
      load();
    } catch (err) {
      handleError(err);
    } finally {
      setSampleBusy(null);
    }
  };
  // 시연용 샘플 계약 지우기 (직접 등록한 계약은 그대로)
  const clearSample = async (c) => {
    if (!window.confirm(`[${c.name}] 의 샘플 계약을 모두 지울까요?\n직접 등록한 계약은 지우지 않습니다.`)) return;
    setSampleBusy(c.id);
    try {
      const r = await contractApi.sampleClear(c.id);
      alert(`샘플 계약 ${r.removed}건을 지웠습니다.`);
      load();
    } catch (err) {
      handleError(err);
    } finally {
      setSampleBusy(null);
    }
  };
  // 처음 열 때 업체·계정 목록 불러오기
  useEffect(() => {
    load();
  }, [load]);

  // [업체 등록] 창 열기 (빈 양식)
  const openNewCompany = () =>
    setCompanyForm({
      id: null,
      code: '',
      name: '',
      ceo: '',
      bizNo: '',
      address: '',
      bizType: '',
      bizItem: '',
      csPhone: '',
      mobile: '',
      quickPhone: '',
      kakaoUrl: '',
      csHours: '',
      bankName: '',
      bankAccount: '',
      bankHolder: '',
      brands: '',
      categories: [...LIGHTING_CATEGORIES], // 새 업체는 조명용 구분으로 시작 (아르떼)
      features: featureMap(null),
      periodStart: today(),
      periodEnd: addDays(today(), 365),
      adminLoginId: '',
      adminPassword: '',
      adminName: '',
      adminPhone: '',
    });

  // 업체 저장 (새로 / 수정·연장)
  const saveCompany = async (e) => {
    e.preventDefault();
    const f = companyForm;
    const company = {
      code: f.code,
      name: f.name,
      ceo: f.ceo,
      bizNo: f.bizNo,
      address: f.address,
      // 계약서 하단 업체 정보 (신화탄성 양식 계약서)
      bizType: f.bizType || '',
      bizItem: f.bizItem || '',
      csPhone: f.csPhone || '',
      mobile: f.mobile || '',
      quickPhone: f.quickPhone || '',
      // 고객 페이지 상담 버튼 (전화는 위 고객센터 csPhone)
      kakaoUrl: f.kakaoUrl || '',
      csHours: f.csHours || '',
      bankName: f.bankName || '',
      bankAccount: f.bankAccount || '',
      bankHolder: f.bankHolder || '',
      brands: f.brands.split(',').map((b) => b.trim()).filter(Boolean),
      categories: f.categories, // 시공 구분: 이 순서대로 계약 등록·검색·통계에 나옴
      features: f.features, // 기능 스위치: 이 업체에서 쓰는 기능만 켬
      periodStart: f.periodStart,
      periodEnd: f.periodEnd,
    };
    try {
      if (f.id) await companyApi.update(f.id, company);
      else {
        await companyApi.create({
          company,
          admin: { loginId: f.adminLoginId, password: f.adminPassword, name: f.adminName, phone: f.adminPhone },
        });
      }
      setCompanyForm(null);
      load();
    } catch (err) {
      handleError(err);
    }
  };

  // 업체 사용정지 ↔ 사용재개
  const toggleCompany = async (c) => {
    if (!window.confirm(`[${c.name}] 업체를 ${c.active ? '사용정지' : '사용재개'} 하시겠습니까?`)) return;
    try {
      await companyApi.update(c.id, { active: !c.active });
      load();
    } catch (err) {
      handleError(err);
    }
  };

  // 업체 관리자 계정 저장 (새로 / 수정)
  const saveAdmin = async (e) => {
    e.preventDefault();
    try {
      if (adminForm.id) {
        await userApi.update(adminForm.id, { name: adminForm.name, phone: adminForm.phone, password: adminForm.password || undefined });
      } else {
        await userApi.create(adminForm);
      }
      setAdminForm(null);
      load();
    } catch (err) {
      handleError(err);
    }
  };

  // 관리자 계정 사용 ↔ 정지
  const toggleAdmin = async (a) => {
    try {
      await userApi.update(a.id, { active: !a.active });
      load();
    } catch (err) {
      handleError(err);
    }
  };

  // 업체 로그인 주소 복사
  const copyUrl = (code) => {
    const url = `${window.location.origin}/${code}`;
    navigator.clipboard?.writeText(url).then(() => alert(`복사했습니다: ${url}`), () => prompt('주소를 복사하세요', url));
  };

  const t = today();

  return (
    <div className="page-card">
      <div className="page-header">
        <h2>업체 / 관리자 계정 관리 (운영자)</h2>
        <ul className="notice-list">
          <li>업체를 등록하면 해당 업체의 관리자 계정이 함께 발급됩니다.</li>
          <li>관리자는 로그인 후 [계정관리]에서 실장 계정을 만들고 권한을 나눠줄 수 있습니다.</li>
          <li>이용기간이 지나거나 사용정지된 업체의 계정은 로그인할 수 없습니다.</li>
          <li>업체마다 <b>주소 코드</b>를 정하면 그 업체 직원·기사는 <b>{window.location.origin}/코드</b> 로 접속합니다. (예: /thegood)</li>
        </ul>
      </div>
      <div className="customer-action-bar">
        <button type="button" className="btn-add-customer" onClick={openNewCompany}>
          + 업체 등록
        </button>
      </div>

      <div className="table-responsive">
        <table className="customer-table company-list">
          <thead>
            <tr>
              <th>업체명</th>
              <th>대표 / 사업자번호</th>
              <th>이용기간</th>
              <th>상태</th>
              <th>관리자 계정</th>
              <th>실장 수</th>
              <th>계약 수</th>
              <th>관리</th>
            </tr>
          </thead>
          <tbody>
            {list.map((c) => {
              const expired = c.periodEnd < t;
              return (
                <tr key={c.id}>
                  <td className="bold-text">
                    {c.name}
                    <div className="sub-text">브랜드: {c.brands.join(', ')}</div>
                    <div className="sub-text">시공 구분: {companyCategories(c).join(' · ')}</div>
                    {/* 기능 목록이 길어 표가 찌그러지지 않게 접어 둠 — 누르면 펼침 */}
                    {(() => {
                      const onNew = FEATURES.filter((f) => !f.on && !f.parent && hasFeature(c, f.key));
                      const offSub = FEATURES.filter((f) => f.parent && hasFeature(c, f.parent) && !hasFeature(c, f.key));
                      const offBase = FEATURES.filter((f) => f.on && !f.parent && !hasFeature(c, f.key));
                      if (!onNew.length && !offSub.length && !offBase.length) return null;
                      const names = (fs) => fs.map((f) => f.label.split(' (')[0]).join(' · ');
                      return (
                        <details className="sub-text company-features">
                          <summary>
                            기능: 켠 새 기능 {onNew.length}개{offSub.length + offBase.length > 0 && ` · 끈 기능 ${offSub.length + offBase.length}개`}
                          </summary>
                          {onNew.length > 0 && <div>켠 업체 전용·새 기능: {names(onNew)}</div>}
                          {offSub.length > 0 && <div>끈 세부 기능: {names(offSub)}</div>}
                          {offBase.length > 0 && <div>끈 기본 기능: {names(offBase)}</div>}
                        </details>
                      );
                    })()}
                    {c.code ? (
                      <div className="company-url">
                        <a href={`/${c.code}`} target="_blank" rel="noreferrer">{window.location.host}/{c.code}</a>
                        <button type="button" className="btn-link" onClick={() => copyUrl(c.code)}>복사</button>
                      </div>
                    ) : (
                      <div className="text-red sub-text">주소 코드 미설정 — [수정/연장]에서 정해 주세요</div>
                    )}
                  </td>
                  <td>
                    {c.ceo}
                    <div className="sub-text">{c.bizNo}</div>
                  </td>
                  <td className={expired ? 'text-red' : ''}>
                    {c.periodStart} ~ {c.periodEnd}
                    {expired && <div>만료</div>}
                  </td>
                  <td>{c.active ? '사용중' : <span className="text-red">정지</span>}</td>
                  <td className="text-left">
                    {c.admins.map((a) => (
                      <div key={a.id} className="admin-line">
                        <span className={a.active ? '' : 'strike'}>
                          {a.name} ({a.loginId})
                        </span>
                        <button type="button" className="btn-link" onClick={() => setAdminForm({ ...a, password: '' })}>
                          수정
                        </button>
                        <button type="button" className="btn-link" onClick={() => toggleAdmin(a)}>
                          {a.active ? '중지' : '재개'}
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => setAdminForm({ id: null, companyId: c.id, loginId: '', password: '', name: '', phone: '' })}
                    >
                      + 관리자 추가
                    </button>
                  </td>
                  <td>{c.managerCount}</td>
                  <td>
                    {c.contractCount}
                    <div className="sample-actions">
                      <button type="button" className="btn-link" disabled={sampleBusy === c.id} onClick={() => addSample(c)}>
                        {sampleBusy === c.id ? '처리 중…' : '+ 시연 샘플'}
                      </button>
                      <button type="button" className="btn-link" disabled={sampleBusy === c.id} onClick={() => clearSample(c)}>
                        샘플 지우기
                      </button>
                    </div>
                  </td>
                  <td>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="btn-dark-action"
                        onClick={() => setCompanyForm({ ...c, code: c.code || '', brands: c.brands.join(', '), categories: [...companyCategories(c)], features: featureMap(c) })}
                      >
                        수정/연장
                      </button>
                      <button type="button" className="btn-outline-action" onClick={() => toggleCompany(c)}>
                        {c.active ? '정지' : '재개'}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {companyForm && (
        <FormModal title={companyForm.id ? '업체 수정 / 이용기간 연장' : '업체 등록 + 관리자 계정 발급'} onClose={() => setCompanyForm(null)} onSubmit={saveCompany}>
          <Row label="주소 코드 *">
            <span className="sub-text">{window.location.host}/</span>
            <input
              className="input-text"
              value={companyForm.code}
              onChange={(e) => setCompanyForm({ ...companyForm, code: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })}
              placeholder="예: thegood"
              maxLength={20}
              required
            />
            <div className="sub-text">영문 소문자·숫자·- (2~20자). 이 업체 직원·기사가 접속하는 주소입니다.{companyForm.id && ' 바꾸면 예전 주소는 쓸 수 없게 됩니다.'}</div>
          </Row>
          <Row label="업체명 *">
            <input className="input-text addr-input" value={companyForm.name} onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })} required />
          </Row>
          <Row label="대표 / 사업자번호">
            <input className="input-text" placeholder="대표자명" value={companyForm.ceo} onChange={(e) => setCompanyForm({ ...companyForm, ceo: e.target.value })} />
            <input className="input-text" placeholder="000-00-00000" value={companyForm.bizNo} onChange={(e) => setCompanyForm({ ...companyForm, bizNo: e.target.value })} />
          </Row>
          <Row label="주소">
            <input className="input-text full" value={companyForm.address} onChange={(e) => setCompanyForm({ ...companyForm, address: e.target.value })} />
          </Row>
          {companyForm.features?.customerHelp !== false && (
            <Row label="고객 상담 버튼">
              <input className="input-text" placeholder="고객센터 전화" value={companyForm.csPhone || ''} onChange={(e) => setCompanyForm({ ...companyForm, csPhone: e.target.value })} />{' '}
              <input className="input-text" placeholder="카카오톡 상담 주소 (https://pf.kakao.com/...)" value={companyForm.kakaoUrl || ''} onChange={(e) => setCompanyForm({ ...companyForm, kakaoUrl: e.target.value })} style={{ minWidth: 260 }} />{' '}
              <input className="input-text" placeholder="상담 시간 (예: 평일 9시~18시)" value={companyForm.csHours || ''} onChange={(e) => setCompanyForm({ ...companyForm, csHours: e.target.value })} />
              <div className="sub-text">고객 확인 페이지(/c)에 [전화 상담] [카카오톡 상담] 버튼과 상담 시간으로 보입니다.</div>
            </Row>
          )}
          {companyForm.features?.bankAccount && (
            <Row label="입금 계좌">
              <input className="input-text" placeholder="은행 (예: 국민은행)" value={companyForm.bankName || ''} onChange={(e) => setCompanyForm({ ...companyForm, bankName: e.target.value })} />{' '}
              <input className="input-text" placeholder="계좌번호" value={companyForm.bankAccount || ''} onChange={(e) => setCompanyForm({ ...companyForm, bankAccount: e.target.value })} />{' '}
              <input className="input-text" placeholder="예금주" value={companyForm.bankHolder || ''} onChange={(e) => setCompanyForm({ ...companyForm, bankHolder: e.target.value })} />
              <div className="sub-text">거래명세서 아래와 고객 확인 페이지의 '남은 잔금' 옆에 보입니다.</div>
            </Row>
          )}
          {companyForm.features?.paintContract && (
            <>
              <Row label="업태 / 종목">
                <input className="input-text" placeholder="예: 건설업" value={companyForm.bizType || ''} onChange={(e) => setCompanyForm({ ...companyForm, bizType: e.target.value })} />{' '}
                <input className="input-text" placeholder="예: 페인트, 도장" value={companyForm.bizItem || ''} onChange={(e) => setCompanyForm({ ...companyForm, bizItem: e.target.value })} />
              </Row>
              <Row label="고객센터 / 휴대번호 / 빠른문의">
                <input className="input-text" placeholder="고객센터" value={companyForm.csPhone || ''} onChange={(e) => setCompanyForm({ ...companyForm, csPhone: e.target.value })} />{' '}
                <input className="input-text" placeholder="휴대번호" value={companyForm.mobile || ''} onChange={(e) => setCompanyForm({ ...companyForm, mobile: e.target.value })} />{' '}
                <input className="input-text" placeholder="빠른문의" value={companyForm.quickPhone || ''} onChange={(e) => setCompanyForm({ ...companyForm, quickPhone: e.target.value })} />
                <div className="sub-text">신화탄성 양식 탄성·페인트 계약서 하단 업체 정보에 표시됩니다.</div>
              </Row>
            </>
          )}
          <Row label="브랜드">
            <input className="input-text full" placeholder="쉼표로 구분 (예: 더좋은집, 더스타트)" value={companyForm.brands} onChange={(e) => setCompanyForm({ ...companyForm, brands: e.target.value })} />
          </Row>
          <Row label="시공 구분">
            <CategoryEditor value={companyForm.categories || []} onChange={(categories) => setCompanyForm({ ...companyForm, categories })} />
          </Row>
          <Row label="기능 켜기/끄기">
            <FeatureSwitches value={companyForm.features || {}} onChange={(features) => setCompanyForm({ ...companyForm, features })} />
            <div className="sub-text">체크를 빼면 이 업체 화면에서 그 기능이 사라지고 서버에서도 막힙니다. (자료는 지워지지 않아 다시 켜면 그대로)</div>
          </Row>
          <Row label="이용기간 *">
            <input type="date" className="input-text" value={companyForm.periodStart} onChange={(e) => setCompanyForm({ ...companyForm, periodStart: e.target.value })} required />
            ~
            <input type="date" className="input-text" value={companyForm.periodEnd} onChange={(e) => setCompanyForm({ ...companyForm, periodEnd: e.target.value })} required />
          </Row>
          {!companyForm.id && (
            <>
              <Row label="관리자 아이디 *">
                <input className="input-text" value={companyForm.adminLoginId} onChange={(e) => setCompanyForm({ ...companyForm, adminLoginId: e.target.value })} required />
                <input type="password" className="input-text" placeholder="초기 비밀번호" value={companyForm.adminPassword} onChange={(e) => setCompanyForm({ ...companyForm, adminPassword: e.target.value })} required autoComplete="new-password" />
              </Row>
              <Row label="관리자 이름 *">
                <input className="input-text" value={companyForm.adminName} onChange={(e) => setCompanyForm({ ...companyForm, adminName: e.target.value })} required />
                <input className="input-text" placeholder="연락처" value={companyForm.adminPhone} onChange={(e) => setCompanyForm({ ...companyForm, adminPhone: formatPhone(e.target.value) })} />
              </Row>
            </>
          )}
        </FormModal>
      )}

      {adminForm && (
        <FormModal title={adminForm.id ? '관리자 계정 수정' : '관리자 계정 추가'} onClose={() => setAdminForm(null)} onSubmit={saveAdmin}>
          <Row label="아이디 *">
            {adminForm.id ? (
              adminForm.loginId
            ) : (
              <input className="input-text" value={adminForm.loginId} onChange={(e) => setAdminForm({ ...adminForm, loginId: e.target.value })} required />
            )}
          </Row>
          <Row label={adminForm.id ? '비밀번호 재설정' : '비밀번호 *'}>
            <input
              type="password"
              className="input-text"
              placeholder={adminForm.id ? '변경할 때만 입력' : ''}
              value={adminForm.password}
              onChange={(e) => setAdminForm({ ...adminForm, password: e.target.value })}
              required={!adminForm.id}
              autoComplete="new-password"
            />
          </Row>
          <Row label="이름 / 연락처 *">
            <input className="input-text" value={adminForm.name} onChange={(e) => setAdminForm({ ...adminForm, name: e.target.value })} required />
            <input className="input-text" value={adminForm.phone} onChange={(e) => setAdminForm({ ...adminForm, phone: formatPhone(e.target.value) })} />
          </Row>
        </FormModal>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// 관리자: 실장 계정 발급 및 권한 위임
// ------------------------------------------------------------
// 자재 담당 계정: '자재 요청 처리' 권한만 (기능 materialApp 이 켜진 업체에서 /업체/material 로 로그인)
const MATERIAL_PERMISSIONS = ['material.manage'];
const isMaterialOnly = (perms = []) => perms.length > 0 && perms.every((p) => MATERIAL_PERMISSIONS.includes(p));

function ManagerAccountsView() {
  const { user, handleError, company } = useAuth();
  // 자재 담당 주소(/업체/material)를 쓰는 업체인지 — 자재 담당 등록 버튼·주소 안내를 이때만 보여 줌
  const materialOn = hasFeature(company, 'materialApp');
  const materialLink = materialOn && company?.code ? appUrl(company.code, 'material') : '';
  const [list, setList] = useState([]);
  const [form, setForm] = useState(null);
  const [teamList, setTeamList] = useState([]);
  const [query, setQuery] = useState('');
  const [invite, setInvite] = useState(null); // 초대 링크 창 (기능 easyLogin)
  const easy = hasFeature(company, 'easyLogin');
  const grantable = permissionsOf(user);
  // [🔗 초대]: 이 사람에게 보낼 링크 만들기 (예전 링크는 못 씀)
  const openInvite = async (m) => {
    if (m.lastLoginAt && !window.confirm(`${m.name}님은 이미 로그인한 적이 있습니다. 새 초대 링크로 비밀번호를 다시 정하게 할까요? (비밀번호를 잊었을 때)`)) return;
    try {
      setInvite(await userApi.invite(m.id));
    } catch (err) {
      handleError(err);
    }
  };

  const load = useCallback(() => userApi.list().then(setList).catch(handleError), [handleError]);
  // 실장 목록 · 팀 목록 불러오기
  useEffect(() => {
    load();
    teamApi.list().then(setTeamList).catch(() => {});
  }, [load]);

  // 팀 번호 → 이름
  const teamName = (id) => teamList.find((t) => t.id === id)?.name || '';
  // 번호: 등록 순서대로 1, 2, 3 … (목록은 최신 번호가 위)
  const seq = new Map([...list].sort((a, b) => a.id - b.id).map((m, i) => [m.id, i + 1]));
  const shown = [...list].sort((a, b) => b.id - a.id).filter((m) => !query || m.name.includes(query) || m.loginId.includes(query));

  // [실장 등록] 창 열기 (기본 권한 체크) — material 이면 자재 담당용으로 채워서 엶
  const openNew = (material) =>
    setForm({
      id: null,
      loginId: '',
      password: '',
      name: '',
      phone: '',
      permissions: material === true ? MATERIAL_PERMISSIONS : DEFAULT_MANAGER_PERMISSIONS,
      dataScope: DATA_SCOPES.ALL,
      teamId: '',
      department: '',
      position: material === true ? '자재담당' : '실장',
    });

  // 자재 담당 주소 복사 (자재 담당님 휴대폰으로 보내기)
  const copyMaterialLink = async () => {
    try {
      await navigator.clipboard.writeText(materialLink);
      window.alert('자재 담당 주소를 복사했습니다. 아이디·비밀번호와 함께 자재 담당님께 보내 주세요.');
    } catch {
      window.prompt('아래 주소를 복사해 주세요.', materialLink);
    }
  };

  // 권한 하나 체크·해제
  const togglePerm = (key) =>
    setForm((prev) => ({
      ...prev,
      permissions: prev.permissions.includes(key) ? prev.permissions.filter((p) => p !== key) : [...prev.permissions, key],
    }));

  // 실장 계정 저장 (새로 / 수정)
  const save = async (e) => {
    e.preventDefault();
    try {
      if (form.id) {
        await userApi.update(form.id, {
          name: form.name,
          phone: form.phone,
          permissions: form.permissions,
          dataScope: form.dataScope,
          teamId: form.teamId,
          department: form.department,
          position: form.position,
          password: form.password || undefined,
        });
      } else {
        const created = await userApi.create(form);
        // 쉬운 로그인: 비밀번호 없이 만들면 바로 초대 링크 창
        if (easy && !form.password) setInvite(await userApi.invite(created.id));
      }
      setForm(null);
      load();
    } catch (err) {
      handleError(err);
    }
  };

  // 실장 계정 사용 ↔ 정지
  const toggleActive = async (m) => {
    if (!window.confirm(`[${m.name}] 계정을 ${m.active ? '사용중지' : '사용재개'} 하시겠습니까?`)) return;
    try {
      await userApi.update(m.id, { active: !m.active });
      load();
    } catch (err) {
      handleError(err);
    }
  };

  const groups = [...new Set(PERMISSIONS.map((p) => p.group))];

  return (
    <div className="page-card">
      <div className="page-header">
        <h2>사용자관리</h2>
        <ul className="notice-list">
          <li>유피스 PC 및 박람회 태블릿에서 전자계약 시스템을 사용할 직원 계정을 등록/관리합니다.</li>
          {easy && <li>계정을 만들 때 비밀번호를 비워 두면 <b>🔗 초대 링크</b>가 나옵니다. 카톡·문자로 보내면 받은 사람이 직접 비밀번호를 정하고, 로그인 주소는 하나(<code>{company?.code ? appUrl(company.code, 'staff') : ''}</code>)로 모두 같습니다.</li>}
          <li>실장 계정을 만들고 메뉴별 권한을 체크해 위임합니다. 체크하지 않은 메뉴는 실장 화면에 보이지 않습니다.</li>
          <li>데이터 범위를 “본인 작성 건만”으로 설정하면 실장은 자기가 등록한 계약만 조회/수정할 수 있습니다.</li>
          {materialOn && (
            <li>
              자재 담당은 [📦 자재 담당 등록]으로 만듭니다 (권한 &apos;자재 요청 처리&apos;만). 로그인 주소: <code>{materialLink}</code>{' '}
              <button type="button" className="btn-link" onClick={copyMaterialLink}>주소 복사</button>
            </li>
          )}
        </ul>
      </div>
      <div className="customer-action-bar">
        <div className="search-box">
          <input className="customer-search-input" placeholder="이름/아이디" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button type="button" className="btn-search-icon">🔍</button>
        </div>
        <button type="button" className="btn-add-customer" onClick={() => openNew(false)}>
          + 사용자 등록
        </button>
        {materialOn && (
          <button type="button" className="btn-add-customer" onClick={() => openNew(true)}>
            📦 자재 담당 등록
          </button>
        )}
      </div>

      <div className="table-responsive">
        <table className="customer-table user-list-table">
          <thead>
            <tr>
              <th>번호</th>
              <th>아이디</th>
              <th>이름</th>
              <th>부서/직책</th>
              <th>연락처</th>
              <th>데이터 범위</th>
              <th>권한</th>
              <th>최근 로그인</th>
              <th>상태</th>
              <th>관리</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && (
              <tr>
                <td colSpan={10} className="no-data">등록된 사용자가 없습니다.</td>
              </tr>
            )}
            {shown.map((m) => (
              <tr key={m.id}>
                <td>{seq.get(m.id)}</td>
                <td>{m.loginId}</td>
                <td className="bold-text">
                  {m.name}
                  {materialOn && m.permissions.includes('material.manage') && (
                    <div className="sub-text">{isMaterialOnly(m.permissions) ? '📦 자재 담당' : '📦 자재 주소 로그인 가능'}</div>
                  )}
                </td>
                <td>{[m.department || teamName(m.teamId), m.position].filter(Boolean).join(' / ') || '-'}</td>
                <td>{m.phone || '-'}</td>
                <td>{m.dataScope === DATA_SCOPES.OWN ? '본인 작성 건만' : '업체 전체'}</td>
                <td className="text-left perm-summary">
                  {PERMISSIONS.filter((p) => m.permissions.includes(p.key)).map((p) => (
                    <span key={p.key} className={`perm-chip ${p.key === 'sales.total' ? 'strong' : ''}`} title={p.label}>
                      {p.short || p.label}
                    </span>
                  ))}
                </td>
                <td>{m.lastLoginAt ? new Date(m.lastLoginAt).toLocaleString('ko-KR') : m.invitedAt ? <span className="invite-badge">초대 보냄</span> : '-'}</td>
                <td>{m.active ? '사용중' : <span className="text-red">중지</span>}</td>
                <td>
                  <div className="row-actions">
                    <button type="button" className="btn-dark-action" onClick={() => setForm({ ...m, password: '' })}>
                      권한수정
                    </button>
                    <button type="button" className="btn-outline-action" onClick={() => toggleActive(m)}>
                      {m.active ? '중지' : '재개'}
                    </button>
                    {easy && m.active && (
                      <button type="button" className="btn-outline-action" onClick={() => openInvite(m)} title="카톡·문자로 보낼 링크 — 받은 사람이 비밀번호를 직접 정함">
                        🔗 초대
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {form && (
        <FormModal title={form.id ? `사용자 수정 — ${form.name}` : '사용자 등록'} onClose={() => setForm(null)} onSubmit={save}>
          <Row label="아이디 *">
            {form.id ? form.loginId : <input className="input-text" value={form.loginId} onChange={(e) => setForm({ ...form, loginId: e.target.value })} required />}
          </Row>
          <Row label={form.id ? '비밀번호 재설정' : easy ? '비밀번호' : '비밀번호 *'}>
            <input
              type="password"
              className="input-text"
              placeholder={form.id ? '변경할 때만 입력' : easy ? '비워 두면 초대 링크로' : ''}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              required={!form.id && !easy}
              autoComplete="new-password"
            />
            {easy && !form.id && <div className="sub-text">비워 두고 저장하면 카톡·문자로 보낼 초대 링크가 나옵니다. 받은 사람이 직접 비밀번호를 정합니다.</div>}
          </Row>
          <Row label="이름 / 연락처 *">
            <input className="input-text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            <input className="input-text" placeholder="010-0000-0000" value={form.phone} onChange={(e) => setForm({ ...form, phone: formatPhone(e.target.value) })} />
          </Row>
          <Row label="부서 / 직책">
            <select className="input-text" value={form.department || ''} onChange={(e) => setForm({ ...form, department: e.target.value })}>
              <option value="">선택하세요</option>
              {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <select className="input-text" value={form.position || ''} onChange={(e) => setForm({ ...form, position: e.target.value })}>
              <option value="">선택하세요</option>
              {form.position && !positionsFor(company).includes(form.position) && <option value={form.position}>{form.position}</option>}
              {positionsFor(company).map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </Row>
          <Row label="데이터 범위">
            <label className="radio-item">
              <input type="radio" checked={form.dataScope === DATA_SCOPES.ALL} onChange={() => setForm({ ...form, dataScope: DATA_SCOPES.ALL })} />
              업체 전체 계약
            </label>
            <label className="radio-item">
              <input type="radio" checked={form.dataScope === DATA_SCOPES.OWN} onChange={() => setForm({ ...form, dataScope: DATA_SCOPES.OWN })} />
              본인 작성 계약만
            </label>
          </Row>
          <Row label="메뉴 권한">
            {materialOn && (
              <div className="sub-text">
                <button type="button" className="btn-link" onClick={() => setForm({ ...form, permissions: MATERIAL_PERMISSIONS })}>
                  📦 자재 담당 권한만 남기기
                </button>{' '}
                — &apos;자재 요청 처리&apos; 권한이 있으면 자재 담당 주소({materialLink})로 로그인할 수 있습니다.
              </div>
            )}
            <div className="perm-grid">
              {groups.map((g) => (
                <div key={g} className="perm-group">
                  <div className="perm-group-title">{g}</div>
                  {PERMISSIONS.filter((p) => p.group === g).map((p) => (
                    <label key={p.key} className={`perm-check ${grantable.includes(p.key) ? '' : 'disabled'}`}>
                      <input
                        type="checkbox"
                        checked={form.permissions.includes(p.key)}
                        disabled={!grantable.includes(p.key)}
                        onChange={() => togglePerm(p.key)}
                      />
                      {p.label}
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </Row>
        </FormModal>
      )}
      {invite && (
        <InviteModal
          invite={invite}
          companyName={company?.name}
          onClose={() => {
            setInvite(null);
            load();
          }}
        />
      )}
    </div>
  );
}

// 공통 입력 창 틀 (제목 · 내용 · 저장/취소)
function FormModal({ title, onClose, onSubmit, children }) {
  return (
    <div className="modal-overlay" {...backdrop(onClose)}>
      <div className="customer-reg-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-top-bar">
          <h3>&gt; {title}</h3>
          <button type="button" className="modal-close-x" onClick={onClose}>&times;</button>
        </div>
        <form onSubmit={onSubmit} className="reg-table-form">
          <table className="form-grid-table">
            <tbody>{children}</tbody>
          </table>
          <div className="form-bottom-btns">
            <button type="submit" className="btn-dark-lg">저장</button>
            <button type="button" className="btn-dark-lg cancel" onClick={onClose}>취소</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// 입력 창 한 줄 (이름표 + 칸)
function Row({ label, children }) {
  return (
    <tr>
      <td className="label-col">{label}</td>
      <td className="input-col inline-fields">{children}</td>
    </tr>
  );
}

// 운영자: 업체의 시공 구분 목록과 순서 (계약 등록 [구분] 체크 칸·검색·통계에 이 순서대로)
//   빼도 예전 계약의 구분은 그대로 남고 보입니다. '기타'는 기사 담당시공·상품 구분에는 나오지 않습니다.
function CategoryEditor({ value, onChange }) {
  const [draft, setDraft] = useState('');
  // i번째 구분을 위·아래로
  const move = (i, d) => {
    const next = [...value];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  // 새 구분 넣기
  const add = () => {
    const name = draft.trim().replace(/[[\]]/g, '').slice(0, 20);
    if (!name || value.includes(name)) return;
    onChange([...value, name]);
    setDraft('');
  };
  return (
    <div className="category-editor">
      <ol className="category-list">
        {value.map((c, i) => (
          <li key={c}>
            <span className="category-name">{c}</span>
            <button type="button" className="btn-link" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`${c} 위로`}>▲</button>
            <button type="button" className="btn-link" onClick={() => move(i, 1)} disabled={i === value.length - 1} aria-label={`${c} 아래로`}>▼</button>
            <button type="button" className="btn-link text-red" onClick={() => onChange(value.filter((x) => x !== c))}>빼기</button>
          </li>
        ))}
      </ol>
      <div className="inline-fields">
        <input
          className="input-text"
          value={draft}
          maxLength={20}
          placeholder="새 구분 (예: 방충망)"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="btn-dark-lg sm" onClick={add}>추가</button>
        <button type="button" className="btn-link" onClick={() => onChange([...CATEGORIES])}>기본값으로</button>
        <button type="button" className="btn-link" onClick={() => onChange([...LIGHTING_CATEGORIES])}>조명용으로</button>
      </div>
      <div className="sub-text">▲▼ 로 순서를 바꾸면 계약 등록의 [구분] 칸이 이 순서로 나옵니다. 뺀 구분의 예전 계약은 그대로 남습니다.</div>
    </div>
  );
}

// 기능 켜기/끄기 (운영자): 기본 기능 / 업체 전용·새 기능(기본 꺼짐) 두 묶음 — 묶음마다 [모두 켜기]·[모두 끄기], 전체 [기본값으로]
function FeatureSwitches({ value, onChange }) {
  const [q, setQ] = useState('');
  // 묶음 접기 (기능 uiTidy): 세부 기능은 [▸ 세부 N개]를 눌러야 펼침, 두 큰 묶음도 제목을 눌러 접기 — 검색 중이면 모두 펼침
  const tidy = currentHasFeature('uiTidy');
  const [openKids, setOpenKids] = useState({}); // 펼친 큰 기능 { key: true }
  const [closedGroups, setClosedGroups] = useState({ '기본 기능 (기본 켜짐)': true }); // 접은 묶음 { 제목: true } — 기본 기능 묶음은 처음엔 접어 둠
  const groups = [
    { title: '업체 전용 · 새 기능 (기본 꺼짐 — 필요한 업체만 켬)', list: FEATURES.filter((f) => !f.on && !f.parent) },
    { title: '기본 기능 (기본 켜짐)', list: FEATURES.filter((f) => f.on && !f.parent) },
  ];
  const kids = (f) => FEATURES.filter((x) => x.parent === f.key); // 세부 기능 (큰 기능이 켜져 있을 때만 동작)
  // 묶음 켜기·끄기: 큰 기능과 그 세부 기능까지 함께
  const setAll = (list, on) => onChange({ ...value, ...Object.fromEntries(list.flatMap((f) => [f, ...kids(f)]).map((f) => [f.key, on])) });
  const word = q.trim();
  // 검색어가 이름이나 키에 들어 있는지
  const hit = (f) => f.label.includes(word) || f.key.toLowerCase().includes(word.toLowerCase());
  // 검색 중이면 맞는 기능(또는 맞는 세부 기능이 있는 큰 기능)만
  const shown = (f) => !word || hit(f) || kids(f).some(hit);
  const top = FEATURES.filter((f) => !f.parent);
  const onCount = top.filter((f) => value[f.key]).length;
  const kidsOpen = (f) => !tidy || !!word || !!openKids[f.key];
  const groupOpen = (g) => !tidy || !!word || !closedGroups[g.title];
  const parents = top.filter((f) => kids(f).length);
  const allOpen = parents.every((f) => openKids[f.key]);
  return (
    <div className="feature-panel">
      <div className="inline-fields">
        <input className="input-text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="기능 찾기 (예: 도면, 정산)" />
        <span className="sub-text">
          켜짐 {onCount} / {top.length}
        </span>
        <button type="button" className="btn-link" onClick={() => setAll(FEATURES, true)}>전체 켜기</button>
        <button type="button" className="btn-link" onClick={() => setAll(FEATURES, false)}>전체 끄기</button>
        <button type="button" className="btn-link" onClick={() => onChange(Object.fromEntries(FEATURES.map((f) => [f.key, f.on])))} title="기본 기능만 켜고 업체 전용·새 기능은 모두 끔">
          기본값으로
        </button>
        {tidy && !word && (
          <button type="button" className="btn-link" onClick={() => setOpenKids(allOpen ? {} : Object.fromEntries(parents.map((f) => [f.key, true])))}>
            {allOpen ? '세부 모두 접기' : '세부 모두 펼치기'}
          </button>
        )}
      </div>
      {groups.map((g) => {
        const list = g.list.filter(shown);
        if (!list.length) return null;
        const n = g.list.filter((f) => value[f.key]).length; // 큰 기능 수
        return (
          <div key={g.title} className="feature-group">
            <div className="feature-group-head">
              {tidy && !word ? (
                <button type="button" className="feature-fold" onClick={() => setClosedGroups({ ...closedGroups, [g.title]: !closedGroups[g.title] })}>
                  {groupOpen(g) ? '▾' : '▸'} <b>{g.title}</b>
                </button>
              ) : (
                <b>{g.title}</b>
              )}{' '}
              <span className="sub-text">
                ({n}/{g.list.length} 켜짐)
              </span>{' '}
              <button type="button" className="btn-link" onClick={() => setAll(g.list, true)}>모두 켜기</button>
              <button type="button" className="btn-link" onClick={() => setAll(g.list, false)}>모두 끄기</button>
            </div>
            {groupOpen(g) && (
            <div className="feature-switches">
              {list.map((f) =>
                kids(f).length ? (
                  <div key={f.key} className="feature-parent">
                    <label className={`perm-check ${value[f.key] ? 'on' : ''}`}>
                      <input type="checkbox" checked={!!value[f.key]} onChange={(e) => onChange({ ...value, [f.key]: e.target.checked })} />
                      <b>{f.label}</b>
                    </label>
                    {tidy && !word && (
                      <button type="button" className="feature-fold sub-text" onClick={() => setOpenKids({ ...openKids, [f.key]: !openKids[f.key] })}>
                        {openKids[f.key] ? '▾ 세부 접기' : `▸ 세부 ${kids(f).length}개`} ({kids(f).filter((k) => value[f.key] && value[k.key]).length} 켜짐)
                      </button>
                    )}
                    {kidsOpen(f) && (
                    <div className={`feature-kids ${value[f.key] ? '' : 'off'}`}>
                      {kids(f).map((k) => (
                        <label key={k.key} className={`perm-check ${value[f.key] && value[k.key] ? 'on' : ''}`}>
                          <input type="checkbox" checked={!!value[k.key]} disabled={!value[f.key]} onChange={(e) => onChange({ ...value, [k.key]: e.target.checked })} />
                          {k.label}
                        </label>
                      ))}
                      {!value[f.key] && <span className="sub-text">위 큰 기능을 켜면 세부 기능을 고를 수 있습니다</span>}
                    </div>
                    )}
                  </div>
                ) : (
                  <label key={f.key} className={`perm-check ${value[f.key] ? 'on' : ''}`}>
                    <input type="checkbox" checked={!!value[f.key]} onChange={(e) => onChange({ ...value, [f.key]: e.target.checked })} />
                    {f.label}
                  </label>
                ),
              )}
            </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
