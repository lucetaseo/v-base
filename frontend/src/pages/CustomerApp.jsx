// 고객 확인 화면 (고객모바일) — 내 계약·시공 일정·도면·문서·영수증 요청
import React, { useEffect, useState } from 'react';
import { usePageTitle } from '../utils/title.js';
import { companies as companyApi, customerApp } from '../api/index.js';
import { timeLabel } from '../utils/contract.js';
import { formatPhone, won } from '../utils/format.js';
import { formatKoreanDate } from '../utils/date.js';
import { navigate } from '../router.js';
import DrawingEditor from '../components/DrawingEditor.jsx';
import StatementModal from '../components/StatementModal.jsx';
import WorkConfirm from '../components/WorkConfirm.jsx';
import { downloadDrawing } from '../utils/drawingImage.js';
import { iconImages, setIconImages, setViewerSymbols } from '../utils/drawingSymbols.js';
import { compressImage } from '../utils/image.js';
import BrandMark from '../components/BrandMark.jsx';
import ProductCard from '../components/ProductCard.jsx';

// 고객모바일 (/{업체}/c, 알림톡 링크 /{업체}/c/{고유값})
//   - 링크로 들어오면 입력 없이 바로 로그인
//   - 직접 들어오면 이름 + 휴대폰번호 (아이디저장 / 자동로그인은 이 기기에만 저장)
const CIRCLED = ['①', '②', '③', '④'];
// 이 기기에 저장해 둘 이름 (업체마다)
const memKey = (code) => `vb.customer.${code}`;
// 이 기기에 저장해 둔 이름·자동로그인 꺼내기
const readMem = (code) => {
  try {
    return JSON.parse(localStorage.getItem(memKey(code)) || '{}');
  } catch {
    return {};
  }
};
// 이 기기에 저장 (v 가 없으면 지움)
const writeMem = (code, v) => {
  try {
    if (v) localStorage.setItem(memKey(code), JSON.stringify(v));
    else localStorage.removeItem(memKey(code));
  } catch {
    /* 저장 안 되는 브라우저는 무시 */
  }
};

// 고객 화면 (token: 알림톡·문자 링크의 고유값)
export default function CustomerApp({ companyCode, token }) {
  const [data, setData] = useState(null);
  const [checking, setChecking] = useState(true);
  const [companyName, setCompanyName] = useState('');
  const [linkOnly, setLinkOnly] = useState(false); // 기능 customerLinkOnly: 이름·전화번호 로그인 없음 (받은 링크로만)
  const [error, setError] = useState('');

  // 업체 이름·안내 등 공개 정보 불러오기
  useEffect(() => {
    companyApi
      .publicInfo(companyCode)
      .then((c) => {
        setCompanyName(c?.name || '');
        setLinkOnly(!!c?.linkOnly);
      })
      .catch(() => {});
  }, [companyCode]);

  // 들어올 때 로그인: 링크 고유값 → 이미 로그인된 상태 → 이 기기 자동로그인 순으로 확인
  useEffect(() => {
    let alive = true;
    const done = (d, via = 'open') => {
      if (d?.company?.logVisits) customerApp.recordVisit(via, via === 'link' ? token : '').catch(() => {}); // 접근 기록 (기능 customerAccessLog) — 링크는 링크 값으로
      return alive && (setData(d), setChecking(false));
    };
    const fail = (e) => alive && (setError(e?.message || ''), setChecking(false));
    (async () => {
      if (token) {
        try {
          const d = await customerApp.linkLogin(token, companyCode);
          navigate('/c', { replace: true }); // 주소창에 고유값이 남지 않게
          return done(d, 'link');
        } catch (e) {
          navigate('/c', { replace: true });
          return fail(e);
        }
      }
      try {
        return done(await customerApp.me());
      } catch {
        const mem = readMem(companyCode);
        if (mem.auto && mem.name && mem.phone) {
          try {
            return done(await customerApp.login(companyCode, mem.name, mem.phone), 'login');
          } catch {
            /* 자동로그인 실패 → 입력 화면 */
          }
        }
        if (alive) setChecking(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [companyCode, token]);

  // 로그아웃 (아이디 저장만 켜 두었으면 이름은 남김)
  const logout = async () => {
    await customerApp.logout().catch(() => {});
    const mem = readMem(companyCode);
    writeMem(companyCode, mem.saveName ? { saveName: true, name: mem.name } : null);
    setData(null);
  };

  const title = companyName || data?.company.name || '';
  usePageTitle(`내 계약 확인 · ${title || 'VerityBase'}`, title ? `${title} 내 계약` : '내 계약');
  if (checking) return <div className="page-loading">불러오는 중...</div>;
  return (
    <div className="cust-app">
      <header className="cust-head">
        <BrandMark />
        <div>
          <strong>{title}</strong>
          <div>고객모바일</div>
        </div>
        {data && (
          <button type="button" className="btn-logout" onClick={logout}>
            로그아웃
          </button>
        )}
      </header>
      {data ? (
        <MyContracts data={data} onChanged={setData} />
      ) : linkOnly ? (
        <LinkOnlyNotice notice={error} />
      ) : (
        <CustomerLogin companyCode={companyCode} notice={error} onLogin={setData} />
      )}
      <footer className="cust-foot">ⓒ VerityBase. ALL RIGHTS RESERVED</footer>
    </div>
  );
}

// 받은 링크로만 들어오는 업체 (기능 customerLinkOnly): 입력 칸 없이 안내만
function LinkOnlyNotice({ notice }) {
  return (
    <div className="cust-login cust-linkonly">
      <div className="cust-linkonly-icon">🔒</div>
      {notice && <p className="login-error">{notice}</p>}
      <p>
        고객님 계약은 <b>알림톡·문자로 받은 링크</b>로 확인하실 수 있습니다.
      </p>
      <p className="sub-text">링크는 고객님마다 따로 만들어지며, 보낸 날부터 일정 기간만 열립니다. 링크가 없거나 기간이 지났으면 업체에 다시 보내 달라고 요청해 주세요.</p>
    </div>
  );
}

// 이름 + 휴대폰번호 로그인 칸
function CustomerLogin({ companyCode, notice, onLogin }) {
  const mem = readMem(companyCode);
  const [name, setName] = useState(mem.saveName || mem.auto ? mem.name || '' : '');
  const [phone, setPhone] = useState('');
  const [saveName, setSaveName] = useState(!!mem.saveName);
  const [auto, setAuto] = useState(!!mem.auto);
  const [error, setError] = useState(notice);
  const [busy, setBusy] = useState(false);

  // [확인]: 이름·번호로 로그인 (아이디 저장·자동로그인 기억)
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const d = await customerApp.login(companyCode, name, phone);
      writeMem(companyCode, auto ? { auto: true, saveName, name, phone } : saveName ? { saveName: true, name } : null);
      if (d?.company?.logVisits) customerApp.recordVisit('login').catch(() => {}); // 접근 기록 (기능 customerAccessLog)
      onLogin(d);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form className="cust-login" onSubmit={submit}>
      <input className="input-text" placeholder="이름" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
      <input
        className="input-text"
        placeholder="휴대폰번호"
        inputMode="tel"
        value={phone}
        onChange={(e) => setPhone(formatPhone(e.target.value))}
        autoComplete="tel"
        required
      />
      <div className="cust-checks">
        <label>
          <input type="checkbox" checked={saveName} onChange={(e) => setSaveName(e.target.checked)} /> 아이디저장
        </label>
        <label>
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> 자동로그인
        </label>
      </div>
      {error && <p className="login-error">{error}</p>}
      <button type="submit" className="btn-confirm big" disabled={busy}>
        {busy ? '확인 중...' : '로그인'}
      </button>
      <p className="sub-text">계약하신 분의 이름과 휴대폰번호로 확인합니다. 카카오 알림톡의 버튼을 누르면 입력 없이 바로 들어옵니다.</p>
    </form>
  );
}

// 고객에게 보일 진행 단계 이름
const STEP_LABEL = (c) => (c.status === '취소' ? '취소' : c.status === '시공완료' ? '시공완료' : c.schedules.some((s) => s.assigneeName) ? '기사배정' : '접수');

// 내 계약 카드들 (계약마다 일정·금액·도면·문서·영수증 요청)
function MyContracts({ data, onChanged }) {
  setViewerSymbols(data.company.drawingSymbols); // 도면 아이콘 그림 (기능 drawingSymbols) — 도면·내려받는 그림을 그리기 전에
  if (!data.contracts.length) return <p className="no-data">확인할 계약이 없습니다.</p>;
  return (
    <div className="cust-body">
      <p className="cust-hello">
        <b>{data.customer.name}</b>님의 계약 {data.contracts.length}건
      </p>
      {data.company.help && !data.company.scheduleText && <CustCalendar contracts={data.contracts} />}
      {data.contracts.map((c) => (
        <section key={c.id} className="cust-card">
          <div className="cust-card-top">
            <span className="status-chip st-blue">{c.category}{c.workType && c.workType !== '시공' ? ` · ${c.workType}` : ''}</span>
            <span className="sub-text">{c.brand} · 계약일 {c.contractDate}</span>
            <span className={`cust-step ${c.status === '취소' ? 'canceled' : c.status === '시공완료' ? 'done' : ''}`}>{STEP_LABEL(c)}</span>
          </div>
          <div className="bold-text">{c.address}</div>

          <table className="cust-table">
            <tbody>
              {c.scheduleText && (
                <tr>
                  <th>{c.scheduleHidden ? '시공 일정' : '조명 시공일'}</th>
                  <td colSpan={2}>
                    {c.scheduleHidden
                      ? '담당자가 따로 연락드립니다.'
                      : c.schedules.length
                        ? c.schedules.map((s, i) => (
                            <div key={i} className="bold-text">
                              {formatKoreanDate(s.date)} {timeLabel(s) || ''} {s.done && <span className="text-done">완료</span>}
                            </div>
                          ))
                        : '날짜가 정해지면 안내드립니다.'}
                  </td>
                </tr>
              )}
              {!c.scheduleText && c.schedules.map((s, i) => (
                <tr key={i}>
                  <th>{CIRCLED[i] || `${i + 1}`} 시공</th>
                  <td>
                    {s.date ? `${formatKoreanDate(s.date)} ${timeLabel(s) || ''}` : '일정 협의 중'}
                    {s.assigneeName && <div className="sub-text">담당 기사 {s.assigneeName}</div>}
                  </td>
                  <td className="nowrap">{s.done ? <span className="text-done">완료</span> : ''}</td>
                </tr>
              ))}
              <tr>
                <th>시공 내용</th>
                <td colSpan={2}>
                  {c.lineItems.map((l, i) => (
                    <div key={i}>
                      {l.name}
                      {l.qty > 1 && ` x${l.qty}`}
                    </div>
                  ))}
                  {c.items && <div className="pre-wrap sub-text">{c.items}</div>}
                </td>
              </tr>
              <tr>
                <th>계약금액</th>
                <td colSpan={2}>
                  <b>{won(c.amounts.actual)}원</b>
                  {c.amounts.discount > 0 && <span className="sub-text"> (할인 {won(c.amounts.discount)}원)</span>}
                </td>
              </tr>
              <tr>
                <th>결제</th>
                <td colSpan={2}>
                  {c.amounts.deposit > 0 && <div>계약금 {won(c.amounts.deposit)}원</div>}
                  <div className={c.amounts.balance > 0 ? 'text-red bold-text' : 'text-done'}>
                    {c.amounts.balance > 0 ? `남은 잔금 ${won(c.amounts.balance)}원` : '완납'}
                  </div>
                  {c.bank && <BankLine text={c.bank} />}
                </td>
              </tr>
            </tbody>
          </table>

          {c.customerNote && (
            <div className="doc-customer-note">
              <h4>안내사항</h4>
              <p className="pre-wrap">{c.customerNote}</p>
            </div>
          )}

          {/* 설치 진행 (기능 customerInstall): 기사가 도면에서 설치 체크한 수 */}
          {c.install && (
            <div className="cust-install">
              <div className="cust-install-top">
                <b>🔧 설치 진행</b>
                <span>
                  {c.install.done >= c.install.total ? '모두 설치 완료' : `${c.install.done} / ${c.install.total}개 설치`}
                </span>
              </div>
              <div className="cust-install-bar">
                <i style={{ width: `${Math.round((c.install.done / c.install.total) * 100)}%` }} />
              </div>
            </div>
          )}
          {/* 시공 확인 서명 (기능 workConfirm): 시공이 모두 끝난 계약 */}
          <WorkConfirm
            side="customer"
            confirm={c.confirm}
            customerName={data.customer.name}
            save={async (v) => {
              const nc = await customerApp.confirmWork(c.id, v);
              onChanged({ ...data, contracts: data.contracts.map((x) => (x.id === nc.id ? nc : x)) });
            }}
          />
          {c.drawingCount > 0 && <CustDrawings contractId={c.id} count={c.drawingCount} />}
          {c.docCount > 0 && <CustDocs contractId={c.id} count={c.docCount} />}
          {c.tax && (c.tax.kinds || [1]).length > 0 && c.status !== '취소' && (
            <CustTax
              contract={c}
              onSaved={(nc) => onChanged({ ...data, contracts: data.contracts.map((x) => (x.id === nc.id ? nc : x)) })}
            />
          )}

          <div className="cust-actions">
            {c.esign.token ? (
              <a className={`btn-confirm ${c.esign.status === '서명완료' ? 'outline' : ''}`} href={`/sign/${c.esign.token}`}>
                {c.esign.status === '서명완료' ? '계약서 보기 (서명완료)' : '✍ 계약서 확인 · 서명하기'}
              </a>
            ) : (
              <span className="sub-text">계약서는 준비되면 알림톡으로 보내드립니다.</span>
            )}
          </div>
        </section>
      ))}
      {data.company.help && <CustHelp help={data.company.help} />}
    </div>
  );
}

// 현금영수증 · 세금계산서 요청 (기능 taxRequest): 요청하면 업체 계약 현황에 바로 표시 → 업체가 발급 후 '발급 완료'
function CustTax({ contract, onSaved }) {
  const req = contract.tax.request;
  const kinds = contract.tax.kinds || ['현금영수증', '세금계산서']; // 업체가 받는 종류 (세부 기능)
  const certOn = contract.tax.cert !== false; // 사업자등록증 사진 받기
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState(req?.kind && kinds.includes(req.kind) ? req.kind : kinds[0] || '현금영수증');
  const [number, setNumber] = useState(req?.number || '');
  const [name, setName] = useState(req?.name || '');
  const [email, setEmail] = useState(req?.email || '');
  const [memo, setMemo] = useState(req?.memo || '');
  const [photo, setPhoto] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 사업자등록증 사진 고르기 (줄여서)
  const pick = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      setPhoto(await compressImage(f, { maxSize: 1600, maxBytes: 500 * 1024 }));
    } catch (err) {
      setError(err.message);
    }
  };
  // [요청하기]: 종류·번호·이메일 확인 → 업체에 요청
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const nc = await customerApp.requestTax(contract.id, { kind, number, name, email, memo, photo });
      setOpen(false);
      setPhoto('');
      onSaved(nc);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const biz = kind === '세금계산서';
  return (
    <div className="cust-tax">
      {req && (
        <div className={`cust-tax-state ${req.state === '완료' ? 'done' : ''}`}>
          🧾 {req.kind} {req.state === '완료' ? '발급 완료' : '요청됨 — 업체에서 확인 후 발급합니다'}
          <div className="sub-text">
            {req.kind === '세금계산서' ? `사업자번호 ${req.number} · ${req.name}` : `번호 ${req.number}`} · 요청 {formatKoreanDate(req.requestedAt.slice(0, 10))}
            {req.state === '완료' && (req.issueDate || req.doneAt) && ` · 발급 ${formatKoreanDate(req.issueDate || req.doneAt.slice(0, 10))}`}
            {req.state === '완료' && req.issueAmount != null && ` · ${Number(req.issueAmount).toLocaleString('ko-KR')}원`}
            {req.state === '완료' && req.issueNo && ` · 승인번호 ${req.issueNo}`}
          </div>
        </div>
      )}
      {!open && req?.state !== '완료' && (
        <button type="button" className="btn-confirm outline" onClick={() => setOpen(true)}>
          {req ? '요청 내용 고치기' : '🧾 현금영수증 · 세금계산서 요청'}
        </button>
      )}
      {open && (
        <form className="cust-tax-form" onSubmit={submit}>
          <div className="cust-tax-kinds">
            {kinds.map((k) => (
              <button key={k} type="button" className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
                {k}
              </button>
            ))}
          </div>
          <input
            className="input-text"
            inputMode="numeric"
            placeholder={biz ? '사업자등록번호 (10자리)' : '휴대폰번호 또는 사업자번호'}
            value={number}
            onChange={(e) => setNumber(e.target.value.replace(/[^\d-]/g, '').slice(0, 13))}
            required
          />
          {biz && (
            <>
              <input className="input-text" placeholder="상호 (회사 이름)" value={name} onChange={(e) => setName(e.target.value)} required />
              <input className="input-text" type="email" inputMode="email" placeholder="계산서 받을 이메일" value={email} onChange={(e) => setEmail(e.target.value)} required />
              {certOn && (
              <label className="cust-tax-photo">
                <input type="file" accept="image/*" onChange={pick} hidden />
                {photo ? <img src={photo} alt="사업자등록증" /> : <span>📷 사업자등록증 사진 {req?.photoCount ? '(올린 사진 있음 — 바꾸려면 누르기)' : '올리기'}</span>}
              </label>
              )}
            </>
          )}
          <input className="input-text" placeholder="남길 말 (선택)" value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={300} />
          {error && <p className="login-error">{error}</p>}
          <div className="cust-tax-btns">
            <button type="button" className="btn-cancel" onClick={() => setOpen(false)} disabled={busy}>
              취소
            </button>
            <button type="submit" className="btn-confirm" disabled={busy}>
              {busy ? '보내는 중...' : '요청하기'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

// 문서 내려받기 (기능 customerDocs): 업체가 고른 것만 — 계약서(PDF 저장) · 확정 도면(그림 파일) · 거래명세서 · 파일
function CustDocs({ contractId, count }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [statement, setStatement] = useState(false);
  // 펼칠 때 처음 한 번만 문서 목록 불러오기
  const toggle = async () => {
    if (!open && !data) {
      try {
        setError('');
        const got = await customerApp.documents(contractId);
        setIconImages({ ...iconImages(), ...got.iconImages }); // 업체가 올린 아이콘 이미지 (기능 drawingIconImage)
        setData(got);
      } catch (e) {
        setError(e.message || '문서를 불러오지 못했습니다.');
        return;
      }
    }
    setOpen((v) => !v);
  };
  // 확정 도면을 그림 파일로 저장
  const saveDrawing = async (d) => {
    try {
      setBusy(d.name);
      await downloadDrawing(d, '시공도면', { lines: data.lines });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="cust-docs">
      <button type="button" className="btn-confirm outline" onClick={toggle}>
        {open ? '문서 접기' : `📄 문서 내려받기 (${count})`}
      </button>
      {error && <p className="login-error">{error}</p>}
      {open && data && (
        <ul className="cust-doc-list">
          {data.contract && (
            <li>
              <span>📝 계약서{data.contract.signed ? ' (서명 완료)' : ''}</span>
              <a className="btn-link" href={`/sign/${data.contract.token}`} target="_blank" rel="noreferrer">열기 → [인쇄 / PDF 저장]</a>
            </li>
          )}
          {data.drawings.map((d) => (
            <li key={`d${d.id}`}>
              <span>🗺 시공 도면 — {d.name}</span>
              <button type="button" className="btn-link" onClick={() => saveDrawing(d)} disabled={!!busy}>{busy === d.name ? '만드는 중...' : '그림 파일 받기'}</button>
            </li>
          ))}
          {data.statement && (
            <li>
              <span>🧾 거래명세서</span>
              <button type="button" className="btn-link" onClick={() => setStatement(true)}>열기 → [인쇄 / PDF 저장]</button>
            </li>
          )}
          {data.files.map((f) => (
            <li key={`f${f.id}`}>
              <span>📎 {f.name}</span>
              <a className="btn-link" href={f.url} target="_blank" rel="noreferrer" download={f.name}>받기</a>
            </li>
          ))}
        </ul>
      )}
      {statement && data?.statement && <StatementModal contract={data.statement.contract} company={data.statement.company} onClose={() => setStatement(false)} />}
    </div>
  );
}

// 시공 도면 (기능 drawings + customerDrawings): 보기 전용 — 아이콘을 누르면 그 제품의 사진·사양
function CustDrawings({ contractId, count }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  // 펼칠 때 처음 한 번만 도면 불러오기
  const toggle = async () => {
    if (!open && !data) {
      try {
        setError('');
        const got = await customerApp.drawings(contractId);
        setIconImages({ ...iconImages(), ...got.iconImages }); // 업체가 올린 아이콘 이미지 (기능 drawingIconImage)
        setData(got);
      } catch (e) {
        setError(e.message || '도면을 불러오지 못했습니다.');
        return;
      }
    }
    setOpen((v) => !v);
  };
  return (
    <div className="cust-drawings">
      <button type="button" className="btn-confirm outline" onClick={toggle}>
        {open ? '도면 접기' : `🗺 시공 도면 보기 (${count}장)`}
      </button>
      {error && <p className="login-error">{error}</p>}
      {open && data && (
        <>
          <p className="sub-text">도면의 아이콘을 누르면 어떤 제품이 설치되는지 볼 수 있습니다.</p>
          <DrawingEditor
            api={{ list: async () => data.drawings }}
            lines={data.lines}
            canEdit={false}
            customer
            onError={(e) => setError(e.message)}
            renderInfo={(icon, line) => <ProductCard icon={icon} line={line} />}
            infoApi={{ map: data.info || {}, photo: (t) => customerApp.drawingInfoPhoto(contractId, t) }}
          />
        </>
      )}
    </div>
  );
}

// 입금 계좌 한 줄 + [복사] (계좌번호만 복사 — 은행 앱에 바로 붙여 넣게)
function BankLine({ text }) {
  const [copied, setCopied] = useState(false);
  const num = (text.match(/[\d][\d-]{5,}[\d]/) || [''])[0];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(num.replace(/-/g, ''));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('계좌번호를 복사해 주세요.', num);
    }
  };
  return (
    <div className="cust-bank">
      입금 계좌 {text}
      {num && (
        <button type="button" className="cust-bank-copy" onClick={copy}>
          {copied ? '복사됨 ✔' : '계좌번호 복사'}
        </button>
      )}
    </div>
  );
}

// 시공 일정 달력 (기능 customerHelp): 내 계약들의 시공일을 달력에 표시 — 처음엔 다가오는 시공일이 있는 달
function CustCalendar({ contracts }) {
  const days = contracts.flatMap((c) =>
    c.status === '취소' ? [] : c.schedules.map((s, i) => (s.date ? { date: s.date, label: `${c.category} ${i + 1}차`, done: s.done, time: timeLabel(s) || '' } : null)).filter(Boolean),
  );
  const t = new Date();
  const todayKey = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  const next = days.map((d) => d.date).filter((d) => d >= todayKey).sort()[0] || todayKey;
  const [ym, setYm] = useState(() => next.slice(0, 7));
  const [y, m] = ym.split('-').map(Number);
  // 이전·다음 달
  const move = (d) => {
    const dt = new Date(y, m - 1 + d, 1);
    setYm(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`);
  };
  const first = new Date(y, m - 1, 1).getDay();
  const last = new Date(y, m, 0).getDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: last }, (_, i) => i + 1)];
  // 그 달 d 일의 날짜 글자 (2026-12-13)
  const keyOf = (d) => `${ym}-${String(d).padStart(2, '0')}`;
  const inMonth = days.filter((d) => d.date.startsWith(ym)).sort((a, b) => a.date.localeCompare(b.date));
  return (
    <section className="cust-card cust-calendar">
      <div className="cust-cal-head">
        <button type="button" onClick={() => move(-1)} aria-label="이전 달">‹</button>
        <strong>
          {y}년 {m}월 시공 일정
        </strong>
        <button type="button" onClick={() => move(1)} aria-label="다음 달">›</button>
      </div>
      <div className="cust-cal-grid">
        {['일', '월', '화', '수', '목', '금', '토'].map((w) => (
          <div key={w} className="cust-cal-w">{w}</div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={i} />;
          const hit = days.filter((x) => x.date === keyOf(d));
          return (
            <div key={i} className={`cust-cal-d ${hit.length ? (hit.every((x) => x.done) ? 'done' : 'has') : ''} ${keyOf(d) === todayKey ? 'today' : ''}`}>
              {d}
            </div>
          );
        })}
      </div>
      {inMonth.length ? (
        <ul className="cust-cal-list">
          {inMonth.map((d, i) => (
            <li key={i}>
              {formatKoreanDate(d.date)} {d.time} — {d.label} {d.done ? <span className="text-done">완료</span> : ''}
            </li>
          ))}
        </ul>
      ) : (
        <p className="sub-text">이 달에는 시공 일정이 없습니다.</p>
      )}
    </section>
  );
}

// 고객센터 연결 (기능 customerHelp): 전화 상담 · 카카오톡 상담 · 상담 시간
function CustHelp({ help }) {
  if (!help.csPhone && !help.kakaoUrl) return null;
  return (
    <section className="cust-card cust-help">
      <h4>문의가 있으신가요?</h4>
      <div className="cust-help-btns">
        {help.csPhone && (
          <a className="btn-confirm outline" href={`tel:${help.csPhone.replace(/[^\d+]/g, '')}`}>
            📞 전화 상담 ({help.csPhone})
          </a>
        )}
        {help.kakaoUrl && /^https?:\/\//i.test(help.kakaoUrl) && (
          <a className="btn-confirm kakao" href={help.kakaoUrl} target="_blank" rel="noreferrer noopener">
            💬 카카오톡 상담
          </a>
        )}
      </div>
      {help.csHours && <p className="sub-text">상담 시간: {help.csHours}</p>}
    </section>
  );
}
