// 설정 > 바로가기 링크 화면 + 상단 [🔗 바로가기] 펼침 목록
import React, { useEffect, useRef, useState } from 'react';
import { companies } from '../../api/index.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import { currentHasFeature } from '../../constants.js';

// 설정 > 바로가기 링크 (기능 quickLinks): 상단 [🔗 바로가기]에 나올 사내 도구·매뉴얼·공유 폴더 주소
//   '기사에게도'를 체크한 링크는 기사모바일에도 보임
const empty = () => ({ title: '', url: '', forEngineer: false });

export default function QuickLinksPage() {
  const { company, refresh, handleError } = useAuth();
  const [rows, setRows] = useState(() => ((company?.quickLinks || []).length ? company.quickLinks.map((l) => ({ ...l })) : [empty()]));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  // 화면 안에서 열기 · HTML 파일 (기능 toolEmbed)
  const embedOn = currentHasFeature('toolEmbed');
  const fileRef = useRef(null);
  const [uploadRow, setUploadRow] = useState(null); // HTML 을 올릴 줄 번호
  const [uploading, setUploading] = useState('');
  // HTML 파일 고르면 → 올릴 자리 받기 → 저장소로 올리기 → 그 줄에 넣음 (저장을 눌러야 반영)
  const uploadHtml = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || uploadRow === null) return;
    setUploading(`${file.name} 올리는 중...`);
    try {
      const { path, uploadUrl } = await companies.toolUpload({ name: file.name, size: file.size });
      const r = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'text/html; charset=utf-8', 'x-upsert': 'true' }, body: file });
      if (!r.ok) throw new Error(`파일을 올리지 못했습니다. (${r.status})`);
      set(uploadRow, { htmlPath: path, htmlName: file.name, url: '', embed: true, title: rows[uploadRow]?.title || file.name.replace(/\.html?$/i, '').slice(0, 30) });
      setMsg('올렸습니다. [저장]을 눌러야 바로가기에 반영됩니다.');
    } catch (err) {
      handleError(err);
    } finally {
      setUploading('');
      setUploadRow(null);
    }
  };
  // i번째 줄 고치기
  const set = (i, patch) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  // i번째 줄을 위(-1)·아래(+1)로 옮기기
  const move = (i, d) =>
    setRows((r) => {
      const j = i + d;
      if (j < 0 || j >= r.length) return r;
      const n = [...r];
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
  // 저장: 서버가 정리한 목록(빈 줄 빼고)으로 바꾸고 업체 정보 다시 읽기 (상단 바로가기에 바로 반영)
  const save = async () => {
    setSaving(true);
    setMsg('');
    try {
      const saved = await companies.saveQuickLinks(rows);
      setRows(saved.length ? saved : [empty()]);
      await refresh();
      setMsg(`저장했습니다. (${saved.length}개)`);
    } catch (e) {
      handleError(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="page-card">
      <div className="page-header">
        <h2>바로가기 링크</h2>
        <ul className="notice-list">
          <li>상단 [🔗 바로가기]를 누르면 나오는 주소 목록입니다. 이슈 체커·상담 매뉴얼·공유 폴더(원드라이브·구글 드라이브)·시공 영상 등 자주 여는 주소를 넣어 두세요.</li>
          <li>'기사에게도'를 체크하면 기사모바일 화면에도 보입니다. 주소는 http:// 또는 https:// 로 시작해야 합니다. (최대 30개)</li>
          {embedOn && (
            <li>
              <b>화면 안에서 열기</b>를 체크하면 새 창 대신 프로그램 안에 크게 열립니다. 내부 도구를 <b>HTML 파일</b>로 받으셨으면 [📄 HTML 올리기]로 올리세요 (10MB 까지 — 그림이 많으면 원드라이브에 두고 주소로).
              일부 사이트(원드라이브·구글 등)는 다른 화면 안에 열리지 않게 막아 두어서, 그럴 땐 열린 창의 [새 창으로 열기]를 누르면 됩니다.
            </li>
          )}
        </ul>
      </div>
      <div className="quick-link-rows">
        {rows.map((l, i) => (
          <div key={i} className="quick-link-row">
            <input className="input-text ql-title" value={l.title} onChange={(e) => set(i, { title: e.target.value })} placeholder="이름 (예: 이슈 체커)" maxLength={30} />
            {l.htmlPath ? (
              <span className="ql-url ql-html">
                📄 {l.htmlName || 'HTML 파일'}{' '}
                <button type="button" className="btn-link" onClick={() => set(i, { htmlPath: '', htmlName: '' })}>
                  파일 빼기
                </button>
              </span>
            ) : (
              <input className="input-text ql-url" value={l.url} onChange={(e) => set(i, { url: e.target.value })} placeholder="https://..." />
            )}
            <label className="sub-text">
              <input type="checkbox" checked={!!l.forEngineer} onChange={(e) => set(i, { forEngineer: e.target.checked })} /> 기사에게도
            </label>
            {embedOn && (
              <>
                <label className="sub-text">
                  <input type="checkbox" checked={!!l.embed || !!l.htmlPath} disabled={!!l.htmlPath} onChange={(e) => set(i, { embed: e.target.checked })} /> 화면 안에서 열기
                </label>
                {!l.htmlPath && (
                  <button
                    type="button"
                    className="btn-sm"
                    disabled={!!uploading}
                    onClick={() => {
                      setUploadRow(i);
                      fileRef.current?.click();
                    }}
                  >
                    📄 HTML 올리기
                  </button>
                )}
              </>
            )}
            <button type="button" className="btn-sm" onClick={() => move(i, -1)} disabled={i === 0} title="위로">
              ▲
            </button>
            <button type="button" className="btn-sm" onClick={() => move(i, 1)} disabled={i === rows.length - 1} title="아래로">
              ▼
            </button>
            <button type="button" className="btn-text-danger" onClick={() => setRows((r) => (r.length > 1 ? r.filter((_, k) => k !== i) : [empty()]))}>
              삭제
            </button>
          </div>
        ))}
      </div>
      <div className="section-actions">
        {rows.length < 30 && (
          <button type="button" className="btn-outline-action" onClick={() => setRows((r) => [...r, empty()])}>
            + 링크 추가
          </button>
        )}
        <button type="button" className="btn-dark-lg sm" onClick={save} disabled={saving}>
          {saving ? '저장 중...' : '저장'}
        </button>
        {(uploading || msg) && <span className="sub-text">{uploading || msg}</span>}
      </div>
      {embedOn && <input ref={fileRef} type="file" accept=".html,.htm,text/html" hidden onChange={uploadHtml} />}
    </div>
  );
}

// 상단·기사모바일 [🔗 바로가기] 펼침 목록 — '화면 안에서 열기' 링크는 ToolViewer 로 (기능 toolEmbed)
export function QuickLinksMenu({ links, className = '' }) {
  const [open, setOpen] = useState(false);
  const [tool, setTool] = useState(null);
  const embedOn = currentHasFeature('toolEmbed');
  if (!links?.length) return null;
  return (
    <span className={`quick-links ${className}`}>
      <button type="button" className="btn-quick gray" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        🔗 바로가기 ▾
      </button>
      {open && (
        <>
          <div className="quick-links-backdrop" onClick={() => setOpen(false)} />
          <div className="quick-links-pop">
            {links.map((l, i) =>
              embedOn && (l.embed || l.htmlPath) ? (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setTool(l);
                  }}
                >
                  {l.title} <small>▣</small>
                  <span className="sub-text">{l.htmlPath ? `📄 ${l.htmlName || 'HTML'}` : l.url.replace(/^https?:\/\//i, '').slice(0, 40)}</span>
                </button>
              ) : l.url ? (
                <a key={i} href={l.url} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>
                  {l.title}
                  <span className="sub-text">{l.url.replace(/^https?:\/\//i, '').slice(0, 40)}</span>
                </a>
              ) : null,
            )}
          </div>
        </>
      )}
      {tool && <ToolViewer link={tool} onClose={() => setTool(null)} />}
    </span>
  );
}

// 사내 도구를 프로그램 화면 안에 크게 열기 (기능 toolEmbed)
//   주소: 그대로 띄움 (막아 둔 사이트는 [새 창으로 열기]) / HTML 파일: 저장소에서 받아 안전한 칸(sandbox)에 그림
//   HTML 은 우리 프로그램과 따로 노는 칸이라 로그인 정보에 손댈 수 없음 (그 대신 브라우저 저장 기능은 안 될 수 있음)
function ToolViewer({ link, onClose }) {
  const { handleError } = useAuth();
  const [html, setHtml] = useState(link.htmlPath ? null : '');
  const [error, setError] = useState('');
  // HTML 파일이면 내용 받아 오기
  useEffect(() => {
    if (!link.htmlPath) return undefined;
    let alive = true;
    (async () => {
      try {
        const { url } = await companies.toolHtml(link.id);
        const r = await fetch(url);
        if (!r.ok) throw new Error(`파일을 받지 못했습니다. (${r.status})`);
        const text = await r.text();
        if (alive) setHtml(text);
      } catch (e) {
        if (!alive) return;
        setError(e.message || '파일을 열지 못했습니다.');
        if (e.code) handleError(e);
      }
    })();
    return () => {
      alive = false;
    };
  }, [link.id, link.htmlPath, handleError]);
  // Esc 로 닫기 · 뒤 화면 스크롤 막기
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', k);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return (
    <div className="tool-viewer" role="dialog" aria-label={link.title}>
      <div className="tool-viewer-bar">
        <b>{link.title}</b>
        {link.url && (
          <a className="btn-link" href={link.url} target="_blank" rel="noopener noreferrer">
            새 창으로 열기 ↗
          </a>
        )}
        <button type="button" className="btn-dark-sm" onClick={onClose}>
          닫기 ✕
        </button>
      </div>
      {error ? (
        <p className="no-data">{error}</p>
      ) : link.htmlPath && html === null ? (
        <p className="page-loading">불러오는 중...</p>
      ) : (
        <iframe
          className="tool-viewer-frame"
          title={link.title}
          {...(link.htmlPath ? { srcDoc: html } : { src: link.url })}
          // 다른 사이트 주소는 그 사이트 자기 칸(allow-same-origin — 우리 화면과는 주소가 달라 서로 못 건드림), 올린 HTML 은 칸 없이
          sandbox={`allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads${link.htmlPath ? '' : ' allow-same-origin'}`}
          referrerPolicy="no-referrer"
        />
      )}
    </div>
  );
}
