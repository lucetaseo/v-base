// 시공 도면 → 그림 파일(PNG) 한 장: 도면 그림 위에 도형·선·글자와 조명 아이콘을 그려 넣음
//   고객 확인 페이지 [📄 문서 내려받기]에서 사용 (화면의 DrawingEditor / ShapeLayer 와 같은 크기 비율)
//   opts (도면 2단계 drawingPlus — 사무실 편집 화면 [🖼 수량표 붙은 그림 받기]):
//     lines: 계약 품목 줄 (상품에 정한 색·그 상품만의 아이콘 이미지)
//     layers: 보기 층 { icons, circuits, shapes, dims } · circuits: 회로 선 그리기 · sheet: { lines } 도면 아래 수량표
import { ICONS } from '../components/DrawingEditor.jsx';
import { drawSymbol, iconImages, iconKeyOf, symbolsOn } from './drawingSymbols.js';
import { ALL_LAYERS, circuitPaths, dimLabel, mmPerPx, shapesInLayers } from './drawingPlus.js';

// 그림 불러오기
function loadImage(src) {
  return new Promise((ok, fail) => {
    const img = new Image();
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous'; // 사진 저장소 주소: 그림 파일로 만들 수 있게
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error('도면 그림을 불러오지 못했습니다.'));
    img.src = src;
  });
}

// 도면 그림 + 아이콘·도형 → 그림 파일(PNG)
export async function drawingToBlob(d, opts = {}) {
  const layers = opts.layers || ALL_LAYERS;
  const img = await loadImage(d.image);
  const w = img.naturalWidth || d.w || 1000;
  const h = img.naturalHeight || d.h || 700;
  // 업체가 올린 아이콘 이미지 (기능 drawingIconImage) — 못 불러오면 원래 아이콘으로
  const own = {};
  const lines = opts.lines || opts.sheet?.lines || [];
  const kinds = [...new Set((d.icons || []).flatMap((ic) => [ic.type, iconKeyOf(lines[ic.line])]))].filter((t) => iconImages()[t]);
  await Promise.all(kinds.map((t) => loadImage(iconImages()[t]).then((im) => (own[t] = im)).catch(() => {})));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const X = (v) => (v * w) / 100;
  const Y = (v) => (v * h) / 100;

  const k = mmPerPx(d.shapes || [], w, h); // 축척 (치수선 길이 글자)
  for (const s of shapesInLayers(d.shapes || [], layers)) {
    const lw = Math.max(1, w * 0.001 * s.size);
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    const x1 = X(Math.min(s.x, s.x2));
    const y1 = Y(Math.min(s.y, s.y2));
    const bw = X(Math.abs(s.x2 - s.x));
    const bh = Y(Math.abs(s.y2 - s.y));
    if (s.kind === 'rect' || s.kind === 'ellipse') {
      ctx.beginPath();
      if (s.kind === 'rect') ctx.rect(x1, y1, bw, bh);
      else ctx.ellipse(x1 + bw / 2, y1 + bh / 2, bw / 2, bh / 2, 0, 0, Math.PI * 2);
      if (s.fill) {
        ctx.globalAlpha = 0.15;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.stroke();
    } else if (s.kind === 'line' || s.kind === 'arrow') {
      const ax = X(s.x);
      const ay = Y(s.y);
      const bx = X(s.x2);
      const by = Y(s.y2);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      if (s.kind === 'arrow') {
        const a = Math.atan2(by - ay, bx - ax);
        const head = lw * 4;
        ctx.beginPath();
        ctx.moveTo(bx + Math.cos(a) * lw, by + Math.sin(a) * lw);
        ctx.lineTo(bx - Math.cos(a - 0.5) * head, by - Math.sin(a - 0.5) * head);
        ctx.lineTo(bx - Math.cos(a + 0.5) * head, by - Math.sin(a + 0.5) * head);
        ctx.closePath();
        ctx.fill();
      }
    } else if (s.kind === 'dim') {
      // 치수선: 선 + 양 끝 눈금 + 가운데 길이
      const ax = X(s.x), ay = Y(s.y), bx = X(s.x2), by = Y(s.y2);
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const nx = (-(by - ay) / len) * w * 0.008, ny = ((bx - ax) / len) * w * 0.008;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.moveTo(ax - nx, ay - ny);
      ctx.lineTo(ax + nx, ay + ny);
      ctx.moveTo(bx - nx, by - ny);
      ctx.lineTo(bx + nx, by + ny);
      ctx.stroke();
      const fs = w * 0.004 * s.size + 8;
      ctx.font = `bold ${fs}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = fs * 0.25;
      ctx.strokeStyle = '#fff';
      const label = dimLabel(s, k, w, h);
      ctx.strokeText(label, (ax + bx) / 2, (ay + by) / 2 - fs * 0.7);
      ctx.fillText(label, (ax + bx) / 2, (ay + by) / 2 - fs * 0.7);
      ctx.textAlign = 'start';
    } else if (s.kind === 'text' && s.text) {
      ctx.font = `bold ${w * 0.006 * s.size + 6}px sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.lineWidth = w * 0.0015 * s.size;
      ctx.strokeStyle = '#fff';
      ctx.strokeText(s.text, X(s.x), Y(s.y));
      ctx.fillText(s.text, X(s.x), Y(s.y));
    }
  }

  // 회로 선 (점선) — 아이콘 아래에
  const paths = opts.circuits && layers.circuits ? circuitPaths(d.icons || [], w, h) : [];
  for (const p of paths) {
    if (p.points.length < 2) continue;
    ctx.save();
    ctx.strokeStyle = p.color;
    ctx.lineWidth = Math.max(2, w * 0.0025);
    ctx.setLineDash([w * 0.008, w * 0.006]);
    ctx.beginPath();
    p.points.forEach((q, i) => (i ? ctx.lineTo(X(q.x), Y(q.y)) : ctx.moveTo(X(q.x), Y(q.y))));
    ctx.stroke();
    ctx.restore();
  }

  const r = Math.max(12, w * 0.012); // 아이콘 반지름
  const cColor = Object.fromEntries(paths.map((p) => [p.name, p.color]));
  for (const ic of layers.icons ? d.icons || [] : []) {
    const t = ICONS[ic.type] || ICONS.etc;
    // 돌린 아이콘 (기능 drawingRotate): 아이콘 가운데로 옮겨 돌린 뒤 (0,0) 에 그림
    ctx.save();
    ctx.translate(X(ic.x), Y(ic.y));
    if (ic.rot) ctx.rotate((ic.rot * Math.PI) / 180);
    if (ic.scale && ic.scale !== 1) ctx.scale(ic.scale, ic.scale); // 크기 배율 (기능 drawingDirect)
    const cx = 0;
    const cy = 0;
    const half = t.wide ? r * 1.7 : r;
    // 글자 아이콘일 때만 색 바탕 (제품 모양 그림은 바탕 없이)
    const color = lines[ic.line]?.drawingColor || ''; // 상품에 정한 색 (세트 = 빨강)
    const pic = own[iconKeyOf(lines[ic.line])] || own[ic.type];
    if (pic && color) {
      // 올린 이미지: 화면처럼 정한 색 테두리로
      ctx.lineWidth = Math.max(2, r * 0.15);
      ctx.strokeStyle = color;
      ctx.strokeRect(cx - r * 1.2, cy - r * 1.2, r * 2.4, r * 2.4);
    }
    if (!symbolsOn() && !pic) {
      ctx.beginPath();
      if (t.wide) ctx.roundRect(cx - half, cy - r * 0.8, half * 2, r * 1.6, r * 0.4);
      else ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = color || t.color;
      ctx.fill();
      ctx.lineWidth = Math.max(2, r * 0.15);
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }
    if (cColor[ic.circuit]) {
      // 회로 색 테두리
      ctx.beginPath();
      if (t.wide) ctx.roundRect(cx - half - r * 0.35, cy - r * 1.15, half * 2 + r * 0.7, r * 2.3, r * 0.5);
      else ctx.arc(cx, cy, r * 1.35, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(2, r * 0.2);
      ctx.strokeStyle = cColor[ic.circuit];
      ctx.stroke();
    }
    if (pic || symbolsOn()) drawSymbol(ctx, ic.type, t.wide, cx, cy, r * 2.1, color, pic);
    else {
      ctx.fillStyle = '#fff';
      ctx.font = `bold ${r * (t.short.length > 2 ? 0.6 : 0.8)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t.short, cx, cy);
    }
    ctx.restore();
    ctx.textAlign = 'start';
  }

  const out = opts.sheet ? addSheet(canvas, d, opts.sheet.lines || [], paths, layers, own) : canvas;
  return new Promise((ok, fail) => out.toBlob((b) => (b ? ok(b) : fail(new Error('그림 파일을 만들지 못했습니다.'))), 'image/png'));
}

// 도면 그림 아래에 수량표(범례 · 제품별 수량 · 회로)를 붙인 새 그림
function addSheet(src, d, lines, paths, layers, own) {
  const w = src.width;
  const fs = Math.max(14, Math.round(w * 0.014)); // 글자 크기
  const pad = fs;
  const rowH = fs * 1.7;
  const icons = layers.icons ? d.icons || [] : [];
  const byType = Object.keys(ICONS)
    .map((t) => [t, icons.filter((ic) => ic.type === t).length])
    .filter(([, n]) => n);
  const byLine = lines.map((l, i) => ({ name: l.name, q: Number(l.qty || 0), n: icons.filter((ic) => ic.line === i).length })).filter((x) => x.n);
  const unlinked = icons.filter((ic) => !Number.isInteger(ic.line)).length;
  // 표 줄: [제목/글자, 색 점(있으면)]
  const rows = [];
  rows.push({ head: `${d.name || '도면'} — 수량표 (아이콘 ${icons.length}개)` });
  if (byType.length) rows.push({ head: '범례' }, ...byType.map(([t, n]) => ({ type: t, dot: ICONS[t].color, short: ICONS[t].short, text: `${ICONS[t].label}  ${n}개` })));
  if (byLine.length) rows.push({ head: '제품별 (이 도면 / 계약 수량)' }, ...byLine.map((x) => ({ text: `${x.name}  ${x.n}개${x.q ? ` / 계약 ${x.q}개` : ''}` })));
  if (unlinked) rows.push({ text: `제품 연결 안 된 아이콘  ${unlinked}개` });
  if (paths.length) rows.push({ head: '회로' }, ...paths.map((p) => ({ dot: p.color, text: `${p.name}  ${p.count}개` })));
  // 두 칸으로 나눠 그림 (줄이 많으면)
  const cols = rows.length > 12 ? 2 : 1;
  const perCol = Math.ceil(rows.length / cols);
  const tableH = pad * 2 + perCol * rowH;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = src.height + tableH;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(src, 0, 0);
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = Math.max(1, fs * 0.08);
  ctx.beginPath();
  ctx.moveTo(0, src.height + 1);
  ctx.lineTo(w, src.height + 1);
  ctx.stroke();
  ctx.textBaseline = 'middle';
  const colW = (w - pad * 2) / cols;
  rows.forEach((r, i) => {
    const x = pad + Math.floor(i / perCol) * colW;
    const y = src.height + pad + (i % perCol) * rowH + rowH / 2;
    let tx = x;
    if (r.type && (own[r.type] || symbolsOn())) {
      drawSymbol(ctx, r.type, ICONS[r.type].wide, x + fs * 0.6, y, fs * (ICONS[r.type].wide ? 0.95 : 1.35), '', own[r.type]);
      tx = x + fs * 1.6;
    } else if (r.dot) {
      ctx.beginPath();
      ctx.arc(x + fs * 0.6, y, fs * 0.6, 0, Math.PI * 2);
      ctx.fillStyle = r.dot;
      ctx.fill();
      if (r.short) {
        ctx.fillStyle = '#fff';
        ctx.font = `bold ${fs * (r.short.length > 2 ? 0.42 : 0.55)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(r.short, x + fs * 0.6, y);
        ctx.textAlign = 'start';
      }
      tx = x + fs * 1.6;
    }
    ctx.fillStyle = r.head ? '#111827' : '#374151';
    ctx.font = `${r.head ? 'bold ' : ''}${fs}px sans-serif`;
    ctx.fillText(r.head || r.text, tx, y);
  });
  return out;
}

// 내려받기 (파일 이름: 도면 이름.png) — opts 는 drawingToBlob 과 같음
export async function downloadDrawing(d, prefix = '시공도면', opts = {}) {
  const blob = await drawingToBlob(d, opts);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${prefix}_${String(d.name || '도면').replace(/[\\/:*?"<>|]/g, '_')}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
