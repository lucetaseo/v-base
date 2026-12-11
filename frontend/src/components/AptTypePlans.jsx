// 아파트 타입별 기본 도면 (기능 aptTypePlans) — 설정 > 아파트 관리에서 아파트마다
//   타입(예: 84A · 59B)을 등록하고, 타입마다 기본 도면(평면도 그림 · PDF · PPT)을 올려 둠
//   → 같은 아파트·타입 계약의 시공 도면에서 [🏢 타입 기본 도면 불러오기] 한 번으로 가져옴
import React, { useEffect, useState } from 'react';
import { apartments } from '../api/index.js';
import { compressImage } from '../utils/image.js';
import { PLAN_ACCEPT, planPages } from '../utils/planFile.js';

async function readPlan(file) {
  const image = await compressImage(file, { maxSize: 2400, quality: 0.85, maxBytes: 1500 * 1024 });
  const size = await new Promise((ok) => {
    const img = new Image();
    img.onload = () => ok({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => ok({ w: 0, h: 0 });
    img.src = image;
  });
  return { image, ...size };
}

// 목록 칸: "타입 2 · 도면 3장"
export function aptTypeSummary(a) {
  const types = a.types || [];
  if (!types.length) return '타입 등록';
  const plans = types.reduce((n, t) => n + (t.plans || []).length, 0);
  return `${types.map((t) => t.name).join(' · ')} (도면 ${plans}장)`;
}

export function AptTypesModal({ apt, onClose, onError }) {
  const [types, setTypes] = useState(() => (apt.types || []).map((t) => ({ ...t })));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState(() => apt.types?.[0]?.id || null); // 도면 펼친 타입
  const [images, setImages] = useState({}); // typeId → [{ id, image }]

  const fail = (e) => (onError ? onError(e) : window.alert(e.message));
  const loadImages = async (typeId) => {
    try {
      const rows = await apartments.planImages(apt.id, typeId);
      setImages((m) => ({ ...m, [typeId]: rows }));
    } catch (e) {
      fail(e);
    }
  };
  useEffect(() => {
    if (open && !images[open] && types.find((t) => t.id === open)?.plans?.length) loadImages(open);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (i, patch) => {
    setTypes(types.map((t, j) => (j === i ? { ...t, ...patch } : t)));
    setDirty(true);
  };
  const saveTypes = async () => {
    const dropped = (apt.types || []).filter((t) => !types.some((x) => x.id === t.id) && (t.plans || []).length);
    if (dropped.length && !window.confirm(`${dropped.map((t) => t.name).join(', ')} 타입을 지우면 그 타입의 기본 도면도 함께 지워집니다. 저장할까요?`)) return null;
    setBusy('저장 중...');
    try {
      const out = await apartments.saveTypes(apt.id, types.map((t) => ({ id: t.id, name: t.name, area: t.area })));
      setTypes(out);
      apt.types = out;
      setDirty(false);
      return out;
    } catch (e) {
      fail(e);
      return null;
    } finally {
      setBusy('');
    }
  };

  const upload = async (t, e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    let typeId = t.id;
    if (!typeId || dirty) {
      const out = await saveTypes(); // 새 타입이면 먼저 저장해서 번호를 받음
      if (!out) return;
      typeId = out.find((x) => x.name === String(t.name).trim().replace(/\s*타입$/, ''))?.id;
      if (!typeId) return;
    }
    try {
      setBusy('파일 여는 중...');
      const pages = await planPages(file);
      for (let i = 0; i < pages.length; i++) {
        setBusy(`도면 올리는 중 ${pages.length > 1 ? `${i + 1}/${pages.length}` : ''}`);
        const name = pages.length > 1 ? `${t.name} ${i + 1}` : `${t.name} 평면도`;
        await apartments.addPlan(apt.id, typeId, { name, ...(await readPlan(pages[i].file)) });
      }
      await refresh(typeId);
    } catch (err) {
      fail(err);
    } finally {
      setBusy('');
    }
  };

  const refresh = async (typeId) => {
    const all = await apartments.list({ includeInactive: true });
    const me = all.find((a) => a.id === apt.id);
    if (me) {
      apt.types = me.types || [];
      setTypes((me.types || []).map((t) => ({ ...t })));
    }
    setOpen(typeId);
    await loadImages(typeId);
  };

  const removePlan = async (t, p) => {
    if (!window.confirm(`[${p.name}] 기본 도면을 지울까요? (이미 계약에 불러온 도면은 그대로)`)) return;
    try {
      await apartments.removePlan(apt.id, t.id, p.id);
      await refresh(t.id);
    } catch (e) {
      fail(e);
    }
  };
  const renamePlan = async (t, p) => {
    const name = window.prompt('도면 이름', p.name);
    if (name === null || !name.trim()) return;
    try {
      await apartments.renamePlan(apt.id, t.id, p.id, name);
      await refresh(t.id);
    } catch (e) {
      fail(e);
    }
  };

  const close = () => {
    if (dirty && !window.confirm('저장하지 않은 타입 변경이 있습니다. 닫을까요?')) return;
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={close}>
      <div className="dwg-source-modal apt-types-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-top-bar">
          <h3>&gt; {apt.name} — 타입 · 기본 도면</h3>
          <button type="button" className="modal-close-x" onClick={close}>
            &times;
          </button>
        </div>
        <p className="sub-text">
          타입(예: 84A, 59B)마다 평면도를 올려 두면, 계약 등록에서 같은 아파트·타입을 적은 계약의 시공 도면 화면에 [🏢 타입 기본 도면]이 바로 나옵니다. 계약 도면 화면에서 [🏢 기본 도면으로 저장]을 눌러 아이콘까지 그린 도면을 그대로 기본 도면으로 쓸 수도 있습니다.
        </p>
        <table className="apt-types-table">
          <thead>
            <tr>
              <th>타입</th>
              <th>평형·면적 메모</th>
              <th>기본 도면</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {types.map((t, i) => (
              <tr key={t.id || `new${i}`} className={open === t.id && t.id ? 'on' : ''}>
                <td>
                  <input className="input-text" value={t.name} onChange={(e) => edit(i, { name: e.target.value })} placeholder="84A" maxLength={20} style={{ width: 90 }} />
                </td>
                <td>
                  <input className="input-text" value={t.area || ''} onChange={(e) => edit(i, { area: e.target.value })} placeholder="34평 · 전용 84㎡" maxLength={30} />
                </td>
                <td>
                  {t.id ? (
                    <button type="button" className="btn-link" onClick={() => setOpen(open === t.id ? null : t.id)}>
                      도면 {(t.plans || []).length}장 {open === t.id ? '▴' : '▾'}
                    </button>
                  ) : (
                    <span className="sub-text">저장 후 올리기</span>
                  )}{' '}
                  <label className="btn-link">
                    + 올리기
                    <input type="file" accept={PLAN_ACCEPT} hidden onChange={(e) => upload(t, e)} disabled={!t.name.trim() || !!busy} />
                  </label>
                </td>
                <td>
                  <button
                    type="button"
                    className="btn-text-danger"
                    onClick={() => {
                      setTypes(types.filter((_, j) => j !== i));
                      setDirty(true);
                    }}
                  >
                    삭제
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="inline-fields">
          <button
            type="button"
            className="btn-add-customer outline"
            onClick={() => {
              setTypes([...types, { id: 0, name: '', area: '', plans: [] }]);
              setDirty(true);
            }}
          >
            + 타입 추가
          </button>
          <button type="button" className="btn-dark-sm" disabled={!dirty || !!busy} onClick={saveTypes}>
            {dirty ? '💾 타입 저장' : '저장됨'}
          </button>
          {busy && <span className="sub-text">⏳ {busy}</span>}
        </div>

        {open &&
          (() => {
            const t = types.find((x) => x.id === open);
            if (!t) return null;
            const imgs = images[t.id] || [];
            return (
              <div className="dwg-source-pick">
                <div className="bold-text">
                  {t.name} 타입 기본 도면 {t.area && <span className="sub-text">({t.area})</span>}
                </div>
                {!(t.plans || []).length ? (
                  <p className="no-data">아직 도면이 없습니다. [+ 올리기]로 평면도(그림 · PDF · PPT)를 올려 주세요.</p>
                ) : (
                  <div className="dwg-source-drawings">
                    {t.plans.map((p) => {
                      const img = imgs.find((x) => x.id === p.id)?.image;
                      return (
                        <div key={p.id} className="apt-plan-card">
                          {img ? <img src={img} alt={p.name} /> : <span className="dwg-source-noimg">…</span>}
                          <span>
                            {p.name} {p.icons > 0 && <span className="sub-text">아이콘 {p.icons}</span>}
                          </span>
                          <span>
                            <button type="button" className="btn-link" onClick={() => renamePlan(t, p)}>
                              이름
                            </button>{' '}
                            <button type="button" className="btn-text-danger" onClick={() => removePlan(t, p)}>
                              삭제
                            </button>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
      </div>
    </div>
  );
}
