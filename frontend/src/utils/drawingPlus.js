// 도면 2단계 (기능 drawingPlus) 계산 도우미 — 편집 화면·보기 화면·그림 파일 내려받기가 같이 씀
//   치수·축척(drawingScale): 실제 길이(mm)를 넣은 치수선(kind 'dim', text = mm)으로 "그림 1픽셀 = 몇 mm" 를 구함
//   회로(drawingCircuit): 아이콘의 circuit(이름)이 같은 것끼리 한 줄로 이음 (스위치가 있으면 스위치부터)
//   좌표는 모두 도면 그림 크기의 % (0~100) — 실제 길이는 그림 픽셀(w×h)로 바꿔서 계산

// 회로 색 (이름 순서대로 돌려 씀)
export const CIRCUIT_COLORS = ['#e11d48', '#2563eb', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#4b5563', '#ea580c'];

// 두 점 사이 그림 픽셀 길이
export const pxLen = (a, b, w, h) => Math.hypot(((b.x - a.x) * w) / 100, ((b.y - a.y) * h) / 100);
// 도형(선·치수선)의 그림 픽셀 길이
export const shapeLen = (s, w, h) => pxLen({ x: s.x, y: s.y }, { x: s.x2, y: s.y2 }, w, h);

// 축척: 1픽셀 = 몇 mm (실제 길이를 넣은 치수선들의 평균) — 없으면 null
export function mmPerPx(shapes = [], w = 1000, h = 700) {
  const refs = shapes.filter((s) => s.kind === 'dim' && Number(s.text) > 0 && shapeLen(s, w, h) > 2);
  if (!refs.length) return null;
  return refs.reduce((n, s) => n + Number(s.text) / shapeLen(s, w, h), 0) / refs.length;
}

// mm → 보기 좋은 글자 (10mm 단위 반올림, 천 단위 쉼표)
export const fmtMm = (mm) => `${(Math.round(mm / 10) * 10).toLocaleString('ko-KR')}`;

// 치수선에 적을 글자: 넣은 값 그대로 / 축척으로 계산(≈) / 축척 없으면 '?'
export function dimLabel(s, k, w, h) {
  if (Number(s.text) > 0) return `${Number(s.text).toLocaleString('ko-KR')}`;
  if (k) return `≈${fmtMm(shapeLen(s, w, h) * k)}`;
  return '? mm';
}

// 회로 이름 목록 (가나다 순) → { 이름: 색 }
export function circuitColors(icons = []) {
  const names = [...new Set(icons.map((ic) => ic.circuit).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
  return Object.fromEntries(names.map((n, i) => [n, CIRCUIT_COLORS[i % CIRCUIT_COLORS.length]]));
}

// 회로마다 이을 순서: 스위치(없으면 가장 왼쪽)부터 가장 가까운 것을 차례로 → [{ name, color, points: [{x,y}], count }]
export function circuitPaths(icons = [], w = 1000, h = 700) {
  const colors = circuitColors(icons);
  return Object.entries(colors).map(([name, color]) => {
    const rest = icons.filter((ic) => ic.circuit === name);
    const count = rest.length;
    const first = rest.find((ic) => ic.type === 'switch') || [...rest].sort((a, b) => a.x - b.x || a.y - b.y)[0];
    const points = [];
    let cur = first;
    while (cur) {
      points.push({ x: cur.x, y: cur.y });
      rest.splice(rest.indexOf(cur), 1);
      const from = cur;
      cur = rest.reduce((best, ic) => (!best || pxLen(from, ic, w, h) < pxLen(from, best, w, h) ? ic : best), null);
    }
    return { name, color, points, count };
  });
}

// 보기 층 (기능 drawingLayers) 기본값 — 모두 보임
export const ALL_LAYERS = { icons: true, circuits: true, shapes: true, dims: true };
export const LAYER_LABELS = [
  ['icons', '💡 조명'],
  ['circuits', '〰 회로'],
  ['shapes', '✏ 도형·글자'],
  ['dims', '📏 치수'],
];
// 층에 맞춰 도형 거르기 (치수선 / 그 밖의 도형)
export const shapesInLayers = (shapes = [], layers = ALL_LAYERS) => shapes.filter((s) => (s.kind === 'dim' ? layers.dims : layers.shapes));
