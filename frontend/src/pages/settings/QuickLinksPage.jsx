// 설정 > 바로가기 링크 화면 + 상단 [🔗 바로가기] 펼침 목록
import React, { useState } from 'react';
import { companies } from '../../api/index.js';
import { useAuth } from '../../auth/AuthContext.jsx';

// 설정 > 바로가기 링크 (기능 quickLinks): 상단 [🔗 바로가기]에 나올 사내 도구·매뉴얼·공유 폴더 주소
//   '기사에게도'를 체크한 링크는 기사모바일에도 보임
const empty = () => ({ title: '', url: '', forEngineer: false });

export default function QuickLinksPage() {
  const { company, refresh, handleError } = useAuth();
  const [rows, setRows] = useState(() => ((company?.quickLinks || []).length ? company.quickLinks.map((l) => ({ ...l })) : [empty()]));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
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
        </ul>
      </div>
      <div className="quick-link-rows">
        {rows.map((l, i) => (
          <div key={i} className="quick-link-row">
            <input className="input-text ql-title" value={l.title} onChange={(e) => set(i, { title: e.target.value })} placeholder="이름 (예: 이슈 체커)" maxLength={30} />
            <input className="input-text ql-url" value={l.url} onChange={(e) => set(i, { url: e.target.value })} placeholder="https://..." />
            <label className="sub-text">
              <input type="checkbox" checked={!!l.forEngineer} onChange={(e) => set(i, { forEngineer: e.target.checked })} /> 기사에게도
            </label>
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
        {msg && <span className="sub-text">{msg}</span>}
      </div>
    </div>
  );
}

// 상단·기사모바일 [🔗 바로가기] 펼침 목록
export function QuickLinksMenu({ links, className = '' }) {
  const [open, setOpen] = useState(false);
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
            {links.map((l, i) => (
              <a key={i} href={l.url} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>
                {l.title}
                <span className="sub-text">{l.url.replace(/^https?:\/\//i, '').slice(0, 40)}</span>
              </a>
            ))}
          </div>
        </>
      )}
    </span>
  );
}
