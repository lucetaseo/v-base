// 업체가 올린 도면 아이콘 이미지 (기능 drawingIconImage) — 화면에서 쓰기
import { useEffect, useSyncExternalStore } from 'react';
import { drawingInfo } from '../api/index.js';
import { currentHasFeature, currentIconMarks } from '../constants.js';
import { iconImages, setIconImages, watchIconImages } from './drawingSymbols.js';

// 올린 이미지를 아직 안 불러왔으면 한 번만 불러옴 (업체에 올린 것이 없으면 서버를 부르지 않음)
let loadedFor = '';
function load() {
  const marks = currentIconMarks(); // '' = 로그인한 업체 없음(고객·서명 화면) — 그 화면이 직접 넣음
  if (!marks || marks === loadedFor) return;
  loadedFor = marks;
  const has = marks.includes(':') && currentHasFeature('drawingIconImage');
  if (!has) setIconImages({});
  else drawingInfo.icons().then(setIconImages).catch(() => (loadedFor = ''));
}
export function useIconImage(type, key = '') {
  const map = useSyncExternalStore(watchIconImages, iconImages);
  useEffect(load, []);
  return map[key] || map[type] || '';
}

// 고른 파일 → 아이콘용 작은 그림 (긴 변 160px, 투명 바탕 유지)
export function iconFileToImage(file, size = 160) {
  return new Promise((ok, fail) => {
    if (!file.type.startsWith('image/')) return fail(new Error('이미지 파일(png·jpg)만 올릴 수 있습니다.'));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const w0 = img.naturalWidth || 160;
      const h0 = img.naturalHeight || 160;
      const k = Math.min(1, size / Math.max(w0, h0));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w0 * k));
      canvas.height = Math.max(1, Math.round(h0 * k));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      ok(canvas.toDataURL('image/png'));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      fail(new Error('이미지를 읽지 못했습니다. png 나 jpg 파일로 올려 주세요.'));
    };
    img.src = url;
  });
}
