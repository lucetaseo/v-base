// 자재 담당 전용 화면 (/업체주소/material, 기능 materialApp)
//   자재 배송 직원은 이 주소로 로그인하면 다른 메뉴 없이 자재 요청만 봄 (휴대폰 기준 · 앱으로 설치 가능)
//   탭: 자재 요청 (처리할 것 / 끝난 것) · 특이 자재 달력 (기능 materialCalendar) · 앱 설치
//   로그인은 일반 화면·상담실장·기사모바일과 따로 (같은 휴대폰에서 섞이지 않게 — api/sessionSlots.js 'mat' 칸)
import React, { useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { API_MODE } from '../api/index.js';
import { navigate } from '../router.js';
import { currentHasFeature } from '../constants.js';
import { usePageTitle } from '../utils/title.js';
import MaterialPage from './MaterialPage.jsx';
import SpecialMaterialCalendar from '../components/SpecialMaterialCalendar.jsx';
import InstallCard from '../components/InstallCard.jsx';

export default function MaterialApp() {
  const { user, company, can, logout } = useAuth();
  const [tab, setTab] = useState('list');
  const [count, setCount] = useState(0);
  usePageTitle(`자재 담당 · ${company?.name || ''} VerityBase`, `${company?.name || ''} 자재`);
  const on = currentHasFeature('materialApp');
  const allowed = on && can('material.manage');
  const calendarOn = currentHasFeature('materialCalendar');

  // [로그아웃] → 자재 담당 로그인 화면으로
  const out = async () => {
    await logout();
    navigate('/material', { replace: true });
  };

  return (
    <div className="engineer-app material-app">
      <header className="engineer-header">
        <div>
          <strong>{company?.name} 자재 담당</strong>
          <div className="sub-text light">{user.name}님</div>
          {API_MODE === 'demo' && <div className="demo-badge engineer">데모 모드 · 이 기기에만 저장</div>}
        </div>
        <button type="button" className="btn-logout" onClick={out}>
          로그아웃
        </button>
      </header>
      {!allowed ? (
        <div className="engineer-body">
          <p className="no-data">
            {on ? "이 주소는 자재 담당 전용입니다. 관리자에게 '자재 요청 처리' 권한을 받아 주세요." : '이 업체는 자재 담당 주소를 쓰지 않습니다.'}
          </p>
          <button type="button" className="btn-dark-lg sm" onClick={() => navigate('/', { replace: true })}>
            일반 화면으로
          </button>
        </div>
      ) : (
        <>
          <nav className="engineer-tabs">
            <button type="button" className={tab === 'list' ? 'active' : ''} onClick={() => setTab('list')}>
              자재 요청{count > 0 && <b className="nav-badge">{count}</b>}
            </button>
            {calendarOn && (
              <button type="button" className={tab === 'calendar' ? 'active' : ''} onClick={() => setTab('calendar')}>
                특이 자재 달력
              </button>
            )}
            <button type="button" className={tab === 'install' ? 'active' : ''} onClick={() => setTab('install')}>
              앱 설치
            </button>
          </nav>
          <div className="material-app-body">
            {tab === 'calendar' && calendarOn ? (
              <SpecialMaterialCalendar />
            ) : tab === 'install' ? (
              <div className="engineer-body">
                <InstallCard code={company?.code} app="material" />
              </div>
            ) : (
              <MaterialPage onCount={setCount} standalone />
            )}
          </div>
        </>
      )}
    </div>
  );
}
