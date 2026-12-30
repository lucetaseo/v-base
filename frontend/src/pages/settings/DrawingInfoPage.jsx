// 설정 › 도면 아이콘 정보 (기능 drawingInfo)
//   아이콘 종류마다 보여 줄 이름·설명·예시 사진을 미리 넣어 두면, 도면을 보는 사람(사무실·기사·고객)이 아이콘을 눌러 봄
import React, { useEffect, useState } from 'react';
import { drawingInfo } from '../../api/index.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import { DrawingIcon, ICONS, pickTypes } from '../../components/DrawingEditor.jsx';
import { compressImage } from '../../utils/image.js';
import { currentHasFeature } from '../../constants.js';
import { iconImages, setIconImages } from '../../utils/drawingSymbols.js';
import { iconFileToImage } from '../../utils/iconImages.js';

export default function DrawingInfoPage() {
  const { handleError } = useAuth();
  const [info, setInfo] = useState(null);
  const [drafts, setDrafts] = useState({}); // 고치는 중인 { 종류: { label, desc } }
  const [photos, setPhotos] = useState({}); // 불러온 사진 { 종류: dataURL }
  const [busy, setBusy] = useState('');
  const [saved, setSaved] = useState('');

  // 전체 정보 + 사진 불러오기
  useEffect(() => {
    drawingInfo
      .list()
      .then(async (m) => {
        setInfo(m);
        const withPhoto = Object.keys(m).filter((t) => m[t]?.photo);
        const got = await Promise.all(withPhoto.map((t) => drawingInfo.photo(t).then((p) => [t, p]).catch(() => [t, ''])));
        setPhotos(Object.fromEntries(got));
      })
      .catch(handleError);
  }, [handleError]);

  const val = (t, k) => drafts[t]?.[k] ?? info?.[t]?.[k] ?? '';
  const edit = (t, k, v) => setDrafts((d) => ({ ...d, [t]: { label: val(t, 'label'), desc: val(t, 'desc'), ...(d[t] || {}), [k]: v } }));
  const dirty = (t) => !!drafts[t] && (drafts[t].label !== (info?.[t]?.label || '') || drafts[t].desc !== (info?.[t]?.desc || ''));
  // 이름·설명 저장
  const save = async (t) => {
    setBusy(t);
    try {
      setInfo(await drawingInfo.save(t, { label: val(t, 'label'), desc: val(t, 'desc') }));
      setDrafts(({ [t]: _gone, ...rest }) => rest); // eslint-disable-line no-unused-vars
      setSaved(t);
      setTimeout(() => setSaved(''), 1500);
    } catch (e) {
      handleError(e);
    } finally {
      setBusy('');
    }
  };
  // 사진 올리기 (줄여서) · 지우기
  const upload = async (t, file) => {
    if (!file) return;
    setBusy(t);
    try {
      const img = await compressImage(file, { maxSize: 1400, quality: 0.85 });
      setInfo(await drawingInfo.setPhoto(t, img));
      setPhotos((p) => ({ ...p, [t]: img }));
    } catch (e) {
      handleError(e);
    } finally {
      setBusy('');
    }
  };
  const removePhoto = async (t) => {
    if (!window.confirm('이 예시 사진을 지울까요?')) return;
    setBusy(t);
    try {
      setInfo(await drawingInfo.setPhoto(t, ''));
      setPhotos(({ [t]: _gone, ...rest }) => rest); // eslint-disable-line no-unused-vars
    } catch (e) {
      handleError(e);
    } finally {
      setBusy('');
    }
  };

  // 아이콘 이미지 바꾸기 (기능 drawingIconImage) — file 이 없으면 기본 아이콘으로
  const canImage = currentHasFeature('drawingIconImage');
  const setIcon = async (t, file) => {
    if (!file && !window.confirm('올린 이미지를 지우고 기본 아이콘으로 되돌릴까요?')) return;
    setBusy(t);
    try {
      const img = file ? await iconFileToImage(file) : '';
      setInfo(await drawingInfo.setIcon(t, img));
      const { [t]: _old, ...rest } = iconImages(); // eslint-disable-line no-unused-vars
      setIconImages(img ? { ...rest, [t]: img } : rest);
    } catch (e) {
      handleError(e);
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="page-card">
      <div className="page-header">
        <h2>도면 아이콘 정보</h2>
        <ul className="notice-list">
          <li>아이콘 종류마다 <b>설명</b>과 <b>예시 사진</b>을 넣어 두면, 도면을 보는 사람이 아이콘을 눌러 볼 수 있습니다 (사무실 · 기사모바일 · 고객 화면).</li>
          <li>예) 다운라이트: “3인치 매립형, 색온도 4000K, 천장 타공 Ø75mm” + 시공된 사진. 이름을 바꾸면 정보 카드 제목이 그 이름으로 나옵니다.</li>
          {canImage && <li><b>[이미지 바꾸기]</b>로 원하는 그림이나 제품 사진을 올리면 도면 아이콘이 그 이미지로 바뀝니다. 바탕이 투명한 png 가 가장 깔끔합니다.</li>}
          <li>제품마다 다른 사진·사양은 설정 › 상품관리에서 넣습니다 (계약 품목과 연결된 아이콘의 고객 카드에 함께 보임).</li>
        </ul>
      </div>
      {info === null ? (
        <p className="page-loading">불러오는 중...</p>
      ) : (
        <div className="dinfo-list">
          {pickTypes().map((t) => (
            <div key={t} className="dinfo-row">
              <div className="dinfo-icon">
                <DrawingIcon type={t} style={{ position: 'static', transform: 'none', pointerEvents: 'none' }} />
                <span className="sub-text">{ICONS[t].label}</span>
                {canImage && (
                  <label className="dinfo-upload">
                    이미지 바꾸기
                    <input
                      type="file"
                      accept="image/*"
                      hidden
                      disabled={busy === t}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) setIcon(t, f);
                      }}
                    />
                  </label>
                )}
                {canImage && info[t]?.icon && (
                  <button type="button" className="btn-link" disabled={busy === t} onClick={() => setIcon(t, null)}>
                    기본으로
                  </button>
                )}
              </div>
              <div className="dinfo-fields">
                <input className="input-text" value={val(t, 'label')} placeholder={`보여 줄 이름 (비우면 ${ICONS[t].label})`} maxLength={30} onChange={(e) => edit(t, 'label', e.target.value)} />
                <textarea className="input-text" rows={3} value={val(t, 'desc')} placeholder="설명 (예: 규격·색온도·설치 방법·주의할 점)" maxLength={1000} onChange={(e) => edit(t, 'desc', e.target.value)} />
                <div className="dinfo-actions">
                  <button type="button" className="btn-dark-sm" disabled={!dirty(t) || busy === t} onClick={() => save(t)}>
                    {saved === t ? '저장됨 ✔' : '저장'}
                  </button>
                </div>
              </div>
              <div className="dinfo-photo">
                {photos[t] ? <img src={photos[t]} alt={`${ICONS[t].label} 예시`} /> : <span className="sub-text">예시 사진 없음</span>}
                <label className="dinfo-upload">
                  {photos[t] ? '사진 바꾸기' : '+ 예시 사진'}
                  <input type="file" accept="image/*" hidden disabled={busy === t} onChange={(e) => upload(t, e.target.files?.[0])} />
                </label>
                {photos[t] && (
                  <button type="button" className="btn-link" onClick={() => removePhoto(t)}>
                    지우기
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
