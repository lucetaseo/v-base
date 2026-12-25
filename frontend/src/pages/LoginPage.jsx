// 로그인 화면 (업체 주소별 · 일반 / 상담실장 / 기사모바일)
import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { API_MODE, companies } from '../api/index.js';
import { usePageTitle } from '../utils/title.js';
import { today } from '../utils/date.js';
import { setTabApp, tabApp } from '../api/sessionSlots.js';
import BrandMark from '../components/BrandMark.jsx';

// companyCode: 업체 주소(veritybase.vercel.app/업체주소)로 들어오면 그 업체 로그인 화면
// kind: 로그인 주소별 화면
//   'engineer' /업체주소/m  기사모바일 (기사 계정만)
//   'manager'  /업체주소/t  상담실장 (직원 계정만, 로그인 뒤 화면은 일반화면과 같음)
//   'material' /업체주소/material  자재 담당 (직원 계정 + '자재 요청 처리' 권한, 자재 요청 화면만)
//   'staff'    /업체주소    일반화면 (관리자·실장, 없으면 기사)
//   기사 아이디와 직원 아이디가 같아도 로그인하는 주소로 구분됨
const KINDS = {
  engineer: { label: '기사모바일', sub: '시공기사 전용 · 내 일정 확인과 완료 보고' },
  manager: { label: '상담실장', sub: '상담 실장 전용 · 계약 등록과 상담 관리' },
  material: { label: '자재 담당', sub: '자재 담당 전용 · 자재 요청 접수와 발송 처리' },
  staff: { label: '일반화면', sub: '전자계약 · 시공일정 관리 (관리자 · 실장)' },
};
// 쉬운 로그인이 켜진 업체의 일반 주소: 누구나 여기서 로그인
const EASY_STAFF = { label: '로그인', sub: '관리자 · 실장 · 기사 · 자재 담당 모두 이 주소에서 로그인하면 내 화면으로 바로 갑니다' };
// 예전에 기억해 두던 아이디는 지움 (아이디 자동 저장 기능 없앰 — 같은 기기를 여럿이 쓰는 경우)
try {
  ['lastLoginId', 'lastLoginId.engineer'].forEach((k) => localStorage.removeItem(k));
} catch {
  // 저장소를 못 쓰는 브라우저면 지울 것도 없음
}
// 이 탭이 어느 로그인 주소로 들어왔는지 (일반 / 상담실장 /t / 기사모바일 /m) — 탭마다 따로 (sessionSlots.js)
//   상담실장 화면 메뉴, 로그아웃 뒤 돌아갈 로그인 화면, 서버에 보낼 로그인 칸에 씀
export const setLoginEntry = (kind) => setTabApp(kind);
// 이 탭의 로그인 종류 (일반 · 상담실장 · 기사모바일)
export const loginEntry = () => tabApp();

// signedInAs: 다른 업체 계정으로 로그인된 채 이 업체 주소로 들어온 경우 (onStay: 원래 계정 화면으로)
export default function LoginPage({ companyCode = '', kind = 'staff', signedInAs = '', onStay }) {
  const { login } = useAuth();
  const [company, setCompany] = useState(undefined); // undefined: 확인 중, null: 없는 주소
  // 쉬운 로그인 (기능 easyLogin): 일반 주소 하나로 모두 로그인 → 계정에 맞는 화면으로 (AuthContext.login)
  const easy = !!company?.easyLogin;
  const { label, sub: subText } = easy && kind === 'staff' ? EASY_STAFF : KINDS[kind] || KINDS.staff;
  // 업체 주소로 들어오면 그 업체의 공개 정보(이름 등)를 불러와 보여 줌
  useEffect(() => {
    if (!companyCode) return;
    companies.publicInfo(companyCode).then(setCompany).catch(() => setCompany(null));
  }, [companyCode]);
  // 탭 이름: 업체 주소 없으면 운영자 로그인
  const shortName = !companyCode ? 'VerityBase 운영자' : `${company?.name || ''} ${kind === 'engineer' ? '기사' : kind === 'manager' ? '상담' : kind === 'material' ? '자재' : ''}`.trim();
  usePageTitle(companyCode ? `${label} 로그인 · ${company?.name ? `${company.name} ` : ''}VerityBase` : 'VerityBase 운영자 로그인', shortName);
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showPw, setShowPw] = useState(false); // 비밀번호 보기/숨기기
  const pwRef = useRef(null);
  const badCode = !!companyCode && company === null; // 없는 업체 주소 → 입력 잠금
  // [로그인]: 아이디·비밀번호 확인 → 서버 로그인 → 실패하면 화면에 이유 표시
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!loginId.trim() || !password) {
      setError('아이디와 비밀번호를 입력해 주세요.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      setTabApp(kind); // 이 탭의 로그인 칸 = 로그인 화면 종류
      await login(loginId, password, companyCode, kind);
    } catch (err) {
      setError(err.message);
      setSubmitting(false);
      // 틀린 비밀번호는 비우고 바로 다시 칠 수 있게 그 칸으로
      setPassword('');
      setTimeout(() => pwRef.current?.focus(), 0);
    }
  };

  return (
    <div className="login-bg">
      {/* 화면별 색: 일반 파랑 · 기사 주황 · 상담 초록 (앱 아이콘과 같은 색) */}
      <div className={`login-card login-${kind}`}>
        <div className="login-left">
          <BrandMark className="large" />
          <h1>{company ? `${company.name} VerityBase` : 'VerityBase'}</h1>
          <p className="login-kind">{label}</p>
          <p className="login-sub">{subText}</p>
          {company?.periodEnd && <UsePeriod start={company.periodStart} end={company.periodEnd} />}
          {companyCode && company === null && <p className="login-error">존재하지 않는 업체 주소입니다 ({companyCode}). 주소를 확인해 주세요.</p>}
        </div>

        <form className="login-form" onSubmit={handleSubmit}>
          <fieldset className="login-fields" disabled={badCode}>
            <input
              type="text"
              placeholder="아이디 입력"
              value={loginId}
              onChange={(e) => setLoginId(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
            />
            <div className="login-pw">
              <input
                ref={pwRef}
                type={showPw ? 'text' : 'password'}
                placeholder="비밀번호 입력"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
              <button type="button" className="login-pw-toggle" onClick={() => setShowPw(!showPw)} aria-label={showPw ? '비밀번호 숨기기' : '비밀번호 보기'}>
                {showPw ? '숨기기' : '보기'}
              </button>
            </div>
            <button type="submit" className="login-submit" disabled={submitting || badCode}>
              {submitting ? '로그인 중...' : '로그인'}
            </button>
          </fieldset>
          {error && <p className="login-error">{error}</p>}
          {easy && kind !== 'staff' && <p className="login-hint">다른 종류의 계정이어도 그대로 로그인하면 내 화면으로 옮겨 드립니다.</p>}
          {signedInAs && (
            <p className="login-other">
              지금 {signedInAs} 계정으로 로그인되어 있습니다. 이 업체 계정으로 로그인하면 바뀝니다.{' '}
              <button type="button" className="login-stay" onClick={onStay}>
                원래 계정 화면으로
              </button>
            </p>
          )}
        </form>

        <div className="login-footer">
          ⓘ 계정 발급 및 이용기간 문의: <a className="login-tel" href="tel:010-2479-4510">010-2479-4510</a> &nbsp; ⓒ VerityBase. ALL RIGHTS RESERVED
        </div>

        {API_MODE === 'demo' && (
          <div className="login-demo">
            테스트 계정 — 운영자: super / super1234 · 관리자: admin / admin1234 · 실장: manager / manager1234 · 기사: gong / gong1234
            <br />
            ⚠ 데모 모드: 입력한 내용이 이 기기에만 저장됩니다. 서버 연결 상태는 <a href="/api/rpc" target="_blank" rel="noreferrer">/api/rpc</a> 에서 확인하세요.
          </div>
        )}
      </div>
    </div>
  );
}

// 이용기간: 언제까지 쓸 수 있는지 + 남은 날 (만료·시작 전이면 그렇게 표시)
function UsePeriod({ start, end }) {
  const t = today();
  const days = Math.round((Date.parse(end) - Date.parse(t)) / 86400000);
  let note = `남은 기간 ${days}일`;
  if (start && t < start) note = `${start}부터 사용 가능`;
  else if (days < 0) note = '이용기간 만료';
  else if (days === 0) note = '오늘까지';
  return (
    <p className={`login-period ${days < 0 ? 'expired' : days <= 30 ? 'soon' : ''}`}>
      사용 가능 기간 <b>{start ? `${start} ~ ` : '~ '}{end}</b> 까지 · {note}
    </p>
  );
}
