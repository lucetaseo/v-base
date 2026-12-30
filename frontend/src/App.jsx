// 화면 전체 틀 — 주소(URL)를 보고 어떤 화면을 보여 줄지 정하고, 위쪽 메뉴를 그림
//   로그인 전: 로그인·서명·고객 화면 / 로그인 뒤: MainLayout(메뉴 + 각 화면)
import React, { Fragment, useEffect, useState } from 'react';
import { linkProps, match, navigate, useRoute } from './router.js';
import './App.css';

import { useAuth } from './auth/AuthContext.jsx';
import { API_MODE, contracts as contractsApi, materials as materialsApi } from './api/index.js';
import { ROLES, ROLE_LABELS } from './auth/permissions.js';
import { formatKoreanDate, today } from './utils/date.js';
import { usePageTitle } from './utils/title.js';
import { hasFeature } from './constants.js';

import LoginPage, { loginEntry, setLoginEntry } from './pages/LoginPage.jsx';
import SignPage from './pages/SignPage.jsx';
import CustomerApp from './pages/CustomerApp.jsx';
import EngineerApp from './pages/EngineerApp.jsx';
import ContractPage, { resetContractListView } from './pages/ContractPage.jsx';
import ConsultHome from './pages/ConsultHome.jsx';
import CustomerManagement from './components/CustomerManagement.jsx';
import ScheduleManagement from './components/ScheduleManagement.jsx';
import FairModal from './components/FairModal.jsx';
import { InstallScreen } from './components/InstallCard.jsx';
import ProgressStatus from './components/ProgressStatus.jsx';
import StatsPage from './pages/StatsPage.jsx';
import PurchasePage from './pages/PurchasePage.jsx';
import StockPage from './pages/StockPage.jsx';
import SettlePage from './pages/SettlePage.jsx';
import CallLogPage from './pages/CallLogPage.jsx';
import MaterialPage from './pages/MaterialPage.jsx';
import TodayPage from './pages/TodayPage.jsx';
import MaterialApp from './pages/MaterialApp.jsx';
import AccountManagement from './pages/AccountManagement.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import ImportPage from './pages/settings/ImportPage.jsx';
import AlimtalkSettings from './pages/settings/AlimtalkSettings.jsx';
import ContractTermsSettings from './pages/settings/ContractTermsSettings.jsx';
import AuditLogPage from './pages/settings/AuditLogPage.jsx';
import PhotoArchivePage from './pages/settings/PhotoArchivePage.jsx';
import PhotoDrivePage from './pages/settings/PhotoDrivePage.jsx';
import CompanyFilesPage from './pages/settings/CompanyFilesPage.jsx';
import BackupPage from './pages/settings/BackupPage.jsx';
import WarrantyPage from './pages/settings/WarrantyPage.jsx';
import QuickLinksPage, { QuickLinksMenu } from './pages/settings/QuickLinksPage.jsx';
import DrawingInfoPage from './pages/settings/DrawingInfoPage.jsx';
import { CannedButton } from './components/CannedMessages.jsx';
import { EngineerSettings, TeamSettings, ProductSettings, ApartmentSettings, ScheduleSettings } from './pages/settings/MasterSettings.jsx';
import BrandMark from './components/BrandMark.jsx';
import JoinPage from './pages/JoinPage.jsx';

// 메뉴 정의. 새 메뉴는 여기에 추가하고 주소(path)와 필요한 권한(perm)만 지정하면 됩니다.
const MENUS = [
  {
    key: 'contract',
    label: '계약관리',
    icon: '📝',
    perm: 'contract.view',
    path: '/contracts',
    subs: [
      { key: 'main', label: '계약관리', path: '/contracts' },
      { key: 'as', label: 'AS관리', path: '/contracts/as', feature: 'as' },
      { key: 'trash', label: '휴지통', path: '/contracts/trash', perm: 'contract.delete' },
    ],
  },
  { key: 'today', label: '오늘 할 일', icon: '✅', perm: 'contract.view', path: '/today', feature: 'todayBoard' },
  { key: 'customer', label: '계약자관리', icon: '👤', perm: 'customer.view', path: '/customers' },
  { key: 'schedule', label: '일정관리', icon: '📅', perm: 'schedule.view', path: '/schedule' },
  { key: 'calls', label: '상담내역', icon: '📞', perm: 'calllog.manage', path: '/calls', feature: 'callLog' },
  { key: 'materials', label: '자재요청', icon: '📦', anyPerm: ['material.manage', 'contract.view'], path: '/materials', feature: 'materialRequest' },
  { key: 'progress', label: '진행상황', icon: '📑', perm: 'stats.view', path: '/progress' },
  {
    key: 'stats',
    label: '통계정보',
    icon: '📊',
    perm: 'stats.view',
    path: '/stats',
    // 매입관리·재고체크는 업체 기능을 켠 곳만 (켜진 하위 메뉴가 없으면 예전처럼 통계정보 하나)
    subs: [
      { key: 'statsMain', label: '통계정보', path: '/stats', exact: true },
      { key: 'purchases', label: '매입·매출관리', path: '/stats/purchases', perm: 'purchase.manage', feature: 'purchases' },
      { key: 'stock', label: '재고체크', path: '/stats/stock', perm: 'stock.manage', feature: 'stocks' },
      { key: 'settle', label: '기사정산', path: '/stats/settle', perm: 'settle.manage', feature: 'engineerSettle' },
    ],
  },
  // 운영자 전용 (업체 관리자는 설정 > 사용자관리 에서 실장을 관리)
  { key: 'accounts', label: '업체/계정관리', icon: '🔑', visible: (u) => u.role === ROLES.SUPER, path: '/admin' },
  { key: 'alimtalk', label: '알림톡연결', icon: '💬', visible: (u) => u.role === ROLES.SUPER, path: '/admin/alimtalk' },
  { key: 'terms', label: '계약조건', icon: '📄', visible: (u) => u.role === ROLES.SUPER, path: '/admin/terms' },
  {
    key: 'setting',
    label: '설정',
    icon: '⚙️',
    always: true,
    subs: [
      { key: 'users', group: 'base', label: '사용자관리', path: '/settings/users', visible: (u) => u.role === ROLES.ADMIN },
      { key: 'engineers', group: 'base', label: '기사관리', path: '/settings/engineers', perm: 'settings.manage' },
      { key: 'teams', group: 'base', label: '팀관리', path: '/settings/teams', perm: 'settings.manage' },
      { key: 'products', group: 'base', label: '상품관리', path: '/settings/products', perm: 'settings.manage' },
      { key: 'apartments', group: 'base', label: '아파트관리', path: '/settings/apartments', perm: 'settings.manage' },
      { key: 'drawingInfo', group: 'base', label: '도면 아이콘 정보', path: '/settings/drawing-info', perm: 'settings.manage', feature: 'drawingInfo' },
      { key: 'scheduleSetting', group: 'base', label: '일정관리설정', path: '/settings/schedule', perm: 'settings.manage' },
      { key: 'import', group: 'data', label: '데이터 가져오기', path: '/settings/import', visible: (u) => u.role === ROLES.ADMIN },
      { key: 'files', group: 'data', label: '회사 자료 백업', path: '/settings/files', feature: 'companyFiles', visible: (u) => u.role === ROLES.ADMIN || u.role === ROLES.MANAGER },
      { key: 'photoArchive', group: 'data', label: '시공 사진 정리', path: '/settings/photos', feature: 'photoArchive', visible: (u) => u.role === ROLES.ADMIN },
      { key: 'photoDrive', group: 'data', label: '사진 드라이브 백업', path: '/settings/drive', feature: 'photoDrive', visible: (u) => u.role === ROLES.ADMIN },
      { key: 'backup', group: 'data', label: '전체 자료 내려받기', path: '/settings/backup', feature: 'dataExport', visible: (u) => u.role === ROLES.ADMIN },
      { key: 'warranty', group: 'data', label: 'AS 보증기간', path: '/settings/warranty', perm: 'settings.manage', feature: 'asWarranty' },
      { key: 'quickLinks', group: 'data', label: '바로가기 링크', path: '/settings/links', perm: 'settings.manage', feature: 'quickLinks' },
      { key: 'logs', group: 'mine', label: '수정로그', path: '/settings/logs', visible: (u) => u.role === ROLES.ADMIN },
      { key: 'me', group: 'mine', label: '내 정보', path: '/me' },
    ],
  },
];

// 상담실장 화면 (/업체주소/t 로 로그인): 상담홈 + 계약·계약자·일정 + 내 정보만 (통계·진행상황·설정은 숨김)
const CONSULT_MENU = { key: 'consult', label: '상담홈', icon: '🏠', path: '/consult' };
// 상담실장 화면에서 보일 메뉴
const CONSULT_KEYS = ['consult', 'today', 'contract', 'customer', 'schedule', 'calls', 'setting'];

// 설정 하위 화면
const SETTING_PAGES = {
  users: AccountManagement,
  engineers: EngineerSettings,
  teams: TeamSettings,
  products: ProductSettings,
  apartments: ApartmentSettings,
  scheduleSetting: ScheduleSettings,
  import: ImportPage,
  files: CompanyFilesPage,
  photoArchive: PhotoArchivePage,
  photoDrive: PhotoDrivePage,
  backup: BackupPage,
  quickLinks: QuickLinksPage,
  warranty: WarrantyPage,
  drawingInfo: DrawingInfoPage,
  logs: AuditLogPage,
  me: SettingsPage,
};

// 주소별로 화면 고르기 (서명·고객·설치 화면은 로그인 없이)
export default function App() {
  const route = useRoute();
  const { user, loading } = useAuth();

  // 고객 전자서명 페이지는 로그인 없이 접근 (/sign/토큰). 예전 형식(#/sign/토큰) 링크도 지원
  const legacy = window.location.hash.match(/^#\/sign\/([\w-]+)/);
  // 예전 형식 서명 링크(#/sign/…) → 새 주소로 바꿈
  useEffect(() => {
    if (legacy) navigate(`/sign/${legacy[1]}`, { replace: true });
  }, [legacy?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  const sign = match('/sign/:token', route.path);
  if (sign) return <SignPage token={sign.token} />;
  // 알림톡 버튼 링크 /e/?q=토큰 (예전 프로그램 템플릿과 같은 모양) → 계약서 확인·서명
  //   값이 비었거나 틀리면 직원 로그인 대신 '링크 오류' 안내
  if (route.path === '/e') return <SignPage token={route.query.get('q') || ''} />;
  if (legacy) return null;
  // 고객모바일: 직원 로그인과 상관없이 (/{업체}/c, 알림톡 링크 /{업체}/c/{고유값})
  //   /{업체}/c/?q=고유값 도 같음 (알림톡 버튼 링크 모양)
  const cust = route.base && (route.path === '/c' ? { token: route.query.get('q') || undefined } : match('/c/:token', route.path));
  if (cust) return <CustomerApp companyCode={route.base} token={cust.token} />;
  // 초대 링크 (기능 easyLogin): /{업체}/join/{값} — 로그인 없이 비밀번호 정하고 시작
  const join = route.base && match('/join/:token', route.path);
  if (join) return <JoinPage token={join.token} companyCode={route.base} />;
  // 앱 설치 전용 화면 (/업체?install=1 · /업체/t?install=1 · /업체/m?install=1) — 로그인 없이 그 화면 앱 설치
  if (route.base && route.query.get('install') === '1') {
    return <InstallScreen code={route.base} app={pathKind(route.path) || 'staff'} />;
  }

  if (loading) return <div className="page-loading">불러오는 중...</div>;
  if (!user) {
    // 업체 코드 없이 메뉴 주소만 친 경우(/materials, /contracts …) → 이 브라우저에서 마지막으로 쓴 업체 주소로 (/arte/materials)
    //   로그인은 업체 주소마다 따로 보관되므로, 업체 코드가 없으면 로그인 안 된 것처럼 보이기 때문
    const lastCo = !route.base && route.path !== '/' && !route.path.startsWith('/admin') ? readLastCo() : '';
    if (lastCo) return <MoveToCompany code={lastCo} />;
    const kind = pathKind(route.path) || loginEntry(); // 상담실장 탭에서 로그인이 끊기면 상담실장 로그인
    return <LoginPage key={kind} companyCode={route.base} kind={kind} />;
  }
  return <CompanyGate route={route} />;
}

// 주소로 로그인 화면 종류 알아내기 (/m 기사모바일 · /t 상담실장 · /material 자재 담당, 그 밖은 null)
const pathKind = (path) => (path === '/m' || path.startsWith('/m/') ? 'engineer' : path === '/t' ? 'manager' : path === '/material' ? 'material' : null);

// 마지막으로 쓴 업체 주소 기억 (브라우저 저장소 — 못 쓰는 환경이면 그냥 넘어감)
const LAST_CO_KEY = 'vb.lastCo';
const readLastCo = () => {
  try {
    return localStorage.getItem(LAST_CO_KEY) || '';
  } catch {
    return '';
  }
};
const saveLastCo = (code) => {
  try {
    if (code) localStorage.setItem(LAST_CO_KEY, code);
  } catch {
    /* 저장 못 해도 화면은 그대로 */
  }
};
// 지금 주소(업체 코드 없음) 그대로 업체 코드만 붙여서 옮김
function MoveToCompany({ code }) {
  useEffect(() => {
    navigate(`${window.location.pathname}${window.location.search}`, { replace: true, base: code });
  }, [code]);
  return null;
}

// 로그인한 계정의 업체 주소(/thegood/...)로 맞춰서 보여줌. 운영자는 업체 코드 없는 주소(/admin)
function CompanyGate({ route }) {
  const { user, company } = useAuth();
  const code = user.role === ROLES.SUPER ? '' : company?.code || '';
  // 다른 업체 주소(/sinhwa)로 들어오면 주소를 바꾸지 않고 그 업체 로그인 화면 (받은 링크 그대로 보이게)
  const otherCompany = route.base && route.base !== code;
  const wrongBase = !otherCompany && route.base !== code;
  // 주소의 업체 부분이 틀리면 내 업체 주소로 바꿈
  useEffect(() => {
    if (wrongBase) navigate(`${route.path}${window.location.search}`, { replace: true, base: code });
  }, [wrongBase, code, route.path]);
  // 업체 주소로 쓰고 있으면 기억 (나중에 업체 코드 없이 /materials 처럼 쳐도 이 업체 주소로)
  useEffect(() => {
    if (code && !wrongBase && !otherCompany) saveLastCo(code);
  }, [code, wrongBase, otherCompany]);
  if (otherCompany)
    return (
      <LoginPage
        companyCode={route.base}
        kind={pathKind(route.path) || 'staff'}
        signedInAs={company ? `${company.name} · ${user.name}` : user.name}
        onStay={() => navigate(route.path, { replace: true, base: code })}
      />
    );
  if (wrongBase) return null;
  if (user.role === ROLES.ENGINEER) return <EngineerApp route={route} />;
  if (route.path === '/t') return <ConsultSwitch />;
  if (route.path === '/material') return <MaterialApp />; // 자재 담당 주소 (기능 materialApp)
  return <MainLayout route={route} />;
}

// 로그인한 채로 /업체/t (상담실장 주소)를 열었을 때
//   실장(직원) 계정 → 상담실장 화면(상담홈)으로 바꿈 / 관리자 계정 → /t 는 직원 전용이라 안내 (로그아웃하고 실장으로)
function ConsultSwitch() {
  const { user, company, logout } = useAuth();
  const off = !hasFeature(company, 'manager'); // 업체 기능 스위치로 상담실장 화면을 끔
  const staff = user.role === ROLES.MANAGER && !off;
  // 실장 계정이면 상담홈으로
  useEffect(() => {
    if (!staff) return;
    setLoginEntry('manager');
    navigate('/consult', { replace: true });
  }, [staff]);
  if (staff) return null;
  return (
    <div className="login-bg">
      <div className="login-card consult-switch">
        <div className="login-left">
          <h1>상담실장 화면</h1>
          <p className="login-sub">
            지금 <b>{user.name}({ROLE_LABELS[user.role] || user.role})</b> 계정으로 로그인되어 있습니다.
            <br />
            {off ? '이 업체는 상담실장 화면을 쓰지 않습니다. 일반화면을 이용해 주세요.' : '상담실장 화면(/t)은 실장(직원) 계정 전용입니다.'}
          </p>
        </div>
        <div className="login-form">
          {!off && <button
            type="button"
            onClick={async () => {
              await logout();
              navigate('/t', { replace: true });
            }}
          >
            로그아웃하고 상담실장으로 로그인
          </button>}
          <button type="button" className="consult-switch-back" onClick={() => navigate('/', { replace: true })}>
            지금 계정으로 계속 (일반화면)
          </button>
        </div>
      </div>
    </div>
  );
}

// 주소가 어느 메뉴에 속하는지
const belongsTo = (m, path) =>
  m.key === 'setting'
    ? path.startsWith('/settings') || path === '/me'
    : m.key === 'accounts' // /admin 아래 다른 운영자 메뉴(/admin/alimtalk)와 겹치지 않게
      ? path === m.path
      : path === m.path || path.startsWith(`${m.path}/`);

// 로그인 뒤 화면: 위쪽 메뉴 + 하위 메뉴 + 지금 화면
function MainLayout({ route }) {
  const { user, company, logout, can } = useAuth();
  const { path } = route;

  // 자재요청 메뉴 빨간 숫자 (기능 materialRequest): 처리할 요청 수 — 화면을 옮길 때마다 다시 셈
  const [materialCount, setMaterialCount] = useState(0);
  const materialOn = user.role !== ROLES.SUPER && hasFeature(company, 'materialRequest') && (can('material.manage') || can('contract.view'));
  // 자재요청 처리할 수 세기 (메뉴 빨간 숫자)
  useEffect(() => {
    if (!materialOn) return;
    materialsApi
      .count()
      .then((r) => setMaterialCount(r.count))
      .catch(() => {});
  }, [materialOn, path]);
  // 이 메뉴를 볼 수 있는지 (업체 기능 스위치 · 권한)
  const allowed = (item) => {
    if (item.feature && !hasFeature(company, item.feature)) return false; // 업체 기능 스위치
    if (item.visible) return item.visible(user);
    if (item.anyPerm) return item.anyPerm.some((k) => can(k));
    return !item.perm || can(item.perm);
  };
  const consult = user.role !== ROLES.SUPER && loginEntry() === 'manager' && hasFeature(company, 'manager'); // 상담실장 주소(/t)로 들어옴
  // 보일 메뉴만 고르기 (운영자 · 상담실장 · 일반)
  const menus = (consult ? [CONSULT_MENU, ...MENUS] : MENUS)
    .filter((m) => {
      if (user.role === ROLES.SUPER) return ['accounts', 'alimtalk', 'terms', 'setting'].includes(m.key);
      if (consult) return CONSULT_KEYS.includes(m.key) && (m.always || allowed(m));
      return m.always || allowed(m);
    })
    .map((m) => ({ ...m, subs: (m.subs || []).filter(allowed) }))
    .map((m) => (consult && m.key === 'setting' ? { ...m, label: '내 정보', icon: '🙂', subs: m.subs.filter((s) => s.key === 'me') } : m))
    .map((m) => ({ ...m, path: m.path || m.subs[0]?.path }));

  // 계약자 연결 바로잡기 (동명이인 등) — 업체마다 한 번만 실제로 일함, 이미 했으면 서버가 바로 끝냄
  useEffect(() => {
    if (user.role === ROLES.SUPER || !can('contract.edit')) return;
    contractsApi.repairCustomerLinks().catch(() => {}); // 실패해도 화면 사용에는 지장 없음 (다음 로그인 때 다시)
  }, [user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [openDropdown, setOpenDropdown] = useState(null);
  const [fairOpen, setFairOpen] = useState(false); // 박람회 일정 등록 팝업
  const current = menus.find((m) => belongsTo(m, path));
  const home = menus[0]?.path || '/me';

  // 첫 화면(/) 또는 권한 없는 주소 → 기본 화면으로
  useEffect(() => {
    if (!current) navigate(home, { replace: true });
  }, [path, current?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // 메뉴 눌러 이동 (펼친 메뉴 닫기)
  const go = (to) => {
    setOpenDropdown(null);
    navigate(to);
  };

  // 로고: 어느 화면에서든 메인화면(첫 메뉴) 처음 상태로 — 검색조건·쪽 번호 초기화, 같은 화면이어도 새로 그림
  const [homeKey, setHomeKey] = useState(0);
  // 로고 눌러 처음 화면으로
  const goHome = (to) => {
    resetContractListView();
    setHomeKey((k) => k + 1);
    go(to);
  };

  // [로그아웃] → 들어왔던 로그인 화면으로
  const handleLogout = async () => {
    const back = loginEntry() === 'manager' ? '/t' : '/'; // 상담실장 탭이면 그 로그인 화면으로
    await logout();
    navigate(back, { replace: true });
  };

  const periodEnd = company?.periodEnd;
  const daysLeft = periodEnd
    ? Math.ceil((new Date(`${periodEnd}T00:00:00`) - new Date(`${today()}T00:00:00`)) / 86400000)
    : null;

  // 탭 이름: '계약관리 · 더좋은집 VerityBase', AS관리·휴지통 등 하위 메뉴면 그 이름, 운영자는 'VerityBase 운영자'
  const currentSub = current?.subs?.length > 1 ? current.subs.find((s) => (s.key === 'main' ? path === s.path || /^\/contracts\/(\d+|new)/.test(path) : s.exact ? path === s.path : path.startsWith(s.path))) : null;
  const pageName = path === '/consult' ? '상담홈' : path === '/contracts/new' ? '계약 등록' : (currentSub || current)?.label || '';
  usePageTitle(
    `${pageName ? `${pageName} · ` : ''}${company ? `${company.name} VerityBase` : 'VerityBase 운영자'}${consult ? ' (상담실장)' : ''}`,
    company ? `${company.name}${consult ? ' 상담' : ''}` : 'VerityBase 운영자',
  );

  // 화면 보기 편하게 (기능 uiTidy): 휴대폰에서 옆으로 밀리는 메뉴 줄 — 지금 메뉴가 화면 밖이면 보이는 곳으로
  const tidy = hasFeature(company, 'uiTidy');
  useEffect(() => {
    if (!tidy) return;
    const bar = document.querySelector('.app-header .main-nav-bar');
    const on = bar?.querySelector('.nav-item.active');
    if (bar && on && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = Math.max(0, on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2);
  }, [tidy, current?.key]);

  // 하위 메뉴가 지금 화면인지 (강조 표시)
  const subActive = (s) => (s.key === 'main' ? path === s.path || /^\/contracts\/(\d+|new)/.test(path) : s.exact ? path === s.path : path.startsWith(s.path));

  return (
    <div className={`app-container ${consult ? 'consult-mode' : ''} ${tidy ? 'ui-tidy' : ''}`}>
      <header className="app-header">
        <a className="brand-logo" {...linkProps(home, goHome)} title="메인화면">
          <BrandMark />
          <span className="logo-text">{company ? `${company.name} VerityBase` : 'VerityBase 운영자'}</span>
        </a>
        <nav className="main-nav-bar">
          {menus.map((m) => (
            <div
              key={m.key}
              className={`nav-item ${current?.key === m.key ? 'active' : ''}`}
              onMouseEnter={() => m.subs.length > 1 && setOpenDropdown(m.key)}
              onMouseLeave={() => setOpenDropdown(null)}
            >
              <a className="nav-link" {...linkProps(m.path, go)}>
                <div className="nav-icon">{m.icon}</div>
                <span className="nav-label">
                  {m.label}
                  {m.key === 'materials' && materialCount > 0 && <b className="nav-badge">{materialCount}</b>}
                </span>
              </a>
              {openDropdown === m.key && (
                <div className="dropdown-menu">
                  {m.subs.map((s) => (
                    <a key={s.key} className={`dropdown-item ${subActive(s) ? 'active-sub' : ''}`} {...linkProps(s.path, go)}>
                      {s.label}
                    </a>
                  ))}
                </div>
              )}
            </div>
          ))}
        </nav>
      </header>

      {fairOpen && <FairModal onSaved={() => window.dispatchEvent(new Event('vb:fairs-changed'))} onClose={() => setFairOpen(false)} />}
      <div className="sub-header">
        <div className="quick-btn-group">
          {can('contract.create') && (
            <a className="btn-quick blue" {...linkProps('/contracts/new', go)}>
              + 계약 등록
            </a>
          )}
          {can('fair.manage') && hasFeature(company, 'fair') && (
            <button type="button" className="btn-quick green" onClick={() => setFairOpen(true)}>
              🎪 박람회 일정 등록
            </button>
          )}
          {hasFeature(company, 'quickLinks') && <QuickLinksMenu links={company?.quickLinks} />}
          {hasFeature(company, 'cannedMessages') && <CannedButton />}
        </div>
        <div className="welcome">
          {API_MODE === 'demo' && (
            <span className="demo-badge" title="서버 연결 전: 입력한 데이터는 이 브라우저에만 저장됩니다">
              데모 모드 · 브라우저 저장
            </span>
          )}
          <span className="welcome-date">{formatKoreanDate(today())}</span>
          <span className="welcome-name">
            {user.name}({ROLE_LABELS[user.role]})<span className="welcome-tail">님 환영합니다.</span>
          </span>
          {daysLeft !== null && daysLeft <= 14 && (
            <span className="period-warning">이용기간 만료 {daysLeft}일 전 ({periodEnd})</span>
          )}
          <button type="button" className="btn-logout" onClick={handleLogout}>
            로그아웃
          </button>
        </div>
      </div>

      {/* 하위 메뉴 탭 (휴대폰에서도 이동할 수 있도록 화면에 표시) */}
      {current && current.subs.length > 1 && (
        <div className="sub-nav">
          {current.subs.map((s, i, arr) => (
            <Fragment key={s.key}>
              {/* 설정 탭 묶음 사이 구분선: 기본 정보 | 자료·백업 | 기록·내 정보 */}
              {i > 0 && s.group && arr[i - 1].group && s.group !== arr[i - 1].group && <span className="sub-nav-sep" aria-hidden="true" />}
              <a className={subActive(s) ? 'active' : ''} {...linkProps(s.path, go)}>
                {s.label}
              </a>
            </Fragment>
          ))}
        </div>
      )}

      <main className="content" key={homeKey}>
        {current?.key === 'consult' && <ConsultHome />}
        {current?.key === 'today' && <TodayPage />}
        {current?.key === 'contract' && <ContractPage route={route} />}
        {current?.key === 'customer' && <CustomerManagement route={route} />}
        {current?.key === 'schedule' && <ScheduleManagement />}
        {current?.key === 'calls' && <CallLogPage />}
        {current?.key === 'materials' && <MaterialPage onCount={setMaterialCount} />}
        {current?.key === 'progress' && <ProgressStatus />}
        {current?.key === 'stats' && <StatsSubPage path={path} subs={current.subs} />}
        {current?.key === 'accounts' && <AccountManagement />}
        {current?.key === 'alimtalk' && <AlimtalkSettings />}
        {current?.key === 'terms' && <ContractTermsSettings />}
        {current?.key === 'setting' && <SettingPage path={path} subs={current.subs} />}
      </main>
    </div>
  );
}

// 통계정보 하위 화면 (기능·권한 없는 하위 메뉴 주소는 통계정보로)
function StatsSubPage({ path, subs }) {
  const has = (key) => subs.some((s) => s.key === key);
  if (path.startsWith('/stats/purchases') && has('purchases')) return <PurchasePage />;
  if (path.startsWith('/stats/stock') && has('stock')) return <StockPage />;
  if (path.startsWith('/stats/settle') && has('settle')) return <SettlePage />;
  return <StatsPage />;
}

// 설정 하위 화면 고르기 (없는 주소면 첫 하위 화면으로)
function SettingPage({ path, subs }) {
  const sub = subs.find((s) => path === s.path || path.startsWith(`${s.path}/`));
  useEffect(() => {
    if (!sub && subs[0]) navigate(subs[0].path, { replace: true });
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sub) return null;
  const Page = SETTING_PAGES[sub.key];
  return <Page path={path} />;
}
