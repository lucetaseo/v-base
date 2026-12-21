// 설정 > 사진 드라이브 백업 화면 (관리자, 기능 photoDrive)
//   ① 구글 드라이브 또는 원드라이브 [연결] (그 회사 계정으로 로그인·허락 — 이 프로그램이 만든 파일만 다룸)
//   ② 6개월마다 자동: 1월·7월 새벽에 지난 6개월 시공 사진을 월별 ZIP 으로
//   ③ [지금 올리기]: 기간을 골라 바로 — 창을 열어 두면 끝까지 이어서 올림 (닫아도 새벽 자동 실행이 이어서 함)
//   ④ 서버에서 정리 (기능 photoDriveClean): 드라이브에 올라간 사진 중 시공일이 N개월 지난 것을 서버에서 지움
import React, { useEffect, useRef, useState } from 'react';
import { photoDrive } from '../../api/index.js';
import { today } from '../../utils/date.js';
import { currentHasFeature } from '../../constants.js';

const CLEAN_BATCH = 5; // api/photoDrive.js CLEAN_BATCH 와 같게
const CLEAN_MONTHS = [1, 3, 6, 12];

// 서버에서 정리: 개월 수 고르기 → [대상 확인] → [서버에서 지우기] (계약 5건씩 나눠서)
function CleanBox({ backedPhotos, onDone }) {
  const [months, setMonths] = useState(3);
  const [sum, setSum] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const check = async () => {
    setErr('');
    setMsg('');
    try {
      setSum(await photoDrive.cleanSummary(months));
    } catch (e) {
      setErr(e.message);
    }
  };
  const run = async () => {
    if (!sum?.photoCount) return;
    if (!window.confirm(`시공일이 ${sum.cutoff} 이전인 사진 ${sum.photoCount}장을 서버에서 지웁니다.\n드라이브의 ZIP 파일이 원본이 되고, 되돌릴 수 없습니다. 진행할까요?`)) return;
    setErr('');
    let removed = 0;
    let kept = 0;
    try {
      const ids = sum.contracts.map((c) => c.id);
      for (let i = 0; i < ids.length; i += CLEAN_BATCH) {
        setBusy(`정리하는 중 ${Math.min(i + CLEAN_BATCH, ids.length)}/${ids.length}건`);
        const r = await photoDrive.clean(ids.slice(i, i + CLEAN_BATCH), months);
        removed += r.removed;
        kept += r.kept;
      }
      setMsg(`✅ 사진 ${removed}장을 서버에서 정리했습니다.${kept ? ` (정산이 안 끝난 품목 사진 ${kept}장은 남겼습니다)` : ''}`);
      setSum(null);
      onDone?.();
    } catch (e) {
      setErr(e.message);
    }
    setBusy('');
  };

  return (
    <div className="archive-box">
      <h3>서버에서 정리 (저장 공간 비우기)</h3>
      <p className="sub-text">
        드라이브에 올라간 사진만 지웁니다 — 올린 뒤에 새로 붙인 사진, 정산이 안 끝난 품목 완료 사진은 남깁니다. 지운 사진은 드라이브의 ZIP 에서 찾아 주세요. 지금 드라이브에 백업된 채 서버에도 남은 사진: <b>{backedPhotos || 0}장</b>
      </p>
      <div className="filter-row">
        <span>시공일이</span>
        <select className="input-select" value={months} onChange={(e) => (setMonths(Number(e.target.value)), setSum(null))} disabled={!!busy}>
          {CLEAN_MONTHS.map((m) => (
            <option key={m} value={m}>
              {m}개월
            </option>
          ))}
        </select>
        <span>지난 사진</span>
        <button type="button" className="btn-dark-lg sm" onClick={check} disabled={!!busy}>
          대상 확인
        </button>
      </div>
      {sum && (
        <>
          <p>
            {sum.cutoff} 이전 시공 · 계약 {sum.contracts.length}건 · 사진 <b>{sum.photoCount}장</b>
          </p>
          {sum.photoCount > 0 && (
            <button type="button" className="btn-dark-lg sm danger-bg" onClick={run} disabled={!!busy}>
              서버에서 지우기 ({sum.photoCount}장)
            </button>
          )}
        </>
      )}
      {busy && <p className="sub-text">⏳ {busy}</p>}
      {msg && <p className="archive-done">{msg}</p>}
      {err && <p className="error-text">{err}</p>}
    </div>
  );
}

// 지난 반년 (화면 기본값 — server/drive.js lastHalf 와 같게)
function lastHalf() {
  const t = today();
  const y = Number(t.slice(0, 4));
  return Number(t.slice(5, 7)) >= 7 ? { from: `${y}-01-01`, to: `${y}-06-30` } : { from: `${y - 1}-07-01`, to: `${y - 1}-12-31` };
}
const mb = (n) => `${(Number(n || 0) / 1024 / 1024).toFixed(1)}MB`;
const when = (iso) => (iso ? String(iso).slice(0, 16).replace('T', ' ') : '');

export default function PhotoDrivePage() {
  const [st, setSt] = useState(null);
  const [err, setErr] = useState('');
  const [range, setRange] = useState(lastHalf);
  const [running, setRunning] = useState(false);
  const stop = useRef(false);
  // 연결하고 돌아온 결과 (?drive=ok|fail&msg=)
  const [back] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    return q.get('drive') ? { ok: q.get('drive') === 'ok', msg: q.get('msg') || '' } : null;
  });

  // 상태 읽기
  const load = () =>
    photoDrive
      .status()
      .then(setSt)
      .catch((e) => setErr(e.message));
  useEffect(() => {
    load();
    if (back) window.history.replaceState(null, '', window.location.pathname); // 주소의 결과 표시는 한 번만
    return () => {
      stop.current = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 끝날 때까지 이어서 올리기 (한 번에 약 40초씩)
  const loop = async (first) => {
    setRunning(true);
    stop.current = false;
    let s = first;
    try {
      while (!stop.current && s?.job && s.job.status === 'running') {
        s = await photoDrive.step();
        setSt((prev) => ({ ...prev, ...s }));
        if (s.busy) await new Promise((r) => setTimeout(r, 5000)); // 자동 실행이 하는 중 — 잠시 뒤 다시
      }
    } catch (e) {
      setErr(e.message);
    }
    setRunning(false);
  };

  const act = async (fn) => {
    setErr('');
    try {
      const s = await fn();
      setSt((prev) => ({ ...prev, ...s }));
      return s;
    } catch (e) {
      setErr(e.message);
      return null;
    }
  };

  const connect = async (provider) => {
    setErr('');
    try {
      const r = await photoDrive.connect(provider);
      if (r?.url) window.location.href = r.url; // 구글·마이크로소프트 로그인 화면으로
    } catch (e) {
      setErr(e.message);
    }
  };
  const disconnect = () => window.confirm('드라이브 연결을 끊을까요? (드라이브에 이미 올린 파일은 그대로 있습니다)') && act(() => photoDrive.disconnect());
  const start = async () => {
    const s = await act(() => photoDrive.start(range));
    if (s) loop(s);
  };
  const resume = () => loop(st);
  const retry = async () => {
    const s = await act(() => photoDrive.retry());
    if (s) loop(s);
  };
  const cancel = () => window.confirm('하던 올리기를 그만둘까요? (이미 올라간 ZIP 은 드라이브에 남습니다)') && (stop.current = true) && act(() => photoDrive.cancel());

  if (!st) return <div className="page-card">{err ? <p className="error-text">{err}</p> : '불러오는 중...'}</div>;
  const job = st.job;
  const pct = job && job.total ? Math.round(((job.total - job.left) / job.total) * 100) : 0;

  return (
    <div className="page-card photo-drive">
      <h2>사진 드라이브 백업</h2>
      <ul className="notice-list">
        <li>연결한 구글 드라이브 또는 원드라이브에 시공 사진을 <b>월별 ZIP 파일</b>로 올립니다 (시공일 기준, 계약·회차별 폴더).</li>
        <li><b>6개월마다 자동</b>: 1월·7월 새벽에 지난 6개월 치를 올립니다. 아래 [지금 올리기]로 기간을 골라 바로 올릴 수도 있습니다.</li>
        <li>
          이 프로그램은 자기가 만든 폴더·파일만 다룰 수 있습니다 (드라이브의 다른 파일은 보지 못함). 서버의 사진은 지우지 않습니다{currentHasFeature('photoDriveClean') ? ' — 아래 [서버에서 정리]를 눌렀을 때만 지웁니다' : ''}.
        </li>
      </ul>
      {back && <p className={back.ok ? 'archive-done' : 'error-text'}>{back.ok ? '✅ ' : ''}{back.msg}</p>}
      {err && <p className="error-text">{err}</p>}

      {!st.available ? (
        <p className="sub-text">사진 드라이브 백업은 서버에 연결된 실제 서비스에서만 쓸 수 있습니다 (지금은 데모 모드).</p>
      ) : !st.connected ? (
        <div className="archive-box">
          <h3>드라이브 연결</h3>
          <div className="archive-actions">
            {st.providers.map((p) => (
              <button key={p.key} type="button" className="btn-dark-lg sm" disabled={!p.configured} onClick={() => connect(p.key)} title={p.configured ? '' : '서버에 연결 설정이 아직 없습니다'}>
                {p.key === 'google' ? '🟢' : '🔵'} {p.label} 연결{p.configured ? '' : ' (설정 필요)'}
              </button>
            ))}
          </div>
          {st.providers.some((p) => !p.configured) && <p className="sub-text">'설정 필요' 버튼은 서버에 연결용 아이디·비밀값이 아직 등록되지 않은 드라이브입니다 (운영자에게 요청).</p>}
        </div>
      ) : (
        <>
          <div className="archive-box">
            <h3>
              {st.providerLabel} 연결됨 <span className="sub-text">{st.account}</span>
            </h3>
            <p className="sub-text">
              폴더: {st.folderName} · {when(st.connectedAt)} {st.connectedBy} 연결
            </p>
            <button type="button" className="btn-link danger" onClick={disconnect} disabled={running}>
              연결 끊기
            </button>
          </div>

          <div className="archive-box">
            <h3>지금 올리기</h3>
            {job ? (
              <>
                <p>
                  {job.from} ~ {job.to} {job.auto ? '(자동)' : ''} · {job.status === 'error' ? '⚠️ 멈춤' : running ? '⏳ 올리는 중' : '⏸ 이어서 할 것 남음'} · 회차 {job.total - job.left}/{job.total} ({pct}%) · ZIP {job.files}개 · 사진 {job.photos}장
                </p>
                <div className="drive-bar">
                  <span style={{ width: `${pct}%` }} />
                </div>
                {job.error && <p className="error-text">마지막 오류: {job.error}</p>}
                <div className="archive-actions">
                  {job.status === 'error' ? (
                    <button type="button" className="btn-dark-lg sm" onClick={retry} disabled={running}>
                      다시 시도
                    </button>
                  ) : (
                    !running && (
                      <button type="button" className="btn-dark-lg sm" onClick={resume}>
                        이어서 올리기
                      </button>
                    )
                  )}
                  <button type="button" className="btn-link danger" onClick={cancel}>
                    그만두기
                  </button>
                </div>
                {running && <p className="sub-text">이 창을 열어 두면 끝까지 이어서 올립니다. 닫아도 새벽 자동 실행이 이어서 합니다.</p>}
              </>
            ) : (
              <div className="filter-row">
                <input type="date" className="input-date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
                <span>~</span>
                <input type="date" className="input-date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
                <button type="button" className="btn-dark-lg sm" onClick={start}>
                  지금 올리기
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {st.available && currentHasFeature('photoDriveClean') && <CleanBox backedPhotos={st.backedPhotos} onDone={load} />}

      {st.lastError && !job && <p className="error-text">마지막 오류: {st.lastError}</p>}
      {(st.runs || []).length > 0 && (
        <div className="archive-box">
          <h3>올린 기록</h3>
          <table className="detail-table">
            <thead>
              <tr>
                <th>기간</th>
                <th>드라이브</th>
                <th>ZIP</th>
                <th>사진</th>
                <th>용량</th>
                <th>끝난 때</th>
              </tr>
            </thead>
            <tbody>
              {st.runs.map((r, i) => (
                <tr key={i}>
                  <td>
                    {r.from} ~ {r.to} {r.auto ? '(자동)' : ''}
                  </td>
                  <td>{r.provider === 'google' ? '구글 드라이브' : '원드라이브'}</td>
                  <td>{r.files}개</td>
                  <td>{r.photos}장</td>
                  <td>{mb(r.bytes)}</td>
                  <td>
                    {when(r.finishedAt)} {r.startedBy}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
