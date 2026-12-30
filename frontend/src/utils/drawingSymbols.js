// 도면 아이콘 그림 (기능 drawingSymbols): 'DL'·'팬' 같은 글자 대신 조명 모양 — 직접 그린 그림 (외부 그림 아님)
//   화면(DrawingIcon 의 svg)과 내려받는 그림 파일(drawingImage.js 의 canvas)이 같은 선을 함께 씀
//   칸 크기 24×24 (긴 아이콘 wide 는 36×24), 흰색. d: 그림 선 · fill: 칠하기 (없으면 선만) · w: 선 굵기
import { currentHasFeature, hasCurrentCompany } from '../constants.js';

export const SYMBOLS = {
  // 다운라이트: 둥근 매입 구멍 + 빛나는 가운데
  downlight: [{ d: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17Z' }, { d: 'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8Z', fill: true }],
  // 우물·매입등: 둥근 매입 구멍 + 십자 (도면에서 매입등을 원 안의 점이나 십자로 그림 — 점은 다운라이트가 씀)
  recessed: [{ d: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17Z' }, { d: 'M12 8V16M8 12H16', w: 2.6 }],
  // 실링팬: 날개 4장 + 가운데 축
  ceilingfan: [
    { d: 'M12 11C6.5 9 6.5 1.5 12 1C16.5 1.5 15 7 12 11Z', fill: true },
    { d: 'M13 12C15 6.5 22.5 6.5 23 12C22.5 16.5 17 15 13 12Z', fill: true },
    { d: 'M12 13C17.5 15 17.5 22.5 12 23C7.5 22.5 9 17 12 13Z', fill: true },
    { d: 'M11 12C9 17.5 1.5 17.5 1 12C1.5 7.5 7 9 11 12Z', fill: true },
    { d: 'M12 10a2 2 0 1 0 0 4a2 2 0 1 0 0-4Z', fill: true },
  ],
  // 펜던트: 줄에 매달린 갓 + 전구
  pendant: [{ d: 'M12 2V8' }, { d: 'M12 7C7.5 7 4.5 11 4 16H20C19.5 11 16.5 7 12 7Z', fill: true }, { d: 'M9 18.5a3 3 0 0 0 6 0' }],
  // 간접조명: 등 + 숨은 빛 (도면에서 천장 턱에 숨은 등은 점선)
  indirect: [{ d: 'M4 5H32V10H4Z', fill: true }, { d: 'M5.5 17H10M15.7 17H20.3M26 17H30.5', w: 2.6 }],
  // 레일등: 레일 + 매달린 등 3개
  track: [{ d: 'M3 5H33', w: 2.6 }, { d: 'M9 5V10M18 5V10M27 5V10' }, { d: 'M7 10H11L13 18H5ZM16 10H20L22 18H14ZM25 10H29L31 18H23Z', fill: true }],
  // 벽등: 벽에 붙은 반원 + 빛
  wall: [{ d: 'M5 2.5V21.5', w: 2.6 }, { d: 'M6 5.5A6.5 6.5 0 0 1 6 18.5Z', fill: true }, { d: 'M15.5 12H20.5M14 6.5L18 3.8M14 17.5L18 20.2' }],
  // 스포트: 기울어진 등 + 한쪽으로 모이는 빛
  spot: [{ d: 'M3.5 8.5L9 3L14.5 9.5L10 14Z', fill: true }, { d: 'M16 12L20.5 13.5M14.5 14.5L18.5 18.5M12 16L13.5 20.5' }],
  // 센서등: 등 + 감지 물결
  sensor: [{ d: 'M5 5H19A7 7 0 0 1 5 5Z', fill: true }, { d: 'M8 15.5a6 6 0 0 0 8 0M5.5 18.7a10 10 0 0 0 13 0' }],
  // 스위치: 네모 판 + 눌린 반쪽 단추
  switch: [{ d: 'M5 3H19V21H5Z' }, { d: 'M8.5 6.5H15.5V11.5H8.5Z', fill: true }, { d: 'M9.5 16H14.5' }],
  // 콘센트: 둥근 콘센트 + 구멍 2개
  outlet: [{ d: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18Z' }, { d: 'M8.5 10.2a1.8 1.8 0 1 0 0 3.6a1.8 1.8 0 1 0 0-3.6ZM15.5 10.2a1.8 1.8 0 1 0 0 3.6a1.8 1.8 0 1 0 0-3.6Z', fill: true }],
  // 기타: 전구
  etc: [{ d: 'M12 2.5a6.5 6.5 0 0 0-3.5 12V17H15.5V14.5A6.5 6.5 0 0 0 12 2.5Z', fill: true }, { d: 'M9 19.5H15M10.5 22H13.5' }],
};

// 고객·서명 화면은 로그인한 업체 정보가 없어서, 서버가 알려 준 값을 여기에 넣어 둠
let viewerOn = false;
export const setViewerSymbols = (on) => {
  viewerOn = !!on;
};
export const symbolsOn = () => (hasCurrentCompany() ? currentHasFeature('drawingSymbols') : viewerOn);

// 그림 파일(canvas)에 그리기 — (cx, cy) 가운데, h: 그림 높이
export function drawSymbol(ctx, type, wide, cx, cy, h) {
  const k = h / 24;
  ctx.save();
  ctx.translate(cx - (wide ? 18 : 12) * k, cy - 12 * k);
  ctx.scale(k, k);
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of SYMBOLS[type] || SYMBOLS.etc) {
    const p = new Path2D(s.d);
    if (s.fill) ctx.fill(p);
    else {
      ctx.lineWidth = s.w || 2;
      ctx.stroke(p);
    }
  }
  ctx.restore();
}
