// 초대 링크 화면 /업체/join/값 (기능 easyLogin) — 로그인 없이
//   1) 누구의 초대인지 보여 주고 비밀번호(아이디 없는 기사는 아이디도) 정하기
//   2) [시작하기] → 바로 로그인 → 휴대폰 홈 화면 앱 설치 안내 → [바로 시작] 으로 내 화면
import React, { useEffect, useState } from 'react';
import { auth } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { setTabApp } from '../api/sessionSlots.js';
import { navigate } from '../router.js';
import { usePageTitle } from '../utils/title.js';
import { APP_PATH } from '../utils/loginTarget.js';
import { appUrl, setAppManifest } from '../utils/install.js';
import BrandMark from '../components/BrandMark.jsx';
import InstallCard from '../components/InstallCard.jsx';

const APP_NAME = { staff: '일반 화면', manager: '상담실장', engineer: '기사모바일', material: '자재 담당' };

export default function JoinPage({ token, companyCode = '' }) {
  const { refresh } = useAuth();
  const [info, setInfo] = useState(undefined); // undefined: 확인 중 / null: 못 씀
  const [error, setError] = useState('');
  const [form, setForm] = useState({ loginId: '', password: '', password2: '' });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  usePageTitle(info?.companyName ? `${info.companyName} 시작하기` : 'VerityBase 시작하기', '시작하기');
  // 링크 확인
  useEffect(() => {
    auth
      .inviteInfo(token)
      .then(setInfo)
      .catch((e) => {
        setError(e.message);
        setInfo(null);
      });
  }, [token]);

  // [시작하기]: 비밀번호 정하고 로그인 (그 화면의 로그인 칸에)
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (info.needLoginId && !/^[a-zA-Z0-9_.-]{3,20}$/.test(form.loginId.trim())) return setError('아이디는 영문/숫자 3~20자로 정해 주세요.');
    if (form.password.length < 4) return setError('비밀번호는 4자 이상으로 정해 주세요.');
    if (form.password !== form.password2) return setError('비밀번호 두 칸이 서로 다릅니다.');
    setBusy(true);
    try {
      setTabApp(info.app);
      await auth.acceptInvite(token, { loginId: form.loginId.trim(), password: form.password });
      setAppManifest(info.companyCode, info.app); // 여기서 설치하면 그 화면 앱(기사모바일 등)으로 설치되게
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  // 내 화면으로 (로그인 상태를 다시 읽고 그 주소로)
  const start = async () => {
    navigate(APP_PATH[info.app], { replace: true, base: info.companyCode });
    await refresh();
  };

  return (
    <div className="login-bg">
      <div className="join-card">
        <BrandMark className="large" />
        {info === undefined && <p>초대 링크 확인 중...</p>}
        {info === null && (
          <>
            <h1>링크를 쓸 수 없습니다</h1>
            <p className="login-error">{error}</p>
            {companyCode && (
              <a className="join-submit join-link" href={appUrl(companyCode, 'staff')}>
                이미 비밀번호를 정했다면 로그인하기 →
              </a>
            )}
          </>
        )}
        {info && !done && (
          <form onSubmit={submit} className="join-form">
            <h1>{info.companyName}</h1>
            <p className="join-hello">
              <b>{info.name}</b>님, 환영합니다! <span className="join-app">{APP_NAME[info.app]}</span>
            </p>
            <p className="sub-text">앞으로 쓸 {info.needLoginId ? '아이디와 ' : ''}비밀번호를 정하면 바로 시작합니다.</p>
            {info.needLoginId ? (
              <label>
                아이디 (영문·숫자)
                <input value={form.loginId} onChange={(e) => setForm({ ...form, loginId: e.target.value })} autoComplete="username" autoCapitalize="off" autoFocus />
              </label>
            ) : (
              <label>
                아이디
                <input value={info.loginId} readOnly autoComplete="username" />
              </label>
            )}
            <label>
              비밀번호 (4자 이상)
              <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" autoFocus={!info.needLoginId} />
            </label>
            <label>
              비밀번호 한 번 더
              <input type="password" value={form.password2} onChange={(e) => setForm({ ...form, password2: e.target.value })} autoComplete="new-password" />
            </label>
            {error && <p className="login-error">{error}</p>}
            <button type="submit" className="join-submit" disabled={busy}>
              {busy ? '준비 중...' : '시작하기'}
            </button>
          </form>
        )}
        {info && done && (
          <div className="join-done">
            <h1>준비 완료 ✔</h1>
            <p>
              다음부터는 아래 주소에서 아이디 <b>{form.loginId.trim() || info.loginId}</b>로 로그인하면 됩니다.
            </p>
            <p className="join-url">{appUrl(info.companyCode, 'staff')}</p>
            <p className="sub-text">휴대폰 홈 화면에 앱으로 설치해 두면 다음부터 아이콘 한 번으로 열립니다.</p>
            <InstallCard code={info.companyCode} app={info.app} others={false} />
            <button type="button" className="join-submit" onClick={start}>
              바로 시작 →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
