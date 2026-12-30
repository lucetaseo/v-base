// 도면 아이콘 그림 (기능 drawingSymbols): 'DL'·'팬' 같은 글자 대신 조명 제품 모양 그림 — 직접 그린 그림 (외부 그림 아님)
//   화면(DrawingIcon 의 svg)과 내려받는 그림 파일(drawingImage.js 의 canvas)이 같은 자료를 함께 씀
//   칸 크기 24×24 (긴 아이콘 wide 는 36×24). d: 그림 선 · f: 칠하는 색 · s: 선 색 · w: 선 굵기 
//   색 'main' 은 제품의 주된 색 — 상품관리에서 '도면 아이콘 색'(세트 = 빨강 등)을 정하면 그 색으로 바뀜
import { currentHasFeature, hasCurrentCompany } from '../constants.js';

const INK = '#1e293b';
const WHITE = '#ffffff';
const LIGHT = '#fbbf24'; // 켜진 빛
const part = (d, f) => ({ d, f });
const line = (d, s = INK, w = 2) => ({ d, s, w });

// main: 색을 정하지 않았을 때의 주된 색 — 테두리 없이 굵고 단순한 모양 + 노란 빛만
export const SYMBOLS = {
  // 다운라이트: 몸통 + 테두리 + 아래로 넓게 퍼지는 빛
  downlight: { main: '#475569', parts: [part('M8 1.5H16Q17 1.5 17 2.5V8H7V2.5Q7 1.5 8 1.5Z', 'main'), part('M3.5 8H20.5V11.2H3.5Z', 'main'), part('M6 13H18L22 22.5H2Z', LIGHT)] },
  // 우물·매입등: 천장에 파묻힌 반원 등 + 빛줄기
  recessed: { main: '#92400e', parts: [part('M0.8 2H23.2V8.5H0.8Z', 'main'), part('M5.5 8.5H18.5A6.5 6 0 0 1 5.5 8.5Z', LIGHT), line('M12 17.5V22.5M5.6 15.6L2.8 19.4M18.4 15.6L21.2 19.4', LIGHT, 2.2)] },
  // 실링팬: 위에서 본 날개 4장 + 가운데 등
  ceilingfan: {
    main: '#0284c7',
    parts: [part('M12 12C5.5 9.5 5 0.8 11.5 0.5C16.8 0.5 15.5 7 12 12Z', 'main'), part('M12 12C14.5 5.5 23.2 5 23.5 11.5C23.5 16.8 17 15.5 12 12Z', 'main'), part('M12 12C18.5 14.5 19 23.2 12.5 23.5C7.2 23.5 8.5 17 12 12Z', 'main'), part('M12 12C9.5 18.5 0.8 19 0.5 12.5C0.5 7.2 7 8.5 12 12Z', 'main'), { d: 'M8.6 12a3.4 3.4 0 1 0 6.8 0a3.4 3.4 0 1 0-6.8 0Z', f: LIGHT, s: WHITE, w: 1.2 }],
  },
  // 펜던트(식탁등): 줄에 매달린 갓 + 전구
  pendant: { main: '#7c3aed', parts: [line('M12 1V8', 'main', 2), part('M7.5 16H16.5A4.5 5 0 0 1 7.5 16Z', LIGHT), part('M12 5.5C17.5 5.5 22 10 22.5 16.5H1.5C2 10 6.5 5.5 12 5.5Z', 'main')] },
  // 간접조명: 턱 뒤에 숨은 긴 등 + 위로 번지는 빛
  indirect: { main: '#0f766e', parts: [part('M4 10.5H32V14H4Z', LIGHT), line('M8 7.3L6.4 3M14.7 6.8L14.2 2.2M21.3 6.8L21.8 2.2M28 7.3L29.6 3', LIGHT, 2.2), part('M1 12H4V15H32V12H35V21H1Z', 'main')] },
  // 레일등: 레일 + 등 3개
  track: {
    main: '#1e293b',
    parts: [part('M1 2H35V6H1Z', 'main'), line('M7.5 5V9M18 5V9M28.5 5V9', 'main', 2), part('M4.8 8.5H10.2V16H4.8ZM15.3 8.5H20.7V16H15.3ZM25.8 8.5H31.2V16H25.8Z', 'main'), part('M4.8 17.5H10.2L12 22.8H3ZM15.3 17.5H20.7L22.5 22.8H13.5ZM25.8 17.5H31.2L33 22.8H24Z', LIGHT)],
  },
  // 벽등: 벽에 붙은 갓등
  wall: { main: '#db2777', parts: [part('M1.5 3H5V21H1.5Z', 'main'), line('M4 16H14.5V11', 'main', 2.2), part('M10.5 2.5H18.5L22.5 12H6.5Z', 'main'), part('M11 13.2H18A3.5 3.8 0 0 1 11 13.2Z', LIGHT)] },
  // 스포트: 기울어진 등 + 한쪽으로 비추는 빛줄기
  spot: { main: '#dc2626', parts: [part('M1 1H12V4H1Z', 'main'), line('M6.5 3.5V8', 'main', 2.2), part('M2.6 10.4L10 4.4L17 11.4L9.6 17.4Z', 'main'), line('M18.8 13.6L22.6 16.2M15.6 16.4L19.4 21M11.8 19.2L13.2 23', LIGHT, 2.4)] },
  // 센서등: 둥근 감지 등 + 감지 물결
  sensor: { main: '#0d9488', parts: [part('M3 1.5H21V5H3Z', 'main'), part('M5 6.2H19A7 6.6 0 0 1 5 6.2Z', LIGHT), line('M7.6 15.8Q12 18.6 16.4 15.8M4.6 19.4Q12 24 19.4 19.4', 'main', 2.4)] },
  // 스위치: 눌러서 켜는 네모 단추
  switch: { main: '#334155', parts: [part('M5 0.8H19Q21 0.8 21 2.8V21.2Q21 23.2 19 23.2H5Q3 23.2 3 21.2V2.8Q3 0.8 5 0.8Z', 'main'), part('M7 4.5H17V19.5H7Z', WHITE), part('M7 4.5H17V12H7Z', LIGHT)] },
  // 콘센트: 꽂는 구멍 2개
  outlet: { main: '#334155', parts: [part('M3 1H21Q23 1 23 3V21Q23 23 21 23H3Q1 23 1 21V3Q1 1 3 1Z', 'main'), part('M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0Z', WHITE), part('M7.2 12a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0-3.8 0ZM13 12a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0-3.8 0Z', 'main')] },
  // 직부등(거실·방등): 천장에 바로 붙은 넓적한 등 + 빛줄기
  ceiling: { main: '#2563eb', parts: [part('M5 1.5H19V5H5Z', 'main'), part('M1 5H23V8H1Z', 'main'), part('M2.5 9.2H21.5Q20.5 14.5 16 14.5H8Q3.5 14.5 2.5 9.2Z', LIGHT), line('M12 18V22.5M6 17.5L3.8 21.4M18 17.5L20.2 21.4', LIGHT, 2.2)] },
  // 엣지등(평판): 네모난 판 전체가 켜진 등
  panel: { main: '#4d7c0f', parts: [part('M3 1H21Q23 1 23 3V21Q23 23 21 23H3Q1 23 1 21V3Q1 1 3 1Z', 'main'), part('M4.5 4.5H19.5V19.5H4.5Z', LIGHT), line('M8 12.2L12.2 8M8 16L16 8', WHITE, 1.8)] },
  // 기타: 품목 상자
  etc: { main: '#94a3b8', parts: [part('M1.5 8.5H22.5V22H1.5Z', 'main'), part('M4 2.5H20L22.5 7H1.5Z', 'main'), part('M9.5 8.5H14.5V14H9.5Z', WHITE)] },
};

// 그릴 차례대로 { d, f, s, w } — 흰 테두리(도면 선 위에서도 잘 보이게)를 먼저, 그 위에 그림
export function symbolParts(type, color = '') {
  const sym = SYMBOLS[type] || SYMBOLS.etc;
  const pick = (c) => (c === 'main' ? color || sym.main : c);
  return [
    ...sym.parts.map((p) => ({ d: p.d, f: p.f ? WHITE : null, s: WHITE, w: (p.w || 0) + 2 })),
    ...sym.parts.map((p) => ({ d: p.d, f: pick(p.f) || null, s: pick(p.s) || null, w: p.w || 0 })),
  ];
}

// 고객·서명 화면은 로그인한 업체 정보가 없어서, 서버가 알려 준 값을 여기에 넣어 둠
let viewerOn = false;
export const setViewerSymbols = (on) => {
  viewerOn = !!on;
};
export const symbolsOn = () => (hasCurrentCompany() ? currentHasFeature('drawingSymbols') : viewerOn);

// 업체가 올린 아이콘 이미지 (기능 drawingIconImage, 설정 › 도면 아이콘 정보) — { [아이콘 종류]: 그림 주소 }
//   올린 종류는 글자·기본 그림 대신 그 이미지로 보임. 직원·기사는 utils/iconImages.js 가 불러오고, 고객·서명 화면은 도면과 함께 받아 넣음
let images = {};
const watchers = new Set();
export const iconImages = () => images;
export function setIconImages(map) {
  images = map || {};
  watchers.forEach((fn) => fn());
}
// 계약 품목 줄 → 그 상품만의 이미지 이름 'p상품번호' (기능 productIconImage)
export const iconKeyOf = (l) => l?.iconKey || (l?.productId ? `p${l.productId}` : '');
export const watchIconImages = (fn) => {
  watchers.add(fn);
  return () => watchers.delete(fn);
};

// 그림 파일(canvas)에 그리기 — (cx, cy) 가운데, h: 그림 높이
export function drawSymbol(ctx, type, wide, cx, cy, h, color = '', img = null) {
  if (img) {
    // 올린 이미지: 비율 그대로 네모 칸 안에
    const m = Math.min(h / img.naturalWidth, h / img.naturalHeight) || 0;
    ctx.drawImage(img, cx - (img.naturalWidth * m) / 2, cy - (img.naturalHeight * m) / 2, img.naturalWidth * m, img.naturalHeight * m);
    return;
  }
  const k = h / 24;
  ctx.save();
  ctx.translate(cx - (wide ? 18 : 12) * k, cy - 12 * k);
  ctx.scale(k, k);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of symbolParts(type, color)) {
    const p = new Path2D(s.d);
    if (s.f) {
      ctx.fillStyle = s.f;
      ctx.fill(p);
    }
    if (s.s) {
      ctx.strokeStyle = s.s;
      ctx.lineWidth = s.w;
      ctx.stroke(p);
    }
  }
  ctx.restore();
}
