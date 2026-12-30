// ============================================================
// 시공 도면 (기능 스위치 drawings) — 아르떼(조명): 계약마다 공간별(거실·안방·베란다 …) 도면 위에 조명 아이콘 배치
//   계약의 drawings: [{ id, name(공간 — 예: 거실), imageId, w, h, icons: [{ id, type, x, y, line, note }], updatedAt, byName }]
//     x·y 는 도면 그림 안의 위치(0~100%) — 화면 크기·확대와 상관없이 같은 자리
//     line: 계약 상품 줄 번호(0부터) — 그 아이콘이 어느 제품인지 (없으면 null)
//   shapes: [{ id, kind(rect·ellipse·line·arrow·text·dim), x, y, x2, y2, text, color, size, fill }] — 도형·선·글자 (위치 0~100%)
//     dim: 치수선 (기능 drawingScale) — text 에 실제 길이(mm, 숫자)를 넣은 치수선이 축척 기준, 나머지는 그 축척으로 길이 계산
//   icons[].circuit: 회로 이름 (기능 drawingCircuit — 같은 스위치로 켜지는 조명 묶기, 예: '거실 1')
//   confirmedAt·confirmedBy: 확정(기능 drawingConfirm) — 고객 화면·계약서에는 확정된 도면만. 그림·아이콘·도형을 고치면 확정이 풀림
//   도면 그림은 영수증·사진과 같은 표(paymentReceipts)에 kind 'drawing' (사진 저장소를 켜면 저장소로)
//   보기: 계약 보기 권한 · 고치기: 계약 수정 권한
// ============================================================
import { ApiError, nowIso } from './core.js';
import { hasFeature } from '../constants.js';
import { nextId } from './runtime.js';

export const DRAWING_KIND = 'drawing';
export const DRAWINGS_MAX = 20; // 계약 하나에 도면(공간) 최대
export const ICONS_MAX = 400; // 도면 하나에 아이콘 최대
const IMAGE_MAX = 4 * 1024 * 1024; // 도면 그림 1장 최대 약 4MB (화면에서 줄여서 올림)

// 조명 아이콘 종류 (화면 모양은 components/DrawingEditor.jsx 의 ICONS)
export const SHAPES_MAX = 300; // 도면 하나에 도형·선·글자 최대
export const SHAPE_KINDS = ['rect', 'ellipse', 'line', 'arrow', 'text', 'dim'];
export const SHAPE_COLORS = ['#ef4444', '#2563eb', '#16a34a', '#111827', '#f59e0b', '#9333ea'];
export const ICON_TYPES = ['downlight', 'recessed', 'ceilingfan', 'pendant', 'indirect', 'track', 'wall', 'spot', 'sensor', 'switch', 'outlet', 'ceiling', 'panel', 'etc'];

// 도면 그림 찾기 (사진 표에 kind 도면으로 저장)
const imageOf = (db, c, imageId) => (db.paymentReceipts || []).find((r) => r.id === imageId && r.contractId === c.id && r.kind === DRAWING_KIND);

// 도면 목록 (그림 포함)
export function listDrawings(db, c) {
  return (c.drawings || []).map((d) => ({ ...d, image: imageOf(db, c, d.imageId)?.image || '' }));
}

// 숫자를 범위 안으로 (소수 둘째 자리)
const num = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round((Number(v) || 0) * 100) / 100));
// 회로 이름 정리 (20자)
const cleanCircuit = (v) => String(v || '').trim().slice(0, 20);
// 치수선 실제 길이(mm) — 숫자만 6자리까지
const cleanMm = (v) => String(v ?? '').replace(/[^0-9]/g, '').replace(/^0+/, '').slice(0, 6);

// 아이콘 목록 검사·정리 (종류·좌표·품목 줄·메모·잠금·회로)
function cleanIcons(icons, lineCount) {
  return (Array.isArray(icons) ? icons : []).slice(0, ICONS_MAX).map((ic, i) => ({
    id: String(ic?.id || `i${i + 1}`).slice(0, 20),
    type: ICON_TYPES.includes(ic?.type) ? ic.type : 'etc',
    x: num(ic?.x, 0, 100),
    y: num(ic?.y, 0, 100),
    line: Number.isInteger(ic?.line) && ic.line >= 0 && ic.line < lineCount ? ic.line : null,
    note: String(ic?.note || '').trim().slice(0, 100),
    ...(ic?.lock ? { lock: true } : {}), // 잠금 (기능 drawingUxSafe — 실수로 안 움직이게)
    ...(cleanCircuit(ic?.circuit) ? { circuit: cleanCircuit(ic.circuit) } : {}), // 회로 (기능 drawingCircuit)
    ...(cleanRot(ic?.rot) ? { rot: cleanRot(ic.rot) } : {}), // 돌린 각도 (기능 drawingRotate, 0 이면 안 남김)
    ...(cleanScale(ic?.scale) !== 1 ? { scale: cleanScale(ic.scale) } : {}), // 크기 배율 (기능 drawingDirect, 1 이면 안 남김)
  }));
}
// 아이콘 크기 배율: 0.4~4, 0.05 단위 (없으면 1)
export const cleanScale = (v) => (Number(v) > 0 ? Math.min(4, Math.max(0.4, Math.round(Number(v) * 20) / 20)) : 1);
// 아이콘 각도: 0~359 정수 (0 은 없음)
export const cleanRot = (v) => ((Math.round(Number(v) || 0) % 360) + 360) % 360;

// 내용 비교용 글자 — DB(JSONB)가 키 순서를 바꿔 저장하므로 키를 정렬해서 비교
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const sig = (v) => JSON.stringify(canon(v));

// 도형·선·글자 목록 검사·정리
function cleanShapes(shapes) {
  return (Array.isArray(shapes) ? shapes : [])
    .filter((s) => SHAPE_KINDS.includes(s?.kind))
    .slice(0, SHAPES_MAX)
    .map((s, i) => ({
      id: String(s.id || `s${i + 1}`).slice(0, 20),
      kind: s.kind,
      x: num(s.x, 0, 100),
      y: num(s.y, 0, 100),
      x2: num(s.x2 ?? s.x, 0, 100),
      y2: num(s.y2 ?? s.y, 0, 100),
      text: s.kind === 'text' ? String(s.text || '').trim().slice(0, 100) : s.kind === 'dim' ? cleanMm(s.text) : '',
      color: SHAPE_COLORS.includes(s.color) ? s.color : SHAPE_COLORS[0],
      size: Math.min(8, Math.max(1, Math.round(Number(s.size) || 3))),
      fill: !!s.fill && (s.kind === 'rect' || s.kind === 'ellipse'),
      ...(s.lock ? { lock: true } : {}),
    }))
    .filter((s) => s.kind !== 'text' || s.text);
}

// 도면 저장: drawingId 가 없으면 새 도면(그림 필수), 있으면 이름·아이콘(·그림 바꾸기)
export function saveDrawing(db, user, c, { drawingId, name, image, w, h, icons, shapes, spec } = {}) {
  c.drawings = c.drawings || [];
  let d = drawingId ? c.drawings.find((x) => x.id === Number(drawingId)) : null;
  if (drawingId && !d) throw new ApiError('도면을 찾을 수 없습니다.', 'NOT_FOUND');
  if (!d && c.drawings.length >= DRAWINGS_MAX) throw new ApiError(`도면은 계약 1건당 ${DRAWINGS_MAX}장까지 둘 수 있습니다.`);
  if (!d && !image) throw new ApiError('도면 그림(사진·이미지 파일)을 올려 주세요.');
  if (image) {
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(image))) throw new ApiError('도면은 그림 파일(jpg, png)로 올려 주세요. PDF 는 그림으로 저장해서 올려 주세요.');
    if (image.length > IMAGE_MAX) throw new ApiError('도면 그림이 너무 큽니다.');
  }
  if (!d) {
    const ids = c.drawings.map((x) => x.id);
    d = { id: (ids.length ? Math.max(...ids) : 0) + 1, name: '', imageId: null, icons: [] };
    c.drawings.push(d);
  }
  if (image) {
    db.paymentReceipts = db.paymentReceipts || [];
    if (d.imageId) db.paymentReceipts = db.paymentReceipts.filter((r) => !(r.id === d.imageId && r.contractId === c.id && r.kind === DRAWING_KIND));
    const row = { id: nextId(db, 'paymentReceipts'), companyId: c.companyId, contractId: c.id, paymentId: null, kind: DRAWING_KIND, image, createdAt: nowIso() };
    db.paymentReceipts.push(row);
    d.imageId = row.id;
    d.w = Math.max(1, Math.round(Number(w) || 0)) || null; // 그림 원래 크기 (가로·세로 비율용)
    d.h = Math.max(1, Math.round(Number(h) || 0)) || null;
  }
  d.name = String(name ?? d.name ?? '').trim().slice(0, 30) || `도면 ${c.drawings.indexOf(d) + 1}`;
  const before = sig([d.imageId, d.icons || [], d.shapes || []]);
  const company = db.companies.find((x) => x.id === c.companyId);
  if (icons !== undefined) {
    const next = cleanIcons(icons, (c.lineItems || []).length);
    // 회로 기능(drawingCircuit)이 꺼진 업체: 새 회로는 못 넣고, 이미 있던 아이콘의 회로만 그대로
    if (!hasFeature(company, 'drawingCircuit')) {
      const prev = new Map((d.icons || []).map((ic) => [ic.id, ic.circuit]));
      next.forEach((ic) => {
        if (prev.get(ic.id)) ic.circuit = prev.get(ic.id);
        else delete ic.circuit;
      });
    }
    // 돌리기 기능(drawingRotate)도 직접 조작(drawingDirect)도 꺼진 업체: 각도는 바꾸지 못함 (이미 있던 각도만 그대로)
    if (!hasFeature(company, 'drawingRotate') && !hasFeature(company, 'drawingDirect')) {
      const prev = new Map((d.icons || []).map((ic) => [ic.id, ic.rot]));
      next.forEach((ic) => {
        if (prev.get(ic.id)) ic.rot = prev.get(ic.id);
        else delete ic.rot;
      });
    }
    // 직접 조작 기능(drawingDirect)이 꺼진 업체: 크기 배율은 바꾸지 못함 (이미 있던 배율만 그대로)
    if (!hasFeature(company, 'drawingDirect')) {
      const prev = new Map((d.icons || []).map((ic) => [ic.id, ic.scale]));
      next.forEach((ic) => {
        if (prev.get(ic.id)) ic.scale = prev.get(ic.id);
        else delete ic.scale;
      });
    }
    d.icons = next;
  }
  if (shapes !== undefined) {
    let next = cleanShapes(shapes);
    // 치수 기능(drawingScale)이 꺼진 업체: 새 치수선은 못 넣음 (이미 있던 것은 그대로)
    if (!hasFeature(company, 'drawingScale')) {
      const prev = new Set((d.shapes || []).filter((x) => x.kind === 'dim').map((x) => x.id));
      next = next.filter((x) => x.kind !== 'dim' || prev.has(x.id));
    }
    d.shapes = next;
  }
  if (spec !== undefined) d.spec = !!spec; // ★ 스펙 도면 (기능 drawingTools — 불러오기 목록 맨 위)
  // 확정된 도면의 내용(그림·아이콘·도형)이 바뀌면 확정을 풂 → 다시 확정해야 고객에게 보임
  if (d.confirmedAt && sig([d.imageId, d.icons || [], d.shapes || []]) !== before) {
    d.confirmedAt = null;
    d.confirmedBy = '';
  }
  d.updatedAt = nowIso();
  d.byName = user.name || '';
  c.updatedAt = nowIso();
  return d;
}

// 확정 / 확정 취소
export function confirmDrawing(user, c, drawingId, on = true) {
  const d = (c.drawings || []).find((x) => x.id === Number(drawingId));
  if (!d) throw new ApiError('도면을 찾을 수 없습니다.', 'NOT_FOUND');
  d.confirmedAt = on ? nowIso() : null;
  d.confirmedBy = on ? user.name || '' : '';
  c.updatedAt = nowIso();
  return d;
}

// 고객에게 보여 줄 도면 — 확정 기능(drawingConfirm)을 켠 업체는 확정된 것만
export function customerDrawingList(db, c) {
  const company = db.companies.find((x) => x.id === c.companyId);
  const all = c.drawings || [];
  return hasFeature(company, 'drawingConfirm') ? all.filter((d) => d.confirmedAt) : all;
}

// 도면 지우기 (그림도 함께)
export function removeDrawing(db, c, drawingId) {
  const d = (c.drawings || []).find((x) => x.id === Number(drawingId));
  if (!d) throw new ApiError('도면을 찾을 수 없습니다.', 'NOT_FOUND');
  db.paymentReceipts = (db.paymentReceipts || []).filter((r) => !(r.id === d.imageId && r.contractId === c.id && r.kind === DRAWING_KIND));
  c.drawings = c.drawings.filter((x) => x !== d);
  c.updatedAt = nowIso();
  return d;
}

// ============================================================
// 설치 체크 (기능 drawingField) — 기사가 현장에서 도면 아이콘을 눌러 '설치 완료' 표시
//   도면의 installed { 아이콘id: { at, by } } 에 따로 저장 (아이콘·도형과 섞지 않음 → 사무실이 도면을 고쳐 저장해도 체크가 남고,
//   확정된 도면도 풀리지 않음). 지운 아이콘의 체크는 세지 않음
// ============================================================
// 도면 하나의 설치 수 { done, total }
export function installCount(d) {
  const ids = new Set((d.icons || []).map((ic) => ic.id));
  return { done: Object.keys(d.installed || {}).filter((id) => ids.has(id)).length, total: ids.size };
}
// 계약 전체 설치 수 (도면 모두 더함)
export function contractInstallCount(c) {
  return (c.drawings || []).reduce((a, d) => {
    const n = installCount(d);
    return { done: a.done + n.done, total: a.total + n.total };
  }, { done: 0, total: 0 });
}
// 설치 체크 바꾸기: iconIds 를 on(설치함) / off(취소) — 도면에 없는 아이콘은 무시
export function setInstalled(user, c, drawingId, iconIds, on = true) {
  const d = (c.drawings || []).find((x) => x.id === Number(drawingId));
  if (!d) throw new ApiError('도면을 찾을 수 없습니다.', 'NOT_FOUND');
  const ids = new Set((d.icons || []).map((ic) => ic.id));
  const want = [].concat(iconIds || []).map(String).filter((id) => ids.has(id)).slice(0, ICONS_MAX);
  const next = { ...(d.installed || {}) };
  want.forEach((id) => {
    if (on) next[id] = next[id] || { at: nowIso(), by: user.name || '' };
    else delete next[id];
  });
  // 지워진 아이콘의 체크는 정리
  Object.keys(next).forEach((id) => !ids.has(id) && delete next[id]);
  if (Object.keys(next).length) d.installed = next;
  else delete d.installed;
  c.updatedAt = nowIso();
  return installCount(d);
}
// ============================================================
// 도면 수량 → 자재 요청 (기능 drawingMaterial) — 모든 도면의 아이콘을 세어 요청 글로
//   계약 품목 줄에 이어진 아이콘은 그 품목 이름(+상세)으로, 안 이어진 아이콘은 아이콘 종류 이름으로 묶음
//   예: "다운라이트 3인치 화이트 × 12개\n실링팬 코타 × 1개" — 화면에서 사람이 고쳐서 보냄
// ============================================================
const ICON_NAMES = { downlight: '다운라이트', recessed: '우물·매입등', ceilingfan: '실링팬', pendant: '펜던트', indirect: '간접조명', track: '레일등', wall: '벽등', spot: '스포트', sensor: '센서등', switch: '스위치', outlet: '콘센트', etc: '기타' };
export function drawingMaterialText(c) {
  const lines = c.lineItems || [];
  const rows = new Map(); // 이름 → 개수 (처음 나온 순서대로)
  (c.drawings || []).forEach((d) =>
    (d.icons || []).forEach((ic) => {
      const l = Number.isInteger(ic.line) ? lines[ic.line] : null;
      const name = l ? [l.name, l.detail].filter(Boolean).join(' ') : ICON_NAMES[ic.type] || '기타';
      rows.set(name, (rows.get(name) || 0) + 1);
    }),
  );
  const list = [...rows].map(([name, qty]) => ({ name, qty }));
  return { rows: list, count: list.reduce((n, r) => n + r.qty, 0), text: list.map((r) => `${r.name} × ${r.qty}개`).join('\n').slice(0, 1000) };
}
// 기사에게 보낼 도면 (그림 + 아이콘·글자만 — 회로·치수·메모 등 내부 표시는 뺌)
export function fieldDrawings(db, c) {
  const looks = lineLooks(db, c); // 상품에 정한 색(세트 = 빨강)·올린 이미지도 사무실 도면과 같게
  return (c.drawings || []).map((d) => ({
    id: d.id,
    name: d.name,
    w: d.w || null,
    h: d.h || null,
    image: imageOf(db, c, d.imageId)?.image || '',
    icons: (d.icons || []).map((ic) => ({ id: ic.id, type: ic.type, x: ic.x, y: ic.y, ...(ic.rot ? { rot: ic.rot } : {}), ...(ic.scale ? { scale: ic.scale } : {}), line: ic.line ?? null, ...(looks[ic.line]?.drawingColor ? { color: looks[ic.line].drawingColor } : {}), ...(looks[ic.line]?.iconKey ? { iconKey: looks[ic.line].iconKey } : {}), note: ic.note || '', installed: !!d.installed?.[ic.id] })),
    texts: (d.shapes || []).filter((sh) => sh.kind === 'text').map((sh) => ({ id: sh.id, x: sh.x, y: sh.y, text: sh.text, color: sh.color, size: sh.size })),
    ...installCount(d),
  }));
}

// ============================================================
// 도면 도우미 (기능 drawingTools) — 아르떼 회의: 계약 품목만 아이콘으로, 상품별(세트) 색, 견적서↔도면 확인, 스펙 도면 불러오기
//   상품: drawingIcon(아이콘 종류) · drawingColor(아이콘 색, 예: 세트 상품은 빨강) — 계약 품목 줄로 이어짐
//   도면: spec(★ 스펙 도면 — 같은 아파트·타입 계약에서 불러올 때 맨 위에)
// ============================================================
export const isHexColor = (v) => /^#[0-9a-f]{6}$/i.test(String(v || ''));

// 계약 품목 줄마다 도면 아이콘 모양 (상품관리 설정) — 기능이 꺼져 있으면 빈 값
export function lineLooks(db, c) {
  const company = db.companies.find((x) => x.id === c.companyId);
  const on = hasFeature(company, 'drawingIconColors'); // 도면 도우미 세부 기능 (drawingTools 가 꺼지면 함께 꺼짐)
  const own = hasFeature(company, 'productIconImage') ? company?.drawingInfo || {} : {}; // 상품마다 올린 아이콘 이미지 (기능 productIconImage): iconKey 'p상품번호'
  return (c.lineItems || []).map((l) => {
    const mine = l.productId && own[`p${l.productId}`]?.icon ? { iconKey: `p${l.productId}` } : {};
    if (!on) return mine;
    const p = l.productId ? db.products.find((x) => x.id === l.productId && x.companyId === c.companyId) : null;
    return { drawingIcon: ICON_TYPES.includes(p?.drawingIcon) ? p.drawingIcon : '', drawingColor: isHexColor(p?.drawingColor) ? p.drawingColor : '', ...mine };
  });
}

// 계약 품목 줄마다 제품 설명 (이름·수량·내용·사양·사진, 금액 없음) — 고객 도면(customerApp.drawings)·기사 도면(engineerApp.drawingLines) 공통
export function productLines(db, c) {
  const photoOf = (pid) => (db.paymentReceipts || []).find((r) => r.kind === 'productPhoto' && r.productId === pid && r.companyId === c.companyId)?.image || '';
  const looks = lineLooks(db, c);
  return (c.lineItems || []).map((l, i) => {
    const p = l.productId ? db.products.find((x) => x.id === l.productId && x.companyId === c.companyId) : null;
    return { name: l.name, qty: l.qty, detail: l.detail || '', spec: p?.spec || '', photo: p?.hasPhoto ? photoOf(p.id) : '', ...looks[i] };
  });
}

// 아파트 이름 비교용 (띄어쓰기·대소문자 무시)
const aptKey = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();

// 불러올 수 있는 도면: 같은 아파트(이름) 다른 계약의 도면 — 같은 타입·★스펙·최근 순 / q: 다른 아파트 이름으로 찾기
export function drawingSources(db, c, { q = '' } = {}) {
  const want = aptKey(q || c.aptName);
  if (!want) return [];
  return db.contracts
    .filter((x) => x.companyId === c.companyId && x.id !== c.id && !x.deletedAt && (x.drawings || []).length && aptKey(x.aptName).includes(want))
    .map((x) => ({
      contractId: x.id,
      customerName: x.customerName,
      aptName: x.aptName || '',
      dong: x.dong || '',
      ho: x.ho || '',
      aptType: x.aptType || '',
      area: x.area || '',
      contractDate: x.contractDate || '',
      sameType: !!c.aptType && aptKey(x.aptType) === aptKey(c.aptType),
      spec: x.drawings.some((d) => d.spec),
      drawings: x.drawings.map((d) => ({ id: d.id, name: d.name, icons: (d.icons || []).length, shapes: (d.shapes || []).length, spec: !!d.spec })),
    }))
    .sort((a, b) => b.sameType - a.sameType || b.spec - a.spec || b.contractDate.localeCompare(a.contractDate))
    .slice(0, 30);
}

// 다른 계약 도면 복사 — 그림·도형은 그대로, icons 를 고르면 아이콘도 (제품 연결은 같은 품목 이름이 있을 때만)
export function copyDrawings(db, user, c, from, { drawingIds, icons = true } = {}) {
  const pick = new Set((Array.isArray(drawingIds) ? drawingIds : []).map(Number));
  const src = (from.drawings || []).filter((d) => !pick.size || pick.has(d.id));
  if (!src.length) throw new ApiError('불러올 도면을 골라 주세요.');
  c.drawings = c.drawings || [];
  if (c.drawings.length + src.length > DRAWINGS_MAX) throw new ApiError(`도면은 계약 1건당 ${DRAWINGS_MAX}장까지입니다. (지금 ${c.drawings.length}장)`);
  const names = (c.lineItems || []).map((l) => l.name);
  const fromNames = (from.lineItems || []).map((l) => l.name);
  const used = new Set(c.drawings.map((d) => d.name));
  db.paymentReceipts = db.paymentReceipts || [];
  const out = [];
  src.forEach((d) => {
    const img = imageOf(db, from, d.imageId);
    if (!img) throw new ApiError(`[${d.name}] 도면 그림을 찾을 수 없습니다.`, 'NOT_FOUND');
    const row = { id: nextId(db, 'paymentReceipts'), companyId: c.companyId, contractId: c.id, paymentId: null, kind: DRAWING_KIND, image: img.image, createdAt: nowIso() };
    db.paymentReceipts.push(row);
    let name = d.name;
    for (let k = 2; used.has(name); k++) name = `${d.name} ${k}`;
    used.add(name);
    const ids = c.drawings.map((x) => x.id);
    const nd = {
      id: (ids.length ? Math.max(...ids) : 0) + 1,
      name: name.slice(0, 30),
      imageId: row.id,
      w: d.w || null,
      h: d.h || null,
      icons: icons
        ? (d.icons || []).map((ic) => {
            const nm = Number.isInteger(ic.line) ? fromNames[ic.line] : null;
            const k = nm ? names.indexOf(nm) : -1;
            return { ...ic, line: k >= 0 ? k : null };
          })
        : [],
      shapes: (d.shapes || []).map((s) => ({ ...s })),
      copiedFrom: from.id,
      updatedAt: nowIso(),
      byName: user.name || '',
    };
    c.drawings.push(nd);
    out.push(nd);
  });
  c.updatedAt = nowIso();
  return out;
}

// ============================================================
// 아파트 타입 기본 도면 (기능 aptTypePlans) — 아파트관리에서 아파트마다 타입(예: 84A·59B)을 등록하고
//   타입마다 기본 도면(평면도)을 저장 → 같은 아파트·타입 계약의 도면 화면에서 바로 불러오기
//   아파트: types: [{ id, name(타입), area(평형·면적 메모), plans: [{ id, name, imageId, w, h, icons, shapes, updatedAt, byName }] }]
//     plans.icons: 계약 품목 번호 대신 품목 이름(lineName) — 불러올 때 같은 이름 품목에 이어 붙임
//   그림: paymentReceipts 의 kind 'aptPlan', contractId = -아파트번호 (계약 영수증과 겹치지 않게 · 서버는 그 번호로만 읽음)
// ============================================================
export const APT_PLAN_KIND = 'aptPlan';
export const APT_TYPES_MAX = 30; // 아파트 하나에 타입 최대
export const APT_PLANS_MAX = 10; // 타입 하나에 기본 도면 최대
// 아파트 기본 도면 그림은 계약번호 자리에 −아파트번호로 저장
export const aptPlanCid = (aptId) => -Math.abs(Number(aptId) || 0);
// 타입 이름 비교용 ('84A타입' = '84a')
export const typeKey = (s) => aptKey(s).replace(/타입$/, '');

// 기본 도면 그림 찾기
const planImageOf = (db, apt, imageId) => (db.paymentReceipts || []).find((r) => r.id === imageId && r.contractId === aptPlanCid(apt.id) && r.kind === APT_PLAN_KIND);
// 다음 번호 (목록 안에서)
const nextLocalId = (arr) => (arr.length ? Math.max(...arr.map((x) => Number(x.id) || 0)) : 0) + 1;
// 기본 도면 요약 (그림 없이 이름·크기·아이콘 수)
const planMeta = (p) => ({ id: p.id, name: p.name, w: p.w || null, h: p.h || null, icons: (p.icons || []).length, shapes: (p.shapes || []).length, updatedAt: p.updatedAt || '', byName: p.byName || '' });
// 아파트 타입들 요약 (화면용)
export const typesMeta = (apt) => (apt.types || []).map((t) => ({ id: t.id, name: t.name, area: t.area || '', plans: (t.plans || []).map(planMeta) }));

// 계약의 현장 이름 → 아파트관리의 아파트 (띄어쓰기·대소문자 무시)
export function aptOfContract(db, c) {
  const k = aptKey(c.aptName);
  if (!k) return null;
  const same = db.apartments.filter((a) => a.companyId === c.companyId && aptKey(a.name) === k);
  return same.find((a) => (a.types || []).length) || same[0] || null;
}

// 타입 목록 저장 (이름·면적, 순서) — 빠진 타입의 도면 그림은 지움
export function saveAptTypes(db, apt, input = []) {
  const old = apt.types || [];
  const seen = new Set();
  const out = [];
  (Array.isArray(input) ? input : []).forEach((t) => {
    const name = String(t?.name || '').trim().replace(/\s*타입$/, '').slice(0, 20);
    if (!name || seen.has(typeKey(name))) return;
    seen.add(typeKey(name));
    const prev = t?.id ? old.find((x) => x.id === Number(t.id)) : null;
    out.push({ id: prev?.id || 0, name, area: String(t?.area || '').trim().slice(0, 30), plans: prev?.plans || [] });
  });
  if (out.length > APT_TYPES_MAX) throw new ApiError(`타입은 아파트 하나에 ${APT_TYPES_MAX}개까지 등록할 수 있습니다.`);
  let next = nextLocalId(old);
  out.forEach((t) => {
    if (!t.id) t.id = next++;
  });
  const keep = new Set(out.flatMap((t) => t.plans.map((p) => p.imageId)));
  const gone = new Set(old.flatMap((t) => (t.plans || []).map((p) => p.imageId)).filter((id) => !keep.has(id)));
  if (gone.size) db.paymentReceipts = (db.paymentReceipts || []).filter((r) => !(r.kind === APT_PLAN_KIND && r.contractId === aptPlanCid(apt.id) && gone.has(r.id)));
  apt.types = out;
  apt.updatedAt = nowIso();
  return typesMeta(apt);
}

// 타입 찾기 (없으면 오류)
const findType = (apt, typeId) => {
  const t = (apt.types || []).find((x) => x.id === Number(typeId));
  if (!t) throw new ApiError('타입을 찾을 수 없습니다. 화면을 새로 고쳐 주세요.', 'NOT_FOUND');
  return t;
};

// 타입에 기본 도면 하나 넣기 (최대 장수 검사, 그림 저장)
function pushPlan(db, user, apt, t, { name, image, w, h, icons = [], shapes = [] }) {
  t.plans = t.plans || [];
  if (t.plans.length >= APT_PLANS_MAX) throw new ApiError(`기본 도면은 타입 하나에 ${APT_PLANS_MAX}장까지입니다.`);
  db.paymentReceipts = db.paymentReceipts || [];
  const row = { id: nextId(db, 'paymentReceipts'), companyId: apt.companyId, contractId: aptPlanCid(apt.id), apartmentId: apt.id, paymentId: null, kind: APT_PLAN_KIND, image, createdAt: nowIso() };
  db.paymentReceipts.push(row);
  const used = new Set(t.plans.map((p) => p.name));
  let nm = String(name || '').trim().slice(0, 30) || `도면 ${t.plans.length + 1}`;
  for (let k = 2; used.has(nm); k++) nm = `${String(name || '도면').trim().slice(0, 26)} ${k}`;
  const p = {
    id: nextLocalId(t.plans),
    name: nm,
    imageId: row.id,
    w: Math.max(1, Math.round(Number(w) || 0)) || null,
    h: Math.max(1, Math.round(Number(h) || 0)) || null,
    icons: (Array.isArray(icons) ? icons : []).slice(0, ICONS_MAX).map((ic, i) => ({
      id: String(ic?.id || `i${i + 1}`).slice(0, 20),
      type: ICON_TYPES.includes(ic?.type) ? ic.type : 'etc',
      x: num(ic?.x, 0, 100),
      y: num(ic?.y, 0, 100),
      lineName: String(ic?.lineName || '').slice(0, 100),
      note: String(ic?.note || '').trim().slice(0, 100),
    })),
    shapes: cleanShapes(shapes),
    updatedAt: nowIso(),
    byName: user.name || '',
  };
  t.plans.push(p);
  apt.updatedAt = nowIso();
  return p;
}

// 아파트관리에서 도면 파일 올리기
export function addAptPlan(db, user, apt, typeId, { name, image, w, h } = {}) {
  const t = findType(apt, typeId);
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(image || ''))) throw new ApiError('도면은 그림 파일(jpg, png)로 올려 주세요.');
  if (image.length > IMAGE_MAX) throw new ApiError('도면 그림이 너무 큽니다.');
  return planMeta(pushPlan(db, user, apt, t, { name, image, w, h }));
}

// 기본 도면 이름 바꾸기
export function renameAptPlan(apt, typeId, planId, name) {
  const p = (findType(apt, typeId).plans || []).find((x) => x.id === Number(planId));
  if (!p) throw new ApiError('도면을 찾을 수 없습니다.', 'NOT_FOUND');
  p.name = String(name || '').trim().slice(0, 30) || p.name;
  apt.updatedAt = nowIso();
  return planMeta(p);
}

// 기본 도면 지우기 (그림도 함께)
export function removeAptPlan(db, apt, typeId, planId) {
  const t = findType(apt, typeId);
  const p = (t.plans || []).find((x) => x.id === Number(planId));
  if (!p) throw new ApiError('도면을 찾을 수 없습니다.', 'NOT_FOUND');
  db.paymentReceipts = (db.paymentReceipts || []).filter((r) => !(r.id === p.imageId && r.contractId === aptPlanCid(apt.id) && r.kind === APT_PLAN_KIND));
  t.plans = t.plans.filter((x) => x !== p);
  apt.updatedAt = nowIso();
}

// 기본 도면 그림들 (미리보기) — planIds 가 없으면 그 타입 전부
export function aptPlanImages(db, apt, typeId, planIds) {
  const t = findType(apt, typeId);
  const pick = Array.isArray(planIds) && planIds.length ? new Set(planIds.map(Number)) : null;
  return (t.plans || []).filter((p) => !pick || pick.has(p.id)).map((p) => ({ ...planMeta(p), icons: p.icons || [], shapes: p.shapes || [], image: planImageOf(db, apt, p.imageId)?.image || '' }));
}

// 이 계약에 맞는 기본 도면: 같은 아파트의 타입들 (같은 타입이 맨 위 · matchTypeId)
export function typePlansFor(db, c) {
  const apt = aptOfContract(db, c);
  if (!apt) return { apartmentId: null, aptName: c.aptName || '', aptType: c.aptType || '', matchTypeId: null, types: [] };
  const types = typesMeta(apt);
  const match = c.aptType ? types.find((t) => typeKey(t.name) === typeKey(c.aptType)) : null;
  return {
    apartmentId: apt.id,
    aptName: apt.name,
    aptType: c.aptType || '',
    matchTypeId: match?.id || null,
    types: match ? [match, ...types.filter((t) => t !== match)] : types,
  };
}

// 기본 도면 → 계약 도면으로 복사 (아이콘은 같은 이름 품목에 연결)
export function copyTypePlans(db, user, c, apt, typeId, { planIds, icons = true } = {}) {
  const t = findType(apt, typeId);
  const pick = new Set((Array.isArray(planIds) ? planIds : []).map(Number));
  const src = (t.plans || []).filter((p) => !pick.size || pick.has(p.id));
  if (!src.length) throw new ApiError('불러올 기본 도면이 없습니다.');
  c.drawings = c.drawings || [];
  if (c.drawings.length + src.length > DRAWINGS_MAX) throw new ApiError(`도면은 계약 1건당 ${DRAWINGS_MAX}장까지입니다. (지금 ${c.drawings.length}장)`);
  const names = (c.lineItems || []).map((l) => l.name);
  const used = new Set(c.drawings.map((d) => d.name));
  db.paymentReceipts = db.paymentReceipts || [];
  const out = [];
  src.forEach((p) => {
    const img = planImageOf(db, apt, p.imageId);
    if (!img) throw new ApiError(`[${p.name}] 도면 그림을 찾을 수 없습니다.`, 'NOT_FOUND');
    const row = { id: nextId(db, 'paymentReceipts'), companyId: c.companyId, contractId: c.id, paymentId: null, kind: DRAWING_KIND, image: img.image, createdAt: nowIso() };
    db.paymentReceipts.push(row);
    let name = p.name;
    for (let k = 2; used.has(name); k++) name = `${p.name} ${k}`;
    used.add(name);
    const nd = {
      id: nextLocalId(c.drawings),
      name: name.slice(0, 30),
      imageId: row.id,
      w: p.w || null,
      h: p.h || null,
      icons: icons
        ? (p.icons || []).map(({ lineName, ...ic }) => {
            const k = lineName ? names.indexOf(lineName) : -1;
            return { ...ic, line: k >= 0 ? k : null };
          })
        : [],
      shapes: (p.shapes || []).map((s) => ({ ...s })),
      fromTypePlan: `${apt.name} ${t.name}`,
      updatedAt: nowIso(),
      byName: user.name || '',
    };
    c.drawings.push(nd);
    out.push(nd);
  });
  c.updatedAt = nowIso();
  return out;
}

// 계약 도면 → 그 아파트·타입의 기본 도면으로 저장 (아파트·타입이 없으면 새로 만듦)
export function saveAsTypePlan(db, user, c, drawingId, { typeName, icons = true } = {}) {
  const d = (c.drawings || []).find((x) => x.id === Number(drawingId));
  if (!d) throw new ApiError('도면을 찾을 수 없습니다.', 'NOT_FOUND');
  const tName = String(typeName ?? c.aptType ?? '').trim().replace(/\s*타입$/, '').slice(0, 20);
  if (!String(c.aptName || '').trim()) throw new ApiError('계약에 아파트(현장) 이름이 없습니다. 계약 정보에서 먼저 적어 주세요.');
  if (!tName) throw new ApiError('타입을 적어 주세요. (예: 84A)');
  const img = imageOf(db, c, d.imageId);
  if (!img) throw new ApiError('도면 그림을 찾을 수 없습니다.', 'NOT_FOUND');
  let apt = aptOfContract(db, c);
  if (!apt) {
    apt = { id: nextId(db, 'apartments'), companyId: c.companyId, sido: '', sigungu: '', name: String(c.aptName).trim(), createdAt: nowIso() };
    db.apartments.push(apt);
  }
  apt.types = apt.types || [];
  let t = apt.types.find((x) => typeKey(x.name) === typeKey(tName));
  if (!t) {
    if (apt.types.length >= APT_TYPES_MAX) throw new ApiError(`타입은 아파트 하나에 ${APT_TYPES_MAX}개까지입니다.`);
    t = { id: nextLocalId(apt.types), name: tName, area: String(c.area || '').trim().slice(0, 30), plans: [] };
    apt.types.push(t);
  }
  const names = (c.lineItems || []).map((l) => l.name);
  const p = pushPlan(db, user, apt, t, {
    name: d.name,
    image: img.image,
    w: d.w,
    h: d.h,
    icons: icons ? (d.icons || []).map(({ line, ...ic }) => ({ ...ic, lineName: Number.isInteger(line) ? names[line] || '' : '' })) : [],
    shapes: d.shapes || [],
  });
  return { apartmentId: apt.id, aptName: apt.name, typeId: t.id, typeName: t.name, plan: planMeta(p) };
}

// ── 자주 쓰는 배치 (기능 drawingPresets) — 업체 정보 drawingPresets 에 저장 ──
//   [{ id, name, icons: [{ type, x, y, note, productId, lineName }], shapes: [...], byName, updatedAt }]
//   x·y 는 묶음 왼쪽 위를 0 으로 한 상대 위치(%) — 놓을 때 누른 자리에 맞춰 옮김
//   productId·lineName: 놓을 때 이 계약의 같은 상품(없으면 같은 이름) 품목 줄로 연결
export const PRESETS_MAX = 30;
export const PRESET_ITEMS_MAX = 100;
export function cleanPreset(p = {}) {
  const name = String(p.name || '').trim().slice(0, 30);
  if (!name) throw new ApiError('배치 이름을 넣어 주세요.');
  const icons = (Array.isArray(p.icons) ? p.icons : []).slice(0, PRESET_ITEMS_MAX).map((ic) => ({
    type: ICON_TYPES.includes(ic?.type) ? ic.type : 'etc',
    x: num(ic?.x, 0, 100),
    y: num(ic?.y, 0, 100),
    note: String(ic?.note || '').trim().slice(0, 100),
    productId: Number.isInteger(Number(ic?.productId)) && Number(ic.productId) > 0 ? Number(ic.productId) : null,
    lineName: String(ic?.lineName || '').trim().slice(0, 60),
  }));
  const shapes = cleanShapes(p.shapes).slice(0, PRESET_ITEMS_MAX).map(({ lock, id, ...rest }) => rest); // eslint-disable-line no-unused-vars
  if (!icons.length && !shapes.length) throw new ApiError('저장할 아이콘·도형을 먼저 골라 주세요.');
  return { name, icons, shapes };
}
