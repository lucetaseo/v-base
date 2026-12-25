// 도면 아이콘 정보 카드 (기능 drawingInfo) — 도면에서 아이콘을 누르면 설정에 넣은 설명·예시 사진
//   info: { label, desc, photo } (그 종류의 정보, 없으면 아무것도 안 그림) · loadPhoto(type) → 사진(data URL) 또는 ''
import React, { useEffect, useState } from 'react';
import { ICONS } from './DrawingEditor.jsx';

export default function DrawingInfoCard({ type, info, loadPhoto }) {
  const [photo, setPhoto] = useState('');
  const [big, setBig] = useState(false);
  // 종류가 바뀌면 그 사진을 불러옴 (사진이 있을 때만)
  useEffect(() => {
    let alive = true;
    setPhoto('');
    if (info?.photo && loadPhoto) {
      Promise.resolve(loadPhoto(type))
        .then((p) => alive && setPhoto(p || ''))
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [type, info?.photo]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!info || (!info.desc && !info.photo && !info.label)) return null;
  return (
    <div className="dwg-info-card">
      <div className="dwg-info-head">ℹ️ {info.label || ICONS[type]?.label}</div>
      {info.desc && <p className="dwg-info-desc">{info.desc}</p>}
      {info.photo && !photo && <p className="sub-text">사진 불러오는 중...</p>}
      {photo && (
        <button type="button" className="dwg-info-photo" onClick={() => setBig(true)} title="누르면 크게">
          <img src={photo} alt={`${info.label || ICONS[type]?.label} 예시 사진`} />
        </button>
      )}
      {big && (
        <div className="dwg-info-big" onClick={() => setBig(false)} role="presentation">
          <img src={photo} alt="" />
          <span>닫기 ✕</span>
        </div>
      )}
    </div>
  );
}
