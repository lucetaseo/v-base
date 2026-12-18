// 상담 문구 모음 (기능 cannedMessages) — 상단 [💬 상담 문구] 버튼과 창
//   상담원이 고객에게 자주 보내는 문구·그림을 묶음별로 모아 두고 [문구 복사] · [그림 복사] 한 번으로 카톡에 붙여 넣기
//   설정 권한(settings.manage)이 있으면 같은 창에서 추가·수정·삭제·그림 붙이기
import React, { useEffect, useMemo, useState } from 'react';
import { canned } from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { backdrop } from '../utils/backdrop.js';
import { compressImage } from '../utils/image.js';

// 글자 복사 (안 되는 브라우저는 숨은 입력칸으로)
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

// 그림 복사 (클립보드는 png 만 받는 브라우저가 많아 png 로 바꿔서) — 안 되면 false
async function copyImage(dataUrl) {
  try {
    if (!navigator.clipboard?.write || typeof window.ClipboardItem === 'undefined') return false;
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/png'));
    await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

// 그림 내려받기 (복사가 안 될 때)
function saveImage(dataUrl, name) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `${name}.${dataUrl.startsWith('data:image/png') ? 'png' : 'jpg'}`;
  a.click();
}

// 상단 버튼 + 창
export function CannedButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn-quick gray" onClick={() => setOpen(true)}>
        💬 상담 문구
      </button>
      {open && <CannedModal onClose={() => setOpen(false)} />}
    </>
  );
}

// 문구 모음 창
function CannedModal({ onClose }) {
  const { handleError } = useAuth();
  const [data, setData] = useState(null); // { items, canEdit }
  const [group, setGroup] = useState('');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null); // 고치는 문구 (새 문구는 {})
  const [toast, setToast] = useState('');

  // 처음 열 때 목록 읽기
  useEffect(() => {
    canned
      .list()
      .then(setData)
      .catch((e) => {
        handleError(e);
        onClose();
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 잠깐 보이는 안내 ('복사했어요')
  const flash = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 1500);
  };

  const items = data?.items || [];
  const groups = useMemo(() => [...new Set(items.map((x) => x.group || '기본'))], [items]);
  const words = q.trim().toLowerCase();
  const shown = items.filter((x) => (!group || x.group === group) && (!words || `${x.title} ${x.text}`.toLowerCase().includes(words)));

  // 저장·삭제 뒤 목록 바꾸기
  const setItems = (list) => setData((d) => ({ ...d, items: list }));

  return (
    <div className="modal-overlay" {...backdrop(onClose)}>
      <div className="customer-reg-modal canned-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-top-bar">
          <h3>&gt; 💬 상담 문구 모음</h3>
          <button type="button" className="modal-close-x" onClick={onClose}>
            &times;
          </button>
        </div>
        {!data ? (
          <p className="no-data">불러오는 중...</p>
        ) : editing ? (
          <CannedEditor item={editing} groups={groups} onSaved={setItems} onClose={() => setEditing(null)} />
        ) : (
          <>
            <div className="canned-bar">
              <input className="canned-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="찾기 (이름·내용)" />
              {data.canEdit && (
                <button type="button" className="btn-dark-lg sm" onClick={() => setEditing({ group: group || groups[0] || '기본' })}>
                  + 문구 추가
                </button>
              )}
            </div>
            {groups.length > 1 && (
              <div className="canned-groups">
                {['', ...groups].map((g) => (
                  <button key={g || 'all'} type="button" className={`btn-preset ${group === g ? 'active' : ''}`} onClick={() => setGroup(g)}>
                    {g || '전체'}
                  </button>
                ))}
              </div>
            )}
            {!items.length ? (
              <p className="no-data">{data.canEdit ? '[+ 문구 추가]로 자주 보내는 안내 문구와 그림을 넣어 주세요.' : '아직 넣은 문구가 없습니다. 관리자에게 문구를 넣어 달라고 해 주세요.'}</p>
            ) : !shown.length ? (
              <p className="no-data">찾는 문구가 없습니다.</p>
            ) : (
              <div className="canned-list">
                {shown.map((it) => (
                  <CannedCard
                    key={it.id}
                    it={it}
                    canEdit={data.canEdit}
                    onCopied={flash}
                    onEdit={() => setEditing(it)}
                    onRemove={async () => {
                      if (!window.confirm(`'${it.title}' 문구를 지울까요? (붙인 그림도 같이 지워집니다)`)) return;
                      try {
                        setItems(await canned.remove(it.id));
                      } catch (e) {
                        handleError(e);
                      }
                    }}
                  />
                ))}
              </div>
            )}
          </>
        )}
        {toast && <div className="canned-toast">{toast}</div>}
      </div>
    </div>
  );
}

// 문구 한 장: [문구 복사] · 그림 [복사]/[받기] · (관리) [수정]/[삭제]
function CannedCard({ it, canEdit, onCopied, onEdit, onRemove }) {
  const { handleError } = useAuth();
  const [images, setImages] = useState(null);
  // 그림은 펼칠 때 읽음
  const loadImages = async () => {
    try {
      setImages(await canned.images(it.id));
    } catch (e) {
      handleError(e);
    }
  };
  return (
    <div className="canned-card">
      <div className="canned-card-head">
        <span className="canned-group">{it.group}</span>
        <b>{it.title}</b>
        {canEdit && (
          <span className="canned-admin">
            <button type="button" className="btn-link" onClick={onEdit}>
              수정
            </button>
            <button type="button" className="btn-link danger" onClick={onRemove}>
              삭제
            </button>
          </span>
        )}
      </div>
      {it.text && <pre className="canned-text">{it.text}</pre>}
      <div className="canned-actions">
        {it.text && (
          <button type="button" className="btn-dark-sm" onClick={async () => onCopied((await copyText(it.text)) ? '문구를 복사했어요 — 카톡에 붙여 넣으세요' : '복사가 안 됩니다. 글을 직접 골라 복사해 주세요')}>
            📋 문구 복사
          </button>
        )}
        {it.imageCount > 0 && !images && (
          <button type="button" className="btn-sm" onClick={loadImages}>
            🖼 그림 {it.imageCount}장 보기
          </button>
        )}
      </div>
      {images && (
        <div className="canned-images">
          {images.map((im, i) => (
            <div key={im.id} className="canned-thumb">
              <img src={im.image} alt={`${it.title} 그림 ${i + 1}`} />
              <button type="button" className="btn-sm" onClick={async () => onCopied((await copyImage(im.image)) ? '그림을 복사했어요 — 카톡에 붙여 넣으세요' : '이 브라우저는 그림 복사가 안 됩니다. [받기]로 저장해 주세요')}>
                복사
              </button>
              <button type="button" className="btn-link" onClick={() => saveImage(im.image, `${it.title}_${i + 1}`)}>
                받기
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// 문구 추가·수정 (관리) — 새 문구는 저장한 뒤 그림을 붙일 수 있음
function CannedEditor({ item, groups, onSaved, onClose }) {
  const { handleError } = useAuth();
  const [form, setForm] = useState({ id: item.id || 0, group: item.group || '기본', title: item.title || '', text: item.text || '' });
  const [images, setImages] = useState(item.id ? null : []);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // 고치는 문구의 그림 읽기
  useEffect(() => {
    if (item.id && item.imageCount) canned.images(item.id).then(setImages).catch(handleError);
    else setImages([]);
  }, [item.id, item.imageCount, handleError]);

  // [저장] — 새 문구면 번호를 받아 그대로 그림 붙이기로
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const list = await canned.save(form);
      onSaved(list);
      if (!form.id) {
        const added = list[list.length - 1];
        setForm((f) => ({ ...f, id: added.id }));
        window.alert('저장했습니다. 이제 아래에서 그림을 붙일 수 있습니다.');
      } else onClose();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };
  // 그림 고르기 → 줄여서 올리기 (여러 장)
  const addImages = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    setBusy(true);
    try {
      for (const f of files) {
        const data = await compressImage(f, { maxSize: 1600, quality: 0.85, maxBytes: 900 * 1024 });
        setImages(await canned.addImage(form.id, data));
      }
      onSaved(await canned.list().then((d) => d.items));
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };
  // 그림 하나 지우기
  const removeImage = async (im) => {
    try {
      setImages(await canned.removeImage(form.id, im.id));
      onSaved(await canned.list().then((d) => d.items));
    } catch (err) {
      handleError(err);
    }
  };

  return (
    <form className="canned-editor" onSubmit={save}>
      <label>
        묶음
        <input value={form.group} onChange={set('group')} list="canned-groups" placeholder="예: 첫 상담, 시공 안내, 색상" maxLength={20} />
        <datalist id="canned-groups">
          {groups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </label>
      <label>
        문구 이름
        <input value={form.title} onChange={set('title')} placeholder="예: 시공 전날 안내" maxLength={60} autoFocus />
      </label>
      <label>
        보낼 문구
        <textarea value={form.text} onChange={set('text')} rows={8} placeholder="고객에게 보낼 글을 그대로 적어 주세요" maxLength={3000} />
      </label>
      {form.id > 0 && (
        <div className="canned-editor-images">
          <span>그림 (6장까지)</span>
          <div className="canned-images">
            {(images || []).map((im) => (
              <div key={im.id} className="canned-thumb">
                <img src={im.image} alt="붙인 그림" />
                <button type="button" className="btn-link danger" onClick={() => removeImage(im)}>
                  빼기
                </button>
              </div>
            ))}
            {(images || []).length < 6 && (
              <label className="canned-add-image">
                + 그림 붙이기
                <input type="file" accept="image/*" multiple onChange={addImages} hidden disabled={busy} />
              </label>
            )}
          </div>
        </div>
      )}
      <div className="form-bottom-btns">
        <button type="submit" className="btn-dark-lg" disabled={busy}>
          저장
        </button>
        <button type="button" className="btn-dark-lg sm cancel" onClick={onClose}>
          {form.id && !item.id ? '다 됐어요' : '취소'}
        </button>
      </div>
    </form>
  );
}
