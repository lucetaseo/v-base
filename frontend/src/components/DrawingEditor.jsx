import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { compressImage } from '../utils/image.js';
import { PLAN_ACCEPT, planPages } from '../utils/planFile.js';
import { companies as companiesApi, drawingInfo as drawingInfoApi, products as productsApi } from '../api/index.js';
import { currentHasFeature } from '../constants.js';
import { DRAG_MIME, HelpCard, ItemPicker, Minimap, StartGuide } from './DrawingUx.jsx';
import { CircuitLayer, CircuitPanel, LayerToggles, PresetPanel } from './DrawingPlus.jsx';
import DrawingQuote from './DrawingQuote.jsx';
import DrawingInfoCard from './DrawingInfoCard.jsx';
import { ALL_LAYERS, circuitColors, circuitPaths, dimLabel, fmtMm, mmPerPx, pxLen, shapeLen, shapesInLayers } from '../utils/drawingPlus.js';
import { downloadDrawing } from '../utils/drawingImage.js';
import { symbolParts, symbolsOn } from '../utils/drawingSymbols.js';
import { useIconImage } from '../utils/iconImages.js';
import { iconKeyOf } from '../utils/drawingSymbols.js';
import { NEW_ICONS, guessIcon } from '../utils/drawingGuess.js';

// 시공 도면 (계약 상세 > 시공관리, 기능 drawings) — 아르떼(조명)
//   공간별 도면(거실·안방·베란다 …) 위에 조명 아이콘을 놓고(누르기) · 옮기고(끌기) · 지우기, 확대·축소, 범례, 계약 상품 줄과 연결
//   api: { list(), save({ drawingId, name, image, w, h, icons, shapes }), remove(drawingId) }
//   도형·선·글자(shapes): 사각형·원·선·화살표·글자 — 끌어서 그리고, 고르면 양 끝 손잡이로 크기 조절, 끌어서 옮김
//   lines: 계약 상품 줄 (아이콘 ↔ 제품 연결, 범례에서 계약 수량과 비교)
//   canEdit: false 면 보기만 (아이콘을 누르면 설명)
//   confirmable: 확정 버튼 (기능 drawingConfirm, api.confirm(drawingId, on)) — 확정한 도면만 고객 화면·계약서에 보임
//   deferred: 계약 등록·수정 화면용 — 자체 [저장] 버튼 없이 api(화면 보관함)에 바로 넣고, 계약 [저장] 때 함께 저장
//     ref.flush(): 고치는 중인 아이콘·도형을 보관함에 넣음 (계약 저장 직전에 부름)
//   renderInfo(icon, line): 보기 전용에서 아이콘을 눌렀을 때 보일 내용 (고객 화면: 제품 사진·사양 카드)
//   helper: 도면 도우미 (기능 drawingTools) — 계약 품목 버튼(그 품목 아이콘 바로 놓기)·상품별 아이콘 색·견적서↔도면 확인·★스펙 도면
//     api.sources(q)·api.copy(fromId, opts)·api.preview(fromId) 가 있으면 [같은 아파트 도면 불러오기]
//   customer: 고객 화면 — 회로·보기 층·수량표 내려받기를 숨김
//   도면으로 견적 만들기 (기능 drawingQuote): onLines(새 품목 줄) — 계약 등록·수정 화면(deferred)에서 품목을 바로 고침, autoQuote 면 창을 바로 엶
//     quoteLink() — 계약 상세에서는 계약 수정 화면으로 보냄 (품목을 고치려면 계약 저장이 필요해서)
//   도면 2단계 (기능 drawingPlus): 치수선·축척(drawingScale) · 회로(drawingCircuit) · 보기 층(drawingLayers)
//     · 수량표 붙은 그림(drawingSheet) · 자주 쓰는 배치(drawingPresets) — 화면 조각은 DrawingPlus.jsx, 계산은 utils/drawingPlus.js
export const ICONS = {
  downlight: { label: '다운라이트', short: 'DL', color: '#f59e0b' },
  recessed: { label: '우물·매입등', short: '매입', color: '#d97706' },
  ceilingfan: { label: '실링팬', short: '팬', color: '#0ea5e9' },
  pendant: { label: '펜던트', short: '펜', color: '#8b5cf6' },
  indirect: { label: '간접조명', short: '간접', color: '#10b981', wide: true },
  track: { label: '레일등', short: '레일', color: '#64748b', wide: true },
  wall: { label: '벽등', short: '벽', color: '#ec4899' },
  spot: { label: '스포트', short: '스팟', color: '#ef4444' },
  sensor: { label: '센서등', short: '센서', color: '#14b8a6' },
  switch: { label: '스위치', short: 'S', color: '#334155' },
  outlet: { label: '콘센트', short: '콘', color: '#475569' },
  ceiling: { label: '직부등(거실·방등)', short: '직부', color: '#2563eb' },
  panel: { label: '엣지등(평판)', short: '엣지', color: '#65a30d' },
  etc: { label: '기타', short: '?', color: '#94a3b8' },
};
// 아이콘 종류 이름 목록
const TYPES = Object.keys(ICONS);
// 새로 고를 수 있는 종류 (직부등·엣지등은 기능 drawingIconSmart 를 켠 업체만 — 이미 놓은 것은 꺼도 그대로 보임)
export const pickTypes = (keep) => TYPES.filter((t) => !NEW_ICONS.includes(t) || t === keep || currentHasFeature('drawingIconSmart'));

// 도형·선·글자 (api/drawings.js SHAPE_KINDS·SHAPE_COLORS 와 같게)
export const SHAPES = {
  rect: { label: '사각형', mark: '▭' },
  ellipse: { label: '원', mark: '◯' },
  line: { label: '선', mark: '／' },
  arrow: { label: '화살표', mark: '→' },
  text: { label: '글자', mark: 'T' },
  dim: { label: '치수선', mark: '↔' }, // 기능 drawingScale
};
const SHAPE_COLORS = ['#ef4444', '#2563eb', '#16a34a', '#111827', '#f59e0b', '#9333ea'];
// 도면 이름 — 공간별로 나눔. 새 도면은 아직 안 쓴 이름을 차례로 제안 (직접 입력도 됨)
export const SPACE_NAMES = ['거실', '안방', '작은방', '작은방2', '주방', '베란다', '현관', '욕실', '드레스룸', '복도', '서재', '다용도실'];
const nextSpaceNames = (used, n) => {
  const out = [];
  const taken = new Set(used);
  for (const s of SPACE_NAMES) if (out.length < n && !taken.has(s)) out.push(s);
  for (let k = 1; out.length < n; k++) if (!taken.has(`공간 ${k}`)) out.push(`공간 ${k}`);
  return out;
};
// 지금 도구가 도형(선·네모·글자 등)인지
// 보통 견적에 넣지 않는 아이콘 (견적서 ↔ 도면 확인 · 도면으로 견적 만들기에서 따로 셈)
export const NOT_PRICED = ['switch', 'outlet', 'etc'];
const isShapeTool = (t) => typeof t === 'string' && t.startsWith('shape:');
// 지금 도구가 '자주 쓰는 배치 놓기'인지 (기능 drawingPresets — 'preset:번호')
const isPresetTool = (t) => typeof t === 'string' && t.startsWith('preset:');
// 아이콘 하나를 놓는 도구인지 (도형·배치가 아님)
const isIconTool = (t) => !!t && !isShapeTool(t) && !isPresetTool(t);

// 조명 모양 그림 (기능 drawingSymbols)
function IconSymbol({ type, wide, color }) {
  return (
    <svg className="dwg-symbol" viewBox={wide ? '-1 -1 38 26' : '-1 -1 26 26'} aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
      {symbolParts(type, color).map((s, i) => (
        <path key={i} d={s.d} fill={s.f || 'none'} stroke={s.s || 'none'} strokeWidth={s.w} />
      ))}
    </svg>
  );
}

// 아이콘 하나 그리기 (도면 위·목록 버튼 공통)
//   rot: 돌린 각도 (기능 drawingRotate) — 위치 잡는 translate 뒤에 돌림 (목록 버튼처럼 transform 을 직접 준 곳은 그대로)
//   scale: 크기 배율 (기능 drawingDirect — 모서리 손잡이로 키우고 줄임, 1 이면 기본)
export function DrawingIcon({ type, selected, title, onPointerDown, onClick, style, className = '', onPointerEnter, onPointerLeave, rot = 0, scale = 1, onContextMenu, iconKey = '' }) {
  const ic = ICONS[type] || ICONS.etc;
  const sc = Number(scale) > 0 && Number(scale) !== 1 ? Number(scale) : 1;
  const own = useIconImage(type, iconKey); // 그 상품만의 이미지(iconKey) → 업체가 올린 이미지 (기능 drawingIconImage)
  const pic = !!own || symbolsOn(); // 제품 모양 그림 (바탕 동그라미 없이 — 정한 색은 그림의 주된 색으로)
  const { background: ownColor, ...rest } = style || {};
  const turn = (rot || sc !== 1) && !(style && 'transform' in style) ? { transform: `translate(-50%, -50%)${rot ? ` rotate(${rot}deg)` : ''}${sc !== 1 ? ` scale(${sc})` : ''}` } : {};
  return (
    <button
      type="button"
      className={`dwg-icon ${pic ? 'pic' : ''} ${ic.wide ? 'wide' : ''} ${selected ? 'selected' : ''} ${className}`}
      style={pic ? { ...rest, ...(own && ownColor ? { boxShadow: `0 0 0 2px ${ownColor}` } : {}), ...turn } : { background: ic.color, ...style, ...turn }}
      title={title === false ? undefined : title || ic.label}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onContextMenu={onContextMenu}
    >
      {own ? <img className="dwg-symbol dwg-own" src={own} alt="" draggable={false} /> : pic ? <IconSymbol type={type} wide={ic.wide} color={ownColor} /> : ic.short}
    </button>
  );
}

// 계약 품목 줄 이름 (수량이 2개 이상이면 함께)
const lineLabel = (lines, i) => (i === null || i === undefined || !lines[i] ? '' : `${lines[i].name}${lines[i].qty > 1 ? ` (계약 ${lines[i].qty}개)` : ''}`);
// 품목에 정한 색 (상품관리 세트 색)
const lineColor = (lines, i) => (i === null || i === undefined ? '' : lines[i]?.drawingColor || '');
const colorStyle = (c) => (c ? { background: c } : {});
// 아이콘·도형 고유번호 만들기
const newId = () => `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// 도면 편집 본체 (밖에서 ref 로 addFile·저장 등을 부름)
export default forwardRef(function DrawingEditor({ api, lines: rawLines = [], canEdit = false, onError, renderInfo, deferred = false, confirmable = false, onListChange, helper = false, customer = false, onLines, quoteLink, autoQuote = false, infoApi = null }, ref) {
  const [list, setList] = useState(null);
  // 도면 아이콘 정보 (기능 drawingInfo): 아이콘을 누르면 설정에 넣은 설명·예시 사진 — 고객 화면은 infoApi { map, photo(type) } 로 받음
  const [infoMap, setInfoMap] = useState(null);
  useEffect(() => {
    if (infoApi || customer || !currentHasFeature('drawings') || !currentHasFeature('drawingInfo')) return;
    drawingInfoApi.list().then(setInfoMap).catch(() => setInfoMap({}));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const iconInfo = infoApi?.map || infoMap || {};
  const loadInfoPhoto = infoApi?.photo || ((t) => drawingInfoApi.photo(t));
  // 도면 도우미: 계약 품목의 아이콘 모양·색 (상품관리) — 화면이 이미 넣어 보냈으면 그대로, 아니면 상품 목록에서
  const [prodMap, setProdMap] = useState(null);
  useEffect(() => {
    if (!helper || !currentHasFeature('drawingIconColors') || rawLines.every((l) => l.drawingIcon !== undefined) || !rawLines.some((l) => l.productId)) return;
    productsApi
      .list({ includeInactive: true })
      .then((ps) => setProdMap(new Map(ps.map((p) => [p.id, p]))))
      .catch(() => {});
  }, [helper]); // eslint-disable-line react-hooks/exhaustive-deps
  // 도면 도우미 세부 기능 (큰 기능 drawingTools 가 꺼지면 모두 꺼짐)
  const palOn = helper && currentHasFeature('drawingLinePalette'); // 계약 품목 버튼
  const quoteOn = helper && currentHasFeature('drawingQuoteCheck'); // 견적서 ↔ 도면 확인
  const specOn = helper && currentHasFeature('drawingSpec'); // ★ 스펙 도면
  const colorOn = helper && currentHasFeature('drawingIconColors'); // 상품별 아이콘·색
  const lines = helper
    ? rawLines.map((l) => {
        const p = colorOn ? prodMap?.get(Number(l.productId)) : null;
        return { ...l, drawingIcon: (colorOn && l.drawingIcon) || p?.drawingIcon || guessIcon(l.name, p?.detail || l.detail), drawingColor: colorOn ? l.drawingColor || p?.drawingColor || '' : '' };
      })
    : rawLines;
  const [showAllIcons, setShowAllIcons] = useState(!palOn || !rawLines.length);
  const [picker, setPicker] = useState(false); // 같은 아파트 도면 불러오기 창 (true | 'type' = 타입 기본 도면 먼저)
  const [typeInfo, setTypeInfo] = useState(null); // 아파트 타입 기본 도면 (기능 aptTypePlans — api.typePlans)
  const [activeId, setActiveId] = useState(null);
  const [icons, setIcons] = useState([]); // 고치는 중인 아이콘 (저장 전)
  const [shapes, setShapes] = useState([]); // 고치는 중인 도형·선·글자 (저장 전)
  const [pen, setPen] = useState({ color: SHAPE_COLORS[0], size: 3 }); // 새 도형 색·굵기
  const [dirty, setDirty] = useState(false);
  const [tool, setTool] = useState(null); // 놓을 아이콘 종류 (null = 선택·옮기기)
  const [toolLine, setToolLine] = useState(''); // 새 아이콘에 연결할 상품 줄
  const [sel, setSel] = useState(null); // 고른 아이콘 id
  const [zoom, setZoom] = useState(1);
  const [busy, setBusy] = useState('');
  const [chooser, setChooser] = useState(null); // 여러 페이지(PDF·PPT)에서 고르기 { mode: add|replace, pages, picked }
  const board = useRef(null);
  const drag = useRef(null);
  // 도면 편집 고급 (기능 drawingPro 의 세부 기능)
  const proUndo = canEdit && currentHasFeature('drawingUndo');
  const proMulti = canEdit && currentHasFeature('drawingMulti');
  const proArray = canEdit && currentHasFeature('drawingArray');
  const proSnap = canEdit && currentHasFeature('drawingSnap');
  const proTouch = currentHasFeature('drawingTouch');
  const [multi, setMulti] = useState([]); // 여러 개 선택 (아이콘·도형 id)
  // 도면 업데이트 (기능 drawingUx 의 세부 기능 — 새 편집 화면)
  const uxLayout = canEdit && currentHasFeature('drawingUxLayout'); // 왼쪽 도구 막대 · 오른쪽 속성 칸 · 크게 보기
  const uxPlace = canEdit && currentHasFeature('drawingUxPlace'); // 제품 검색 · 최근 · 끌어다 놓기 · 미리 보기
  const uxView = currentHasFeature('drawingUxView'); // 전체 지도 · 화면 맞춤 · 말풍선 · 수량 칸
  const uxSafe = canEdit && currentHasFeature('drawingUxSafe'); // 자동 저장 · 나가기 확인 · 잠금 · 지운 뒤 되돌리기
  const uxHelp = canEdit && currentHasFeature('drawingUxHelp'); // 단축키 카드 · 빈 도면 안내
  const uxMobile = canEdit && currentHasFeature('drawingUxMobile'); // 아래 버튼 줄 · 길게 눌러 여러 개 선택
  // 도면 2단계 (기능 drawingPlus 의 세부 기능)
  const plusScale = canEdit && currentHasFeature('drawingScale'); // 치수선 그리기·실제 길이(mm) 넣기 (그려진 치수선은 늘 보임)
  const plusCircuit = !customer && currentHasFeature('drawingCircuit'); // 회로 묶기 (고객 화면엔 안 보임)
  // 도면 3단계 (기능 drawingEasy)
  const fieldOn = !customer && currentHasFeature('drawingField'); // 기사 설치 체크 표시 (✓)
  const rotOn = canEdit && currentHasFeature('drawingRotate'); // 돌리기·뒤집기
  // PPT식 직접 조작 (기능 drawingDirect): 아이콘 크기·회전 손잡이 · 사각형·원 네 모서리 · Shift 로 선 45° · 오른쪽 클릭 메뉴 · 앞/뒤 순서
  const direct = canEdit && currentHasFeature('drawingDirect');
  const [ctx, setCtx] = useState(null); // 오른쪽 클릭 메뉴 { x, y } (화면 좌표)
  const [textEdit, setTextEdit] = useState(null); // 도면 위에서 바로 글자 쓰기·고치기 { id(null=새 글자), x, y, value }
  useEffect(() => {
    // 오른쪽 클릭 메뉴: 다른 곳을 누르거나 휠·창 크기 바꾸면 닫음
    if (!ctx) return undefined;
    const close = () => setCtx(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('wheel', close, { passive: true });
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('wheel', close);
      window.removeEventListener('resize', close);
    };
  }, [ctx]);
  const alignOn = canEdit && currentHasFeature('drawingAlign'); // 맞춤 더하기·격자 배치
  const plusLayers = !customer && currentHasFeature('drawingLayers'); // 보기 층
  const plusSheet = !customer && currentHasFeature('drawingSheet'); // 수량표 붙은 그림 내려받기
  const plusPresets = canEdit && currentHasFeature('drawingPresets'); // 자주 쓰는 배치
  const plusQuote = canEdit && currentHasFeature('drawingQuote') && !!(onLines || quoteLink); // 도면으로 견적 만들기
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [layers, setLayers] = useState(ALL_LAYERS);
  const [presets, setPresets] = useState(null);
  const [full, setFull] = useState(false); // 크게 보기 (화면 가득)
  const [help, setHelp] = useState(false);
  const [recent, setRecent] = useState([]); // 최근 놓은 것 [{ type, line }]
  const [ghost, setGhost] = useState(null); // 놓을 자리 미리 보기 { x, y }
  const [tip, setTip] = useState(null); // 아이콘 말풍선 (아이콘 id)
  const [auto, setAuto] = useState(''); // 자동 저장 상태 글자
  const [toast, setToast] = useState(null); // 지운 뒤 되돌리기 { text, icons, shapes }
  // 잠근 아이콘·도형인지 (잠그면 옮기기·지우기 안 됨)
  const isLocked = (it) => uxSafe && !!it?.lock;
  const [grid, setGrid] = useState(false); // 격자 보기·맞춤
  const [arr, setArr] = useState({ cols: 1, rows: 1 }); // 한 번에 놓기 가로×세로
  const [box, setBox] = useState(null); // 끌고 있는 상자 { x1, y1, x2, y2, mode: select|array }
  const [guides, setGuides] = useState(null); // 자석 맞춤 안내선 { x, y }
  const hist = useRef({ past: [], future: [], at: 0, key: '' }); // 되돌리기 기록
  const clip = useRef(null); // 복사한 것
  const [, setHistTick] = useState(0); // 되돌리기 버튼 켜짐·꺼짐 다시 그리기

  const active = list?.find((d) => d.id === activeId) || null;
  useEffect(() => {
    // 도면을 바꾸면 되돌리기 기록·여러 개 고르기를 비움
    hist.current = { past: [], future: [], at: 0, key: '' };
    setMulti([]);
    setHistTick((t) => t + 1);
  }, [activeId]);

  // 도면 목록 불러오기 (keep: 보던 도면 그대로)
  const load = async (keep) => {
    try {
      const l = await api.list();
      setList(l);
      onListChange?.(l); // 도면 목록이 바뀜 (확정 수 등 — 계약 상세의 고객 공개 문서 칸)
      const id = keep && l.some((d) => d.id === keep) ? keep : l[0]?.id ?? null;
      setActiveId(id);
      setIcons(l.find((d) => d.id === id)?.icons || []);
      setShapes(l.find((d) => d.id === id)?.shapes || []);
      setDirty(false);
      setSel(null);
    } catch (e) {
      onError?.(e);
    }
  };
  // 아파트 타입 기본 도면 목록 불러오기
  const loadTypes = async () => {
    if (!api.typePlans || deferred) return;
    try {
      setTypeInfo(await api.typePlans());
    } catch (e) {
      onError?.(e);
    }
  };
  useEffect(() => {
    // 처음 열 때 불러오기
    load();
    loadTypes();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const matchType = typeInfo?.types.find((t) => t.id === typeInfo.matchTypeId) || null;
  const typePlanCount = (typeInfo?.types || []).reduce((n, t) => n + t.plans.length, 0);

  // 고치는 중인 도면을 두고 넘어갈 때: 보관(deferred)이면 보관함에 넣고, 아니면 버릴지 물어봄
  const flush = async () => {
    if (dirty && active) await api.save({ drawingId: active.id, icons, shapes });
    setDirty(false);
  };
  // addFile(file): 밖의 [도면 추가] 버튼(계약 상세 탭 줄)에서 고른 파일 — 도면 목록을 다 불러온 뒤 추가
  const [pendingFile, setPendingFile] = useState(null);
  useImperativeHandle(ref, () => ({ flush, isDirty: () => dirty, addFile: (f) => setPendingFile(f) }));
  // 고친 게 있으면 다른 도면으로 가기 전에 저장할지 물어봄
  const confirmLeave = async () => {
    if (!dirty) return true;
    if (deferred) {
      await flush();
      return true;
    }
    return window.confirm('저장하지 않은 변경(아이콘·도형)이 있습니다. 버리고 넘어갈까요?');
  };
  // 도면 고르기 (그 도면의 아이콘·도형 불러오기)
  const pick = async (d) => {
    if (d.id === activeId || !(await confirmLeave())) return;
    if (deferred) {
      await load(d.id);
      setZoom(1);
      return;
    }
    setActiveId(d.id);
    setIcons(d.icons || []);
    setShapes(d.shapes || []);
    setDirty(false);
    setSel(null);
    setZoom(1);
  };

  // 도면 그림 고르기 → 줄여서 { image, w, h }
  const readImage = async (file) => {
    const image = await compressImage(file, { maxSize: 2400, quality: 0.85, maxBytes: 1500 * 1024 });
    const size = await new Promise((ok) => {
      const img = new Image();
      img.onload = () => ok({ w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => ok({ w: 0, h: 0 });
      img.src = image;
    });
    return { image, ...size };
  };

  // 도면 파일(그림·PDF·PPT) → 페이지들. 여러 장이면 고르는 창
  const openPlanFile = async (file) => {
    setBusy('파일 여는 중...');
    try {
      return await planPages(file);
    } catch (err) {
      onError?.(err);
      return null;
    } finally {
      setBusy('');
    }
  };

  // 고른 페이지마다 새 도면 만들기
  const addPages = async (pages, askName) => {
    let name = '';
    if (askName) {
      name = window.prompt(`도면 이름 (공간 — 예: ${SPACE_NAMES.slice(0, 6).join(', ')})`, nextSpaceNames((list || []).map((d) => d.name), 1)[0]);
      if (name === null) return;
    }
    let lastId = null;
    const autoNames = nextSpaceNames((list || []).map((d) => d.name), pages.length); // 여러 장: 거실·안방… 차례로 (나중에 [이름 바꾸기])
    try {
      for (let i = 0; i < pages.length; i++) {
        setBusy(`도면 올리는 중 ${pages.length > 1 ? `${i + 1}/${pages.length}` : ''}`);
        const r = await api.save({ name: name || autoNames[i], ...(await readImage(pages[i].file)), icons: [], shapes: [] });
        lastId = r.drawing.id;
      }
    } catch (err) {
      onError?.(err);
    } finally {
      setBusy('');
      await load(lastId);
    }
  };

  // 지금 도면의 그림만 바꾸기 (아이콘은 그대로)
  const replaceWith = async (page) => {
    setBusy('그림 바꾸는 중...');
    try {
      await api.save({ drawingId: active.id, ...(await readImage(page.file)), icons, shapes });
      await load(active.id);
    } catch (err) {
      onError?.(err);
    } finally {
      setBusy('');
    }
  };

  // [도면 추가] 파일 고르기
  const addDrawing = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    return addFromFile(file);
  };
  // 파일 → 페이지 → (여러 장이면 고르기) → 도면 추가
  const addFromFile = async (file) => {
    if (!file || !(await confirmLeave())) return;
    const pages = await openPlanFile(file);
    if (!pages) return;
    if (pages.length === 1) return addPages(pages, true);
    setChooser({ mode: 'add', pages, picked: pages.map((_, i) => i === 0) });
  };

  useEffect(() => {
    // 밖에서 넘겨받은 파일은 목록을 다 불러온 뒤 추가
    if (!pendingFile || list === null) return;
    const f = pendingFile;
    setPendingFile(null);
    addFromFile(f);
  }, [pendingFile, list]); // eslint-disable-line react-hooks/exhaustive-deps

  // [그림 바꾸기] 파일 고르기
  const replaceImage = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !active) return;
    const pages = await openPlanFile(file);
    if (!pages) return;
    if (pages.length === 1) return replaceWith(pages[0]);
    setChooser({ mode: 'replace', pages, picked: pages.map((_, i) => i === 0) });
  };

  // 페이지 고르기 창 [확인]
  const chooseDone = async () => {
    const { mode, pages, picked } = chooser;
    const sel = pages.filter((_, i) => picked[i]);
    setChooser(null);
    if (!sel.length) return;
    if (mode === 'replace') return replaceWith(sel[0]);
    return addPages(sel, sel.length === 1);
  };

  // 확정 / 확정 취소 — 확정한 도면만 고객 화면·계약서에 보임
  const toggleConfirm = async () => {
    const on = !active.confirmedAt;
    if (on && dirty) return window.alert('저장하지 않은 변경이 있습니다. 먼저 [💾 도면 저장]을 눌러 주세요.');
    if (!window.confirm(on ? `[${active.name}] 도면을 확정할까요?\n확정하면 고객 확인 페이지와 계약서에 이 도면이 보입니다.` : `[${active.name}] 도면 확정을 취소할까요?\n고객 화면과 계약서에서 이 도면이 빠집니다.`)) return;
    try {
      await api.confirm(active.id, on);
      await load(active.id);
    } catch (err) {
      onError?.(err);
    }
  };

  // 도면 이름 바꾸기
  const rename = async () => {
    const name = window.prompt('도면 이름', active.name);
    if (name === null || !name.trim()) return;
    try {
      await api.save({ drawingId: active.id, name, icons, shapes });
      await load(active.id);
    } catch (err) {
      onError?.(err);
    }
  };

  // 지금 도면 삭제
  const removeActive = async () => {
    if (!window.confirm(`[${active.name}] 도면과 아이콘을 모두 지울까요?`)) return;
    try {
      await api.remove(active.id);
      await load();
    } catch (err) {
      onError?.(err);
    }
  };

  // 아이콘·도형 저장
  const save = async () => {
    const warn = confirmable && active.confirmedAt ? '\n\n확정된 도면입니다. 내용을 고치면 확정이 풀려 다시 확정할 때까지 고객에게 보이지 않습니다.' : '';
    if (!window.confirm(`[${active.name}] 도면을 저장하시겠습니까?${warn}`)) return;
    setBusy('저장하는 중...');
    try {
      await api.save({ drawingId: active.id, icons, shapes });
      await load(active.id);
    } catch (err) {
      onError?.(err);
    } finally {
      setBusy('');
    }
  };

  // 도면 위 위치(%) — 누른 자리
  const posOf = (e) => {
    const r = board.current.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 100;
    const y = ((e.clientY - r.top) / r.height) * 100;
    return { x: Math.min(100, Math.max(0, Math.round(x * 100) / 100)), y: Math.min(100, Math.max(0, Math.round(y * 100) / 100)) };
  };
  // 되돌리기 기록: 바꾸기 직전 모양을 쌓음 (key 가 같으면 1초 안의 연속 입력은 한 번으로 — 글자 치기 등)
  const remember = (key = '') => {
    if (!proUndo) return;
    const h = hist.current;
    const now = Date.now();
    if (key && h.key === key && now - h.at < 1000) {
      h.at = now;
      return;
    }
    h.past.push({ icons, shapes });
    if (h.past.length > 80) h.past.shift();
    h.future = [];
    h.at = now;
    h.key = key;
    setHistTick((t) => t + 1);
  };
  // 되돌리기
  const undo = () => {
    const h = hist.current;
    if (!h.past.length) return;
    h.future.push({ icons, shapes });
    const p = h.past.pop();
    setIcons(p.icons);
    setShapes(p.shapes);
    setDirty(true);
    setSel(null);
    setMulti([]);
    h.key = '';
    setHistTick((t) => t + 1);
  };
  // 다시 하기
  const redo = () => {
    const h = hist.current;
    if (!h.future.length) return;
    h.past.push({ icons, shapes });
    const p = h.future.pop();
    setIcons(p.icons);
    setShapes(p.shapes);
    setDirty(true);
    setSel(null);
    setMulti([]);
    h.key = '';
    setHistTick((t) => t + 1);
  };

  // 아이콘 바꾸기 (되돌리기 기록 남김)
  const change = (next, key) => {
    remember(key);
    setIcons(next);
    setDirty(true);
  };

  // 도형 바꾸기 (되돌리기 기록 남김)
  const changeShapes = (next, key) => {
    remember(key);
    setShapes(next);
    setDirty(true);
  };

  // 격자 맞춤 (2.5% 간격)
  const GRID = 2.5;
  const GRID_Y = GRID * ((active?.w || 1000) / (active?.h || 700)); // 세로 칸도 정사각형으로 (그림 비율)
  const toGrid = (p) => (proSnap && grid ? { x: clamp100(Math.round(p.x / GRID) * GRID), y: clamp100(Math.round(p.y / GRID_Y) * GRID_Y) } : p);
  // 자석 맞춤: 다른 아이콘과 가로·세로 줄이 거의 같으면 딱 맞춤 (안내선 표시)
  const magnet = (p, skip) => {
    if (!proSnap) return { p, g: null };
    const near = 0.7;
    let x = p.x;
    let y = p.y;
    let gx = null;
    let gy = null;
    icons.forEach((o) => {
      if (skip.has(o.id)) return;
      if (gx === null && Math.abs(o.x - p.x) < near) (x = o.x), (gx = o.x);
      if (gy === null && Math.abs(o.y - p.y) < near) (y = o.y), (gy = o.y);
    });
    return { p: { x, y }, g: gx !== null || gy !== null ? { x: gx, y: gy } : null };
  };
  // 좌표는 도면 크기의 % (0~100)
  const clamp100 = (v) => Math.min(100, Math.max(0, Math.round(v * 100) / 100));
  // 아이콘·도형의 가운데
  const centerOf = (it) => (it.kind ? { x: (it.x + it.x2) / 2, y: (it.y + it.y2) / 2 } : { x: it.x, y: it.y });
  // 아이콘·도형 옮기기
  const moveBy = (it, dx, dy) => (it.kind ? { ...it, x: clamp100(it.x + dx), y: clamp100(it.y + dy), x2: clamp100(it.x2 + dx), y2: clamp100(it.y2 + dy) } : { ...it, x: clamp100(it.x + dx), y: clamp100(it.y + dy) });
  // 지금 고른 것들 (여러 개 또는 하나)
  const picked = () => (multi.length ? multi : sel ? [sel] : []);
  // 고른 것들을 각각 옮김 (fn: 항목 → {dx, dy})
  const shiftItems = (ids, fn, key) => {
    const set = new Set(ids.filter((id) => !isLocked(icons.find((x) => x.id === id) || shapes.find((x) => x.id === id))));
    remember(key);
    setIcons(icons.map((ic) => (set.has(ic.id) ? (({ dx, dy }) => moveBy(ic, dx, dy))(fn(ic)) : ic)));
    setShapes(shapes.map((sh) => (set.has(sh.id) ? (({ dx, dy }) => moveBy(sh, dx, dy))(fn(sh)) : sh)));
    setDirty(true);
  };
  // 줄 맞춤 · 같은 간격 (여러 개 선택)
  const arrange = (how) => {
    const set = new Set(multi);
    const items = [...icons, ...shapes].filter((it) => set.has(it.id));
    if (items.length < 2) return;
    const cs = items.map(centerOf);
    if (how === 'row' || how === 'col') {
      const k = how === 'row' ? 'y' : 'x';
      const avg = cs.reduce((a, c) => a + c[k], 0) / cs.length;
      return shiftItems(multi, (it) => (k === 'y' ? { dx: 0, dy: avg - centerOf(it).y } : { dx: avg - centerOf(it).x, dy: 0 }), 'arrange');
    }
    const k = how === 'spaceX' ? 'x' : 'y';
    const order = [...items].sort((a, b) => centerOf(a)[k] - centerOf(b)[k]);
    const lo = centerOf(order[0])[k];
    const hi = centerOf(order[order.length - 1])[k];
    const step = (hi - lo) / (order.length - 1);
    const want = new Map(order.map((it, i) => [it.id, lo + step * i]));
    shiftItems(multi, (it) => (k === 'x' ? { dx: want.get(it.id) - centerOf(it).x, dy: 0 } : { dx: 0, dy: want.get(it.id) - centerOf(it).y }), 'arrange');
  };
  // ---- 도면 3단계 (기능 drawingRotate · drawingAlign) ----
  // 항목 하나의 가로·세로 범위 (아이콘은 점, 도형은 두 끝)
  const boundsOf = (it) => (it.kind ? { l: Math.min(it.x, it.x2), r: Math.max(it.x, it.x2), t: Math.min(it.y, it.y2), b: Math.max(it.y, it.y2) } : { l: it.x, r: it.x, t: it.y, b: it.y });
  // 고른 것들 (잠근 것 빼고) — 여러 개 또는 하나
  const pickedItems = () => {
    const set = new Set(picked());
    return [...icons, ...shapes].filter((it) => set.has(it.id) && !isLocked(it));
  };
  // 고른 것들의 바깥 범위
  const groupBox = (items) => items.map(boundsOf).reduce((a, b) => ({ l: Math.min(a.l, b.l), r: Math.max(a.r, b.r), t: Math.min(a.t, b.t), b: Math.max(a.b, b.b) }));
  // 각도 0~359
  const normRot = (v) => ((Math.round(v) % 360) + 360) % 360;
  // 묶음 돌리기·뒤집기: how = 'cw'(시계 90°) | 'ccw' | 'flipX'(좌우) | 'flipY'(상하)
  //   도면 그림의 가로·세로 비율을 살려서(픽셀 자리로 바꿔) 돌림 — 묶음 가운데를 중심으로
  const turnItems = (how) => {
    const items = pickedItems();
    if (!items.length) return;
    const box = groupBox(items);
    const W = imgW / 100;
    const H = imgH / 100;
    const cx = ((box.l + box.r) / 2) * W;
    const cy = ((box.t + box.b) / 2) * H;
    const pt = (x, y) => {
      const px = x * W;
      const py = y * H;
      const [nx, ny] = how === 'cw' ? [cx - (py - cy), cy + (px - cx)] : how === 'ccw' ? [cx + (py - cy), cy - (px - cx)] : how === 'flipX' ? [2 * cx - px, py] : [px, 2 * cy - py];
      return [clamp100(nx / W), clamp100(ny / H)];
    };
    const ids = new Set(items.map((it) => it.id));
    const turnRot = (r = 0) => normRot(how === 'cw' ? r + 90 : how === 'ccw' ? r - 90 : -r); // 뒤집으면 각도가 반대로
    remember('turn');
    setIcons(icons.map((ic) => {
      if (!ids.has(ic.id)) return ic;
      const [x, y] = pt(ic.x, ic.y);
      const rot = turnRot(ic.rot || 0);
      const { rot: _old, ...rest } = ic; // eslint-disable-line no-unused-vars
      return { ...rest, x, y, ...(rot ? { rot } : {}) };
    }));
    setShapes(shapes.map((sh) => {
      if (!ids.has(sh.id)) return sh;
      const [x, y] = pt(sh.x, sh.y);
      const [x2, y2] = pt(sh.x2 ?? sh.x, sh.y2 ?? sh.y);
      return { ...sh, x, y, x2, y2 };
    }));
    setDirty(true);
  };
  // 아이콘 하나 각도 바꾸기 (+45° / -45° / 0 으로)
  const rotateSelected = (delta) => setSelected({ rot: delta === null ? 0 : normRot((selected?.rot || 0) + delta) });
  // 맞춤 더하기: 'left'·'right'·'top'·'bottom' (바깥쪽 끝에 맞춤) · 'centerX'·'centerY' (묶음을 도면 가운데로)
  const alignItems = (how) => {
    const items = pickedItems();
    if (!items.length) return;
    const box = groupBox(items);
    const ids = items.map((it) => it.id);
    const fn = {
      left: (it) => ({ dx: box.l - boundsOf(it).l, dy: 0 }),
      right: (it) => ({ dx: box.r - boundsOf(it).r, dy: 0 }),
      top: (it) => ({ dx: 0, dy: box.t - boundsOf(it).t }),
      bottom: (it) => ({ dx: 0, dy: box.b - boundsOf(it).b }),
      centerX: () => ({ dx: 50 - (box.l + box.r) / 2, dy: 0 }),
      centerY: () => ({ dx: 0, dy: 50 - (box.t + box.b) / 2 }),
    }[how];
    if (fn) shiftItems(ids, fn, 'align');
  };
  // 격자로 고르게: 고른 것들을 지금 범위 안에 cols 개씩 줄 맞춰 (위→아래, 왼쪽→오른쪽 순서 유지)
  const gridItems = () => {
    const items = pickedItems();
    if (items.length < 2) return;
    const guess = Math.ceil(Math.sqrt(items.length));
    const ans = window.prompt(`한 줄에 몇 개씩 놓을까요? (고른 ${items.length}개)`, String(guess));
    const cols = Math.min(items.length, Math.max(1, Math.round(Number(ans) || 0)));
    if (!ans || !cols) return;
    const rows = Math.ceil(items.length / cols);
    const box = groupBox(items);
    const order = [...items].sort((a, b) => centerOf(a).y - centerOf(b).y || centerOf(a).x - centerOf(b).x);
    const want = new Map(
      order.map((it, k) => [
        it.id,
        { x: cols > 1 ? box.l + ((box.r - box.l) * (k % cols)) / (cols - 1) : (box.l + box.r) / 2, y: rows > 1 ? box.t + ((box.b - box.t) * Math.floor(k / cols)) / (rows - 1) : (box.t + box.b) / 2 },
      ]),
    );
    shiftItems(order.map((it) => it.id), (it) => ({ dx: want.get(it.id).x - centerOf(it).x, dy: want.get(it.id).y - centerOf(it).y }), 'grid');
  };
  // 돌리기·맞춤 버튼 묶음 (여러 개 고른 칸 · 하나 고른 도형 칸)
  //   turn: 90° 돌리기·뒤집기 버튼도 (아이콘 하나만 골랐을 때는 45° 버튼이 따로 있어서 뺌)
  const easyBtns = (n, turn = true) => (
    <>
      {rotOn && turn && (
        <>
          <button type="button" className="btn-link" onClick={() => turnItems('ccw')} title="묶음 가운데를 중심으로 왼쪽으로 90°">⟲ 90°</button>
          <button type="button" className="btn-link" onClick={() => turnItems('cw')} title="묶음 가운데를 중심으로 오른쪽으로 90°">⟳ 90°</button>
          <button type="button" className="btn-link" onClick={() => turnItems('flipX')} title="좌우 뒤집기">⇋ 좌우</button>
          <button type="button" className="btn-link" onClick={() => turnItems('flipY')} title="상하 뒤집기">⇅ 상하</button>
        </>
      )}
      {alignOn && n > 1 && (
        <>
          <button type="button" className="btn-link" onClick={() => alignItems('left')} title="왼쪽 끝에 맞춤">⇤ 왼쪽</button>
          <button type="button" className="btn-link" onClick={() => alignItems('right')} title="오른쪽 끝에 맞춤">⇥ 오른쪽</button>
          <button type="button" className="btn-link" onClick={() => alignItems('top')} title="위쪽 끝에 맞춤">⤒ 위</button>
          <button type="button" className="btn-link" onClick={() => alignItems('bottom')} title="아래쪽 끝에 맞춤">⤓ 아래</button>
          {n > 2 && <button type="button" className="btn-link" onClick={gridItems} title="지금 범위 안에 한 줄 N개씩 같은 간격으로">▦ 격자로 고르게</button>}
        </>
      )}
      {alignOn && (
        <>
          <button type="button" className="btn-link" onClick={() => alignItems('centerX')} title="묶음을 도면 가로 가운데로">↔ 도면 가운데</button>
          <button type="button" className="btn-link" onClick={() => alignItems('centerY')} title="묶음을 도면 세로 가운데로">↕ 도면 가운데</button>
        </>
      )}
    </>
  );

  // 복사 · 붙여넣기 · 복제
  const copySel = () => {
    const set = new Set(picked());
    if (!set.size) return;
    clip.current = { icons: icons.filter((ic) => set.has(ic.id)), shapes: shapes.filter((sh) => set.has(sh.id)) };
  };
  // 붙여넣기 (조금 옆으로 비켜서)
  const paste = () => {
    const c = clip.current;
    if (!c || (!c.icons.length && !c.shapes.length)) return;
    remember();
    const ni = c.icons.map((ic) => ({ ...moveBy(ic, 2, 2), id: newId() }));
    const ns = c.shapes.map((sh) => ({ ...moveBy(sh, 2, 2), id: newId() }));
    clip.current = { icons: ni, shapes: ns }; // 또 붙이면 계속 비켜서
    setIcons([...icons, ...ni]);
    setShapes([...shapes, ...ns]);
    setDirty(true);
    const ids = [...ni, ...ns].map((x) => x.id);
    setMulti(ids.length > 1 ? ids : []);
    setSel(ids.length === 1 ? ids[0] : null);
  };
  // 여러 개 지우기 (잠근 것은 빼고)
  const removeMany = (ids) => {
    const locked = [...icons, ...shapes].filter((it) => ids.includes(it.id) && isLocked(it)).length;
    const set = new Set(ids.filter((id) => !isLocked(icons.find((x) => x.id === id) || shapes.find((x) => x.id === id))));
    if (!set.size) return locked && window.alert('🔒 잠근 것은 지울 수 없습니다. 속성 칸에서 잠금을 풀어 주세요.');
    keepForToast(`${set.size}개 지움${locked ? ` (잠근 ${locked}개는 그대로)` : ''}`);
    remember();
    setIcons(icons.filter((ic) => !set.has(ic.id)));
    setShapes(shapes.filter((sh) => !set.has(sh.id)));
    setDirty(true);
    setMulti([]);
    setSel(null);
  };
  // 지운 뒤 되돌리기 알림 (기능 drawingUxSafe)
  const toastTimer = useRef(null);
  // 지운 직후 '되돌리기' 알림 띄우기
  const keepForToast = (text) => {
    if (!uxSafe) return;
    clearTimeout(toastTimer.current);
    setToast({ text, icons, shapes });
    toastTimer.current = setTimeout(() => setToast(null), 7000);
  };
  // 알림의 [되돌리기]
  const undoToast = () => {
    if (!toast) return;
    remember();
    setIcons(toast.icons);
    setShapes(toast.shapes);
    setDirty(true);
    setToast(null);
  };
  // 최근 놓은 것 (기능 drawingUxPlace)
  const addRecent = (type, line) => setRecent((r) => [{ type, line }, ...r.filter((x) => !(x.type === type && x.line === line))].slice(0, 8));
  // 놓을 아이콘 고르기 (최근 목록에 남김)
  const pickItem = (type, line) => {
    setTool(type);
    setToolLine(line === null || line === undefined ? '' : String(line));
  };
  // 목록에서 끌어다 놓기
  const onDragOver = (e) => {
    if (!canEdit || !uxPlace || !e.dataTransfer.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setGhost(toGrid(posOf(e)));
  };
  // 목록에서 끌어 온 아이콘을 놓은 자리에
  const onDrop = (e) => {
    const raw = canEdit && uxPlace ? e.dataTransfer.getData(DRAG_MIME) : '';
    setGhost(null);
    if (!raw) return;
    e.preventDefault();
    let it;
    try {
      it = JSON.parse(raw);
    } catch {
      return;
    }
    if (!ICONS[it.type]) return;
    const line = Number.isInteger(it.line) && lines[it.line] ? it.line : null;
    const ic = { id: newId(), type: it.type, ...magnet(toGrid(posOf(e)), new Set()).p, line, note: '' };
    change([...icons, ic]);
    addRecent(it.type, line);
    setSel(ic.id);
    setMulti([]);
  };
  // 길게 누르기 → 여러 개 고르기에 넣기·빼기 (기능 drawingUxMobile, 손가락)
  const press = useRef(null);
  // 길게 누르기 시작
  const startPress = (e, id) => {
    clearTimeout(press.current);
    if (!uxMobile || e.pointerType !== 'touch') return;
    press.current = setTimeout(() => {
      const d = drag.current;
      if (d && d.moved) return;
      if (d?.remembered && hist.current.past.length) hist.current.past.pop();
      drag.current = { moved: true }; // 이번 누르기는 옮기기 아님
      navigator.vibrate?.(30);
      toggleMulti(id);
    }, 550);
  };
  // 여러 개 고르기에 넣기·빼기
  const toggleMulti = (id) => {
    const base = multi.length ? multi : sel ? [sel] : [];
    const next = base.includes(id) ? base.filter((x) => x !== id) : [...base, id];
    setMulti(next.length > 1 ? next : []);
    setSel(next.length === 1 ? next[0] : null);
  };

  // 도면을 누르면: 고른 도구에 따라 아이콘 놓기 / 고르기 풀기
  const onBoardClick = (e) => {
    if (!canEdit || !tool || drag.current?.moved || drag.current?.box) return;
    if (e.target.closest('.dwg-icon') || e.target.closest('.dwg-shape')) return;
    if (tool === 'shape:text' && direct) {
      // 누른 자리에서 바로 글자 쓰기 (기능 drawingDirect) — Enter 로 넣기, Esc 로 취소
      const p = toGrid(posOf(e));
      setTextEdit({ id: null, x: p.x, y: p.y, value: '' });
      return;
    }
    if (tool === 'shape:text') {
      const text = window.prompt('넣을 글자 (예: 거실, 높이 2.4m)', '');
      if (!text || !text.trim()) return;
      const p = toGrid(posOf(e));
      const sh = { id: newId(), kind: 'text', x: p.x, y: p.y, x2: p.x, y2: p.y, text: text.trim().slice(0, 100), color: pen.color, size: pen.size, fill: false };
      changeShapes([...shapes, sh]);
      setSel(sh.id);
      return;
    }
    if (isShapeTool(tool)) return; // 도형은 끌어서 그림 (onBoardDown)
    if (isPresetTool(tool)) return placePreset(tool, posOf(e)); // 자주 쓰는 배치 놓기
    const ic = { id: newId(), type: tool, ...magnet(toGrid(posOf(e)), new Set()).p, line: toolLine === '' ? null : Number(toolLine), note: '' };
    change([...icons, ic]);
    addRecent(ic.type, ic.line);
    setSel(ic.id);
    setMulti([]);
  };

  // 도형 그리기: 누른 자리에서 끈 자리까지
  const onBoardDown = (e) => {
    if (!canEdit || e.button > 0) return;
    if (e.target.closest('.dwg-icon') || e.target.closest('.dwg-shape')) return;
    const startBox = (mode) => {
      e.preventDefault();
      const p = posOf(e);
      setBox({ x1: p.x, y1: p.y, x2: p.x, y2: p.y, mode });
      board.current.setPointerCapture?.(e.pointerId);
      drag.current = { box: mode, moved: false };
    };
    // 선택 도구로 빈 곳을 끌면 상자 안의 것을 모두 고름
    if (!tool && proMulti && e.pointerType !== 'touch') return startBox('select');
    // 아이콘 도구 + 한 번에 놓기(가로×세로 2개 이상): 끈 상자 안에 같은 간격으로
    if (isIconTool(tool) && proArray && arr.cols * arr.rows > 1) return startBox('array');
    if (!isShapeTool(tool) || tool === 'shape:text') return;
    e.preventDefault();
    remember();
    const p = toGrid(posOf(e));
    const sh = { id: newId(), kind: tool.slice(6), x: p.x, y: p.y, x2: p.x, y2: p.y, text: '', color: pen.color, size: pen.size, fill: false };
    setShapes((prev) => [...prev, sh]);
    setSel(sh.id);
    board.current.setPointerCapture?.(e.pointerId);
    drag.current = { draw: sh.id, moved: false };
  };

  // 한 번에 놓기 상자 그리기 시작
  const startGroup = (e) => {
    const set = new Set(multi);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    remember();
    drag.current = { group: true, start: posOf(e), orig: { icons: icons.filter((x) => set.has(x.id) && !isLocked(x)), shapes: shapes.filter((x) => set.has(x.id) && !isLocked(x)) }, moved: false, remembered: true };
  };
  // 아이콘 누르기 → 고르기·옮기기 시작
  const onIconDown = (e, ic) => {
    e.stopPropagation();
    // Shift (기능 drawingDirect): 끌면 가로·세로로만 옮기고, 그냥 누르면(안 끌면) 여러 개 고르기 — PPT 처럼
    const shiftDrag = direct && e.shiftKey && !(e.ctrlKey || e.metaKey) && !isLocked(ic);
    if (canEdit && proMulti && (e.shiftKey || e.ctrlKey || e.metaKey) && !shiftDrag) return toggleMulti(ic.id);
    if (canEdit && multi.length > 1 && multi.includes(ic.id)) return startGroup(e);
    if (shiftDrag) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      remember();
      drag.current = { id: ic.id, moved: false, remembered: true, start: posOf(e), orig: { x: ic.x, y: ic.y }, toggleOnClick: proMulti };
      return;
    }
    setSel(ic.id);
    setMulti([]);
    if (!canEdit) return;
    startPress(e, ic.id);
    if (isLocked(ic)) return; // 잠금: 고르기만
    e.currentTarget.setPointerCapture?.(e.pointerId);
    remember();
    drag.current = { id: ic.id, moved: false, remembered: true, start: posOf(e), orig: { x: ic.x, y: ic.y } };
  };
  // 도형 옮기기(handle 없음) · 끝점 옮기기(handle 1: 시작, 2: 끝)
  const onShapeDown = (e, sh, handle = 0) => {
    e.stopPropagation();
    const shiftDrag = direct && !handle && e.shiftKey && !(e.ctrlKey || e.metaKey) && !isLocked(sh);
    if (canEdit && proMulti && !handle && (e.shiftKey || e.ctrlKey || e.metaKey) && !shiftDrag) return toggleMulti(sh.id);
    if (shiftDrag && !(multi.length > 1 && multi.includes(sh.id))) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      remember();
      drag.current = { shape: sh.id, handle: 0, start: posOf(e), orig: sh, moved: false, remembered: true, toggleOnClick: proMulti };
      return;
    }
    if (canEdit && !handle && multi.length > 1 && multi.includes(sh.id)) return startGroup(e);
    setSel(sh.id);
    setMulti([]);
    if (!canEdit) return;
    startPress(e, sh.id);
    if (isLocked(sh)) return; // 잠금: 고르기만
    e.currentTarget.setPointerCapture?.(e.pointerId);
    remember();
    drag.current = { shape: sh.id, handle, start: posOf(e), orig: sh, moved: false, remembered: true };
  };
  // 끌기 중: 옮기기·끝점 옮기기·상자 늘리기·그리기
  const onMove = (e) => {
    const d = drag.current;
    if (!d) {
      // 놓을 자리 미리 보기 (기능 drawingUxPlace — 마우스)
      if (uxPlace && isIconTool(tool) && e.pointerType !== 'touch') setGhost(magnet(toGrid(posOf(e)), new Set()).p);
      return;
    }
    let { x, y } = posOf(e);
    // Shift + 끌기 (기능 drawingDirect): 가로 또는 세로로만 옮김 — 처음 누른 자리에서 더 많이 간 쪽으로
    if (direct && e.shiftKey && d.start && !d.resize && !d.rotate && !d.box && !d.draw && !(d.shape && d.handle)) {
      if (Math.abs(x - d.start.x) >= Math.abs(y - d.start.y)) y = d.start.y;
      else x = d.start.x;
    }
    if (!d.moved) clearTimeout(press.current);
    d.moved = true;
    if (d.box) return setBox((b) => (b ? { ...b, x2: x, y2: y } : b));
    if (d.group) {
      const g = { x: x - d.start.x, y: y - d.start.y }; // 한꺼번에 옮길 때는 끈 만큼 그대로
      const ids = new Set([...d.orig.icons, ...d.orig.shapes].map((it) => it.id));
      const oi = new Map(d.orig.icons.map((it) => [it.id, it]));
      const os = new Map(d.orig.shapes.map((it) => [it.id, it]));
      setIcons((prev) => prev.map((ic) => (ids.has(ic.id) && oi.get(ic.id) ? moveBy(oi.get(ic.id), g.x, g.y) : ic)));
      return setShapes((prev) => prev.map((sh) => (ids.has(sh.id) && os.get(sh.id) ? moveBy(os.get(sh.id), g.x, g.y) : sh)));
    }
    if (!d.box && !d.group) ({ x, y } = toGrid({ x, y }));
    if (d.draw) return setShapes((prev) => prev.map((sh) => (sh.id === d.draw ? { ...sh, x2: x, y2: y } : sh)));
    if (d.shape) {
      const o = d.orig;
      const clamp = (v) => Math.min(100, Math.max(0, Math.round(v * 100) / 100));
      let next;
      // Shift + 선·화살표·치수선 끝점: 0°·45°·90° 로 맞춤 (기능 drawingDirect)
      const snapEnd = (ax, ay, bx, by) => {
        if (!(direct && e.shiftKey && ['line', 'arrow', 'dim'].includes(o.kind))) return { x: bx, y: by };
        const W = imgW / 100, H = imgH / 100;
        const dx = (bx - ax) * W, dy = (by - ay) * H;
        const len = Math.hypot(dx, dy);
        const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
        return { x: clamp(ax + (Math.cos(a) * len) / W), y: clamp(ay + (Math.sin(a) * len) / H) };
      };
      if (d.handle === 1) next = snapEnd(o.x2, o.y2, x, y);
      else if (d.handle === 2) {
        const p2 = snapEnd(o.x, o.y, x, y);
        next = { x2: p2.x, y2: p2.y };
      }
      else if (d.handle === 3) next = { x2: x, y }; // 사각형·원 오른쪽 위 모서리
      else if (d.handle === 4) next = { x, y2: y }; // 왼쪽 아래 모서리
      else {
        const dx = x - d.start.x;
        const dy = y - d.start.y;
        next = { x: clamp(o.x + dx), y: clamp(o.y + dy), x2: clamp(o.x2 + dx), y2: clamp(o.y2 + dy) };
      }
      return setShapes((prev) => prev.map((sh) => (sh.id === d.shape ? { ...sh, ...next } : sh)));
    }
    if (d.resize || d.rotate) {
      // 아이콘 크기·회전 손잡이 (기능 drawingDirect): 아이콘 가운데 기준
      const dx = e.clientX - d.cx;
      const dy = e.clientY - d.cy;
      if (d.resize) {
        // 끈 거리만큼 천천히 (50px 끌면 1배씩) — 가운데 기준 비율로 하면 작은 아이콘에서 너무 민감
        const sc = Math.min(4, Math.max(0.4, Math.round((d.s0 + (Math.hypot(dx, dy) - d.d0) / 50) * 20) / 20));
        return setIcons((prev) => prev.map((ic) => (ic.id === d.resize ? (sc === 1 ? (({ scale, ...r }) => r)(ic) : { ...ic, scale: sc }) : ic))); // eslint-disable-line no-unused-vars
      }
      let deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15;
      const r = normRot(deg);
      return setIcons((prev) => prev.map((ic) => (ic.id === d.rotate ? (r ? { ...ic, rot: r } : (({ rot, ...rest }) => rest)(ic)) : ic))); // eslint-disable-line no-unused-vars
    }
    const m = magnet({ x, y }, new Set([d.id]));
    setGuides(m.g);
    setIcons((prev) => prev.map((ic) => (ic.id === d.id ? { ...ic, ...m.p } : ic)));
  };
  // 상자를 놓았을 때: 고르기 또는 한 번에 놓기
  const finishBox = (d) => {
    const b = box;
    setBox(null);
    if (!b) return;
    const x1 = Math.min(b.x1, b.x2);
    const x2 = Math.max(b.x1, b.x2);
    const y1 = Math.min(b.y1, b.y2);
    const y2 = Math.max(b.y1, b.y2);
    if (d.box === 'select') {
      if (x2 - x1 < 0.8 && y2 - y1 < 0.8) {
        setMulti([]);
        setSel(null);
        return;
      }
      const inside = (c) => c.x >= x1 && c.x <= x2 && c.y >= y1 && c.y <= y2;
      const ids = [...icons, ...shapes].filter((it) => inside(centerOf(it))).map((it) => it.id);
      setMulti(ids.length > 1 ? ids : []);
      setSel(ids.length === 1 ? ids[0] : null);
      return;
    }
    // 한 번에 놓기: 상자가 작으면(그냥 누름) 6% 간격
    const { cols, rows } = arr;
    const w = x2 - x1 < 1.5 ? 6 * (cols - 1) : x2 - x1;
    const h = y2 - y1 < 1.5 ? 6 * (rows - 1) : y2 - y1;
    const sx = x2 - x1 < 1.5 ? b.x1 : x1;
    const sy = y2 - y1 < 1.5 ? b.y1 : y1;
    const line = toolLine === '' ? null : Number(toolLine);
    const add = [];
    for (let r0 = 0; r0 < rows; r0++)
      for (let c0 = 0; c0 < cols; c0++)
        add.push({ id: newId(), type: tool, x: clamp100(sx + (cols > 1 ? (w * c0) / (cols - 1) : w / 2)), y: clamp100(sy + (rows > 1 ? (h * r0) / (rows - 1) : h / 2)), line, note: '' });
    change([...icons, ...add].slice(0, 400));
    addRecent(tool, line);
    setMulti(add.map((x) => x.id));
    setSel(null);
  };
  // 끌기 끝: 결과 반영
  const onUp = () => {
    clearTimeout(press.current);
    const d = drag.current;
    setGuides(null);
    if (d?.box) finishBox(d);
    else if (d?.remembered && !d.moved && hist.current.past.length) {
      hist.current.past.pop(); // 누르기만 하고 안 옮김 → 되돌리기 기록에서 뺌
      setHistTick((t) => t + 1);
    }
    if (d?.toggleOnClick && !d.moved) toggleMulti(d.id || d.shape); // Shift + 그냥 누름 → 여러 개 고르기 (기능 drawingDirect)
    else if (d?.toggleOnClick && d.moved && !picked().includes(d.id || d.shape)) {
      setSel(d.id || d.shape); // Shift 로 끌어 옮긴 것은 고른 상태로
      setMulti([]);
    }
    if (d?.draw) {
      // 거의 안 끌었으면 기본 크기로
      setShapes((prev) =>
        prev.map((sh) => {
          if (sh.id !== d.draw || Math.abs(sh.x2 - sh.x) + Math.abs(sh.y2 - sh.y) > 1.5) return sh;
          return { ...sh, x2: Math.min(100, sh.x + 10), y2: sh.kind === 'line' || sh.kind === 'arrow' || sh.kind === 'dim' ? sh.y : Math.min(100, sh.y + 7) };
        }),
      );
      setDirty(true);
      // 치수선을 처음 그렸는데 축척이 아직 없으면: 실제 길이를 물어봄 (넣으면 축척 기준)
      if (plusScale && shapes.find((x) => x.id === d.draw)?.kind === 'dim' && !scaleK) setTimeout(() => askDimMm(d.draw), 0);
    } else if (d?.moved && !d.box) setDirty(true);
    setTimeout(() => (drag.current = null), 0);
  };

  const selected = icons.find((ic) => ic.id === sel) || null;
  const selShape = shapes.find((sh) => sh.id === sel) || null;
  // 고른 아이콘 고치기
  const setSelected = (patch) => change(icons.map((ic) => (ic.id === sel ? { ...ic, ...patch } : ic)), `ic:${sel}:${Object.keys(patch).join()}`);
  // 고른 도형 고치기
  const setSelShape = (patch) => {
    changeShapes(shapes.map((sh) => (sh.id === sel ? { ...sh, ...patch } : sh)), `sh:${sel}:${Object.keys(patch).join()}`);
    if (patch.color || patch.size) setPen((p) => ({ ...p, ...(patch.color ? { color: patch.color } : {}), ...(patch.size ? { size: patch.size } : {}) }));
  };
  // ── PPT식 직접 조작 (기능 drawingDirect) ──
  // 아이콘 크기·회전 손잡이 누름: 아이콘 가운데(화면 좌표)를 기준으로 끌기 시작
  const startIconHandle = (e, kind) => {
    e.stopPropagation();
    e.preventDefault();
    if (!selected || !board.current) return;
    const r = board.current.getBoundingClientRect();
    const cx = r.left + (selected.x / 100) * r.width;
    const cy = r.top + (selected.y / 100) * r.height;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    remember();
    drag.current = { [kind]: selected.id, cx, cy, d0: Math.max(4, Math.hypot(e.clientX - cx, e.clientY - cy)), s0: selected.scale || 1, moved: false, remembered: true };
  };
  // 오른쪽 클릭 메뉴 열기 (id: 누른 아이콘·도형, null: 빈 곳)
  const openCtx = (e, id) => {
    e.preventDefault();
    e.stopPropagation();
    if (id && !picked().includes(id)) {
      setSel(id);
      setMulti([]);
    }
    if (!id && !multi.length) setSel(null);
    setCtx({ x: e.clientX, y: e.clientY, id });
  };
  // 도면 위 글자 칸 끝내기: 새 글자는 넣고, 있던 글자는 고침 (비우면 그 글자 지움)
  const commitText = () => {
    const t = textEdit;
    if (!t) return;
    setTextEdit(null);
    const text = t.value.trim().slice(0, 100);
    if (!t.id) {
      if (!text) return;
      const sh = { id: newId(), kind: 'text', x: t.x, y: t.y, x2: t.x, y2: t.y, text, color: pen.color, size: pen.size, fill: false };
      changeShapes([...shapes, sh]);
      setSel(sh.id);
      return;
    }
    const old = shapes.find((x) => x.id === t.id);
    if (!old || old.text === text) return;
    changeShapes(text ? shapes.map((x) => (x.id === t.id ? { ...x, text } : x)) : shapes.filter((x) => x.id !== t.id));
    if (!text) setSel(null);
  };
  // 앞/뒤 순서: how = 'front'(맨 앞) | 'forward'(한 칸 앞) | 'backward'(한 칸 뒤) | 'back'(맨 뒤) — 아이콘끼리·도형끼리
  const orderItems = (how) => {
    const set = new Set(picked());
    if (!set.size) return;
    const reorder = (arr) => {
      const a = [...arr];
      if (how === 'front') return [...a.filter((x) => !set.has(x.id)), ...a.filter((x) => set.has(x.id))];
      if (how === 'back') return [...a.filter((x) => set.has(x.id)), ...a.filter((x) => !set.has(x.id))];
      const idx = a.map((x, i) => (set.has(x.id) ? i : -1)).filter((i) => i >= 0);
      if (how === 'forward') idx.reverse();
      idx.forEach((i) => {
        const j = how === 'forward' ? i + 1 : i - 1;
        if (j < 0 || j >= a.length || set.has(a[j].id)) return;
        [a[i], a[j]] = [a[j], a[i]];
      });
      return a;
    };
    remember('order');
    setIcons(reorder(icons));
    setShapes(reorder(shapes));
    setDirty(true);
  };
  // 크기 키우기·줄이기: 아이콘은 배율(×), 글자·선은 굵기·글자 크기(1~8) — f: 1.25 / 0.8 / null(원래대로)
  const sizeItems = (f) => {
    const set = new Set(picked().filter((id) => !isLocked(icons.find((x) => x.id === id) || shapes.find((x) => x.id === id))));
    if (!set.size) return;
    remember('size');
    setIcons(icons.map((ic) => {
      if (!set.has(ic.id)) return ic;
      const sc = f === null ? 1 : Math.min(4, Math.max(0.4, Math.round((ic.scale || 1) * f * 20) / 20));
      const { scale, ...rest } = ic; // eslint-disable-line no-unused-vars
      return sc === 1 ? rest : { ...rest, scale: sc };
    }));
    setShapes(shapes.map((sh) => (set.has(sh.id) ? { ...sh, size: f === null ? 3 : Math.min(8, Math.max(1, (sh.size || 3) + (f > 1 ? 1 : -1))) } : sh)));
    setDirty(true);
  };
  // 잠그기·풀기 (고른 것 모두)
  const lockItems = (on) => {
    const set = new Set(picked());
    const f = (x) => (set.has(x.id) ? (on ? { ...x, lock: true } : (({ lock, ...r }) => r)(x)) : x); // eslint-disable-line no-unused-vars
    remember('lock');
    setIcons(icons.map(f));
    setShapes(shapes.map(f));
    setDirty(true);
  };
  // 고른 것 지우기
  const removeSelected = () => {
    if (!sel) return;
    if (isLocked(selected || selShape)) return window.alert('🔒 잠근 것은 지울 수 없습니다. 아래에서 잠금을 풀어 주세요.');
    keepForToast(selShape ? `${SHAPES[selShape.kind]?.label || '도형'} 지움` : `${ICONS[selected?.type]?.label || '아이콘'} 지움`);
    if (selShape) changeShapes(shapes.filter((sh) => sh.id !== sel));
    else change(icons.filter((ic) => ic.id !== sel));
    setSel(null);
  };

  // ── 도면 2단계 (기능 drawingPlus) ──
  const imgW = active?.w || 1000;
  const imgH = active?.h || 700;
  // 축척: 그림 1픽셀 = 몇 mm (실제 길이를 넣은 치수선 기준, 없으면 null)
  const scaleK = mmPerPx(shapes, imgW, imgH);
  // 치수선 실제 길이 묻기 (처음 그린 치수선)
  const askDimMm = (id) => {
    const v = window.prompt('이 치수선의 실제 길이(mm)를 아시면 넣어 주세요. (예: 3600)\n넣으면 축척 기준이 되어 다른 치수선·선 길이가 자동으로 계산됩니다.\n모르면 비워 두세요.', '');
    const mm = String(v || '').replace(/[^0-9]/g, '').replace(/^0+/, '').slice(0, 6);
    if (!mm) return;
    setShapes((prev) => prev.map((x) => (x.id === id ? { ...x, text: mm } : x)));
    setDirty(true);
  };
  // 회로 (기능 drawingCircuit): 이름 → 색, 이을 순서
  const cColors = plusCircuit ? circuitColors(icons) : {};
  const cPaths = plusCircuit ? circuitPaths(icons, imgW, imgH) : [];
  // 고른 아이콘들 (여러 개 또는 하나)
  const pickedIcons = () => {
    const set = new Set(picked());
    return icons.filter((ic) => set.has(ic.id));
  };
  // 아이콘들에 회로 이름 붙이기 (name 이 '' 이면 회로 풀기)
  const setCircuitOf = (ids, name) => {
    const set = new Set(ids);
    change(icons.map((ic) => (set.has(ic.id) ? (name ? { ...ic, circuit: name } : (({ circuit, ...r }) => r)(ic)) : ic))); // eslint-disable-line no-unused-vars
  };
  // 새 회로 이름 묻기 (거실 1, 거실 2 … 차례로 제안)
  const askCircuitName = () => {
    const base = active?.name || '회로';
    let n = 1;
    while (cColors[`${base} ${n}`]) n++;
    const v = window.prompt('회로 이름 (같은 스위치로 켜지는 조명 묶음 — 예: 거실 1, 주방 펜던트)', `${base} ${n}`);
    return v === null ? null : v.trim().slice(0, 20) || null;
  };
  // 고른 아이콘으로 새 회로
  const newCircuit = () => {
    const ids = pickedIcons().map((ic) => ic.id);
    if (!ids.length) return;
    const name = askCircuitName();
    if (name) setCircuitOf(ids, name);
  };
  // 회로 이름 바꾸기 (그 회로 아이콘 모두)
  const renameCircuit = (old) => {
    const v = window.prompt('새 회로 이름', old);
    const name = String(v || '').trim().slice(0, 20);
    if (!name || name === old) return;
    change(icons.map((ic) => (ic.circuit === old ? { ...ic, circuit: name } : ic)));
  };
  // 회로 풀기 (아이콘은 그대로, 묶음만 없앰)
  const clearCircuit = (name) => {
    if (!window.confirm(`[${name}] 회로 묶음을 풀까요? (아이콘은 그대로)`)) return;
    setCircuitOf(icons.filter((ic) => ic.circuit === name).map((ic) => ic.id), '');
  };
  // 회로 아이콘 모두 고르기
  const selectCircuit = (name) => {
    const ids = icons.filter((ic) => ic.circuit === name).map((ic) => ic.id);
    setTool(null);
    setMulti(ids.length > 1 ? ids : []);
    setSel(ids.length === 1 ? ids[0] : null);
  };
  // 회로 고르기 칸 (아이콘 하나·여러 개 공통)
  const circuitSelect = (value, onPick, placeholder) => (
    <select
      className="input-text"
      value={value}
      onChange={(e) => {
        const v = e.target.value;
        if (v === '__new') {
          const name = askCircuitName();
          if (name) onPick(name);
        } else if (v !== '__keep') onPick(v);
      }}
      title="같은 스위치로 켜지는 조명 묶음"
    >
      {placeholder && <option value="__keep">{placeholder}</option>}
      <option value="">회로 없음</option>
      {Object.keys(cColors).map((n) => (
        <option key={n} value={n}>〰 {n}</option>
      ))}
      <option value="__new">＋ 새 회로…</option>
    </select>
  );

  // 계약 상세의 [📋 도면으로 견적 만들기]로 왔으면: 도면 목록을 다 불러온 뒤 견적 만들기 창을 한 번 엶
  const autoQuoted = useRef(false);
  useEffect(() => {
    if (!autoQuote || !plusQuote || !onLines || list === null || autoQuoted.current) return;
    autoQuoted.current = true;
    setQuoteOpen(true);
  }, [list === null]); // eslint-disable-line react-hooks/exhaustive-deps

  // 자주 쓰는 배치 (기능 drawingPresets): 업체 목록 불러오기
  useEffect(() => {
    if (!plusPresets) return;
    companiesApi.drawingPresets().then(setPresets).catch(() => setPresets([]));
  }, [plusPresets]);
  // 고른 것 → 배치로 저장 (왼쪽 위를 0 으로)
  const savePreset = async () => {
    const set = new Set(picked());
    const ics = icons.filter((x) => set.has(x.id));
    const shs = shapes.filter((x) => set.has(x.id));
    if (!ics.length && !shs.length) return;
    const xs = [...ics.map((x) => x.x), ...shs.flatMap((x) => [x.x, x.x2])];
    const ys = [...ics.map((x) => x.y), ...shs.flatMap((x) => [x.y, x.y2])];
    const ox = Math.min(...xs);
    const oy = Math.min(...ys);
    const name = window.prompt(`고른 ${ics.length + shs.length}개를 '자주 쓰는 배치'로 저장합니다.\n다른 도면·계약에서도 한 번에 놓을 수 있습니다.\n\n배치 이름 (예: 거실 다운라이트 3×2)`, '');
    if (!name || !name.trim()) return;
    try {
      const list2 = await companiesApi.saveDrawingPreset({
        name,
        icons: ics.map((x) => ({ type: x.type, x: x.x - ox, y: x.y - oy, note: x.note, productId: lines[x.line]?.productId || null, lineName: lines[x.line]?.name || '' })),
        shapes: shs.map((x) => ({ ...x, x: x.x - ox, y: x.y - oy, x2: x.x2 - ox, y2: x.y2 - oy })),
      });
      setPresets(list2);
    } catch (e) {
      onError?.(e);
    }
  };
  // 배치 지우기
  const removePreset = async (p) => {
    if (!window.confirm(`[${p.name}] 배치를 지울까요? (업체 전체에서 지워집니다)`)) return;
    try {
      setPresets(await companiesApi.removeDrawingPreset(p.id));
      if (tool === `preset:${p.id}`) setTool(null);
    } catch (e) {
      onError?.(e);
    }
  };
  // 배치 놓기: 누른 자리를 가운데로, 제품은 이 계약의 같은 상품(없으면 같은 이름) 품목에 연결
  const placePreset = (t, at) => {
    const p = presets?.find((x) => `preset:${x.id}` === t);
    if (!p) return;
    const xs = [...p.icons.map((x) => x.x), ...p.shapes.flatMap((x) => [x.x, x.x2])];
    const ys = [...p.icons.map((x) => x.y), ...p.shapes.flatMap((x) => [x.y, x.y2])];
    const dx = Math.min(100 - Math.max(...xs), Math.max(0, at.x - Math.max(...xs) / 2));
    const dy = Math.min(100 - Math.max(...ys), Math.max(0, at.y - Math.max(...ys) / 2));
    const lineOf = (x) => {
      let i = x.productId ? lines.findIndex((l) => Number(l.productId) === x.productId) : -1;
      if (i < 0 && x.lineName) i = lines.findIndex((l) => l.name === x.lineName);
      return i < 0 ? null : i;
    };
    const ni = p.icons.map((x) => ({ id: newId(), type: x.type, x: clamp100(x.x + dx), y: clamp100(x.y + dy), line: lineOf(x), note: x.note || '' }));
    const ns = p.shapes.map((x) => ({ ...x, id: newId(), x: clamp100(x.x + dx), y: clamp100(x.y + dy), x2: clamp100(x.x2 + dx), y2: clamp100(x.y2 + dy) }));
    remember();
    setIcons([...icons, ...ni].slice(0, 400));
    setShapes([...shapes, ...ns].slice(0, 300));
    setDirty(true);
    const ids = [...ni, ...ns].map((x) => x.id);
    setMulti(ids.length > 1 ? ids : []);
    setSel(ids.length === 1 ? ids[0] : null);
  };
  // 수량표 붙은 그림 내려받기 (기능 drawingSheet) — 지금 화면의 아이콘·도형 그대로, 보기 층 반영
  const downloadSheet = async () => {
    try {
      setBusy('그림 만드는 중...');
      await downloadDrawing({ ...active, icons, shapes }, '시공도면', { lines, sheet: { lines }, layers, circuits: plusCircuit });
    } catch (e) {
      onError?.(e);
    } finally {
      setBusy('');
    }
  };
  useEffect(() => {
    // 키보드 단축키 (Delete·Ctrl+Z·Ctrl+C/V·화살표 등)
    const key = (e) => {
      if (!canEdit || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || !board.current) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (proUndo && mod && k === 'z') {
        e.preventDefault();
        return e.shiftKey ? redo() : undo();
      }
      if (proUndo && mod && k === 'y') {
        e.preventDefault();
        return redo();
      }
      if (proMulti && mod && k === 'c' && picked().length) return copySel();
      if (proMulti && mod && k === 'v' && clip.current) {
        e.preventDefault();
        return paste();
      }
      if (proMulti && mod && k === 'd' && picked().length) {
        e.preventDefault();
        copySel();
        return paste();
      }
      if (proMulti && mod && k === 'a') {
        e.preventDefault();
        const ids = [...icons, ...shapes].map((x) => x.id);
        setMulti(ids.length > 1 ? ids : []);
        return setSel(ids.length === 1 ? ids[0] : null);
      }
      if (proMulti && e.key.startsWith('Arrow') && picked().length) {
        e.preventDefault();
        const st = e.shiftKey ? 1 : 0.2;
        const dx = e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0;
        const dy = e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0;
        return shiftItems(picked(), () => ({ dx, dy }), 'nudge');
      }
      // PPT식 단축키 (기능 drawingDirect): 앞/뒤 순서 · 크기 · 돌리기 · 잠금
      if (direct && picked().length) {
        if (mod && (e.key === ']' || e.key === '}' || e.code === 'BracketRight')) {
          e.preventDefault();
          return orderItems(e.shiftKey ? 'front' : 'forward');
        }
        if (mod && (e.key === '[' || e.key === '{' || e.code === 'BracketLeft')) {
          e.preventDefault();
          return orderItems(e.shiftKey ? 'back' : 'backward');
        }
        if (!mod && (e.key === '+' || e.key === '=')) return sizeItems(1.25);
        if (!mod && (e.key === '-' || e.key === '_')) return sizeItems(0.8);
        if (!mod && k === 'r') return turnItems(e.shiftKey ? 'ccw' : 'cw');
        if (mod && k === 'l' && uxSafe) {
          e.preventDefault();
          const anyLocked = [...icons, ...shapes].some((it) => picked().includes(it.id) && it.lock);
          return lockItems(!anyLocked);
        }
      }
      if (e.key === 'Escape' && ctx) return setCtx(null);
      if (e.key === 'Escape' && help) return setHelp(false);
      if (e.key === 'Escape' && full && !multi.length && !sel) return setFull(false);
      if (e.key === 'Escape' && (multi.length || sel)) {
        setMulti([]);
        return setSel(null);
      }
      if (!['Delete', 'Backspace'].includes(e.key)) return;
      if (multi.length) return removeMany(multi);
      if (sel) removeSelected();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const width = active?.w ? Math.min(active.w, 1100) : 900;
  const stage = useRef(null);
  // 손가락 두 개로 확대·축소, Ctrl(⌘)+휠 확대 (기능 drawingTouch)
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  useEffect(() => {
    const el = stage.current;
    if (!proTouch || !el) return;
    const clampZ = (z) => Math.min(4, Math.max(0.3, Math.round(z * 100) / 100));
    let pinch = null;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const start = (e) => {
      if (e.touches.length === 2) pinch = { d: dist(e.touches), z: zoomRef.current };
    };
    const move = (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      setZoom(clampZ((pinch.z * dist(e.touches)) / pinch.d));
    };
    const end = (e) => {
      if (e.touches.length < 2) pinch = null;
    };
    const wheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom(clampZ(zoomRef.current * (e.deltaY < 0 ? 1.1 : 0.9)));
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('wheel', wheel);
    };
  }, [proTouch, activeId, list === null]); // eslint-disable-line react-hooks/exhaustive-deps
  // 보기 전용(고객 화면 등): 처음엔 도면이 화면 폭에 맞게
  useEffect(() => {
    if (canEdit || !active || !stage.current) return;
    const fit = (stage.current.clientWidth - 4) / width;
    if (fit > 0 && fit < 1) setZoom(Math.max(0.3, Math.floor(fit * 100) / 100));
  }, [activeId, width]); // eslint-disable-line react-hooks/exhaustive-deps

  // 자동 저장 (기능 drawingUxSafe): 손을 뗀 뒤 2.5초 — 확정된 도면은 확정이 풀리므로 자동 저장 안 함
  const nowRef = useRef({});
  nowRef.current = { icons, shapes };
  useEffect(() => {
    if (!uxSafe || deferred || !active) return undefined;
    if (!dirty) return undefined;
    if (confirmable && active.confirmedAt) {
      setAuto('확정 도면 — 고친 내용은 [💾 도면 저장]으로');
      return undefined;
    }
    setAuto('✎ 고치는 중…');
    const id = active.id;
    const snap = { icons, shapes };
    const t = setTimeout(async () => {
      setAuto('자동 저장 중…');
      try {
        const r = await api.save({ drawingId: id, icons: snap.icons, shapes: snap.shapes });
        setList((l) => {
          const next = (l || []).map((d) => (d.id === id ? { ...d, ...(r?.drawing || {}), image: d.image, icons: snap.icons, shapes: snap.shapes } : d));
          onListChange?.(next);
          return next;
        });
        if (nowRef.current.icons === snap.icons && nowRef.current.shapes === snap.shapes) setDirty(false);
        setAuto(`✔ 자동 저장됨 ${new Date().toTimeString().slice(0, 5)}`);
      } catch {
        setAuto('⚠ 자동 저장 실패 — [💾 도면 저장]을 눌러 주세요');
      }
    }, 2500);
    return () => clearTimeout(t);
  }, [icons, shapes, dirty, uxSafe, activeId]); // eslint-disable-line react-hooks/exhaustive-deps
  // 도면을 바꾸면 자동 저장 표시 지우기
  useEffect(() => setAuto(''), [activeId]);
  // 나가기 전 확인 (창 닫기·새로 고침)
  useEffect(() => {
    if (!uxSafe || deferred || !dirty) return undefined;
    const h = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [uxSafe, deferred, dirty]);
  // 크게 보기: 뒤 화면 스크롤 막기
  useEffect(() => {
    if (!full) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [full]);
  // 도구·도면을 바꾸면 놓을 자리 미리보기 지우기
  useEffect(() => setGhost(null), [tool, activeId]);
  // 휴대폰 아래 버튼 줄은 도면이 화면에 보일 때만
  const rootRef = useRef(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = rootRef.current;
    if (!uxMobile || !el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([en]) => setInView(en.isIntersecting), { threshold: 0.05 });
    io.observe(el);
    return () => io.disconnect();
  }, [uxMobile, list === null]); // eslint-disable-line react-hooks/exhaustive-deps
  // 화면 맞춤: 도면 폭을 보이는 칸에 맞춤
  const fitZoom = () => {
    const el = stage.current;
    if (!el) return;
    const fit = (el.clientWidth - 6) / width;
    if (fit > 0) setZoom(Math.min(4, Math.max(0.3, Math.floor(fit * 100) / 100)));
  };

  if (list === null) return <div className="sub-text">도면 불러오는 중...</div>;

  // 견적서 ↔ 도면: 모든 도면(지금 고치는 도면은 화면 값)의 품목 줄별 아이콘 수
  const allIcons = list.flatMap((d) => (d.id === activeId ? icons : d.icons || []));
  const placed = {};
  allIcons.forEach((ic) => {
    if (Number.isInteger(ic.line)) placed[ic.line] = (placed[ic.line] || 0) + 1;
  });
  // 제품 연결 안 된 아이콘 — 스위치·콘센트·기타는 보통 견적에 넣지 않으므로 '다름' 경고에서 빼고 따로 셈
  const unlinked = allIcons.filter((ic) => !Number.isInteger(ic.line) && !NOT_PRICED.includes(ic.type)).length;
  const unlinkedEtc = allIcons.filter((ic) => !Number.isInteger(ic.line) && NOT_PRICED.includes(ic.type)).length;
  // 도면으로 견적 만들기 [적용]: 품목 수량 바꾸기 + 새 품목 추가 → 제품 연결 안 된 아이콘을 새 품목에 연결 (모든 도면)
  const applyQuote = async ({ qty, add, link }) => {
    setQuoteOpen(false);
    const q = new Map(qty);
    const kindOf = (p) => (p.kind && p.kind !== '패키지' ? '추가시공품목' : '패키지');
    const added = add.map(({ product: p, count }) => ({
      productId: p.id,
      kind: kindOf(p),
      name: p.name,
      detail: [p.detail, p.freeDetail && `[무료시공] ${p.freeDetail}`].filter(Boolean).join('\n'),
      qty: count,
      unitPrice: p.price,
    }));
    onLines([...rawLines.map((l, i) => (q.has(i) ? { ...l, qty: q.get(i) } : l)), ...added]);
    // 아이콘 종류 → 연결할 품목 줄 (기존 줄 번호 또는 새 줄 'new:k')
    const to = Object.fromEntries(Object.entries(link).map(([t, v]) => [t, String(v).startsWith('new:') ? rawLines.length + Number(String(v).slice(4)) : v]));
    if (!Object.keys(to).length) return;
    const relink = (ics) => ics.map((ic) => (!Number.isInteger(ic.line) && to[ic.type] !== undefined ? { ...ic, line: to[ic.type] } : ic));
    change(relink(icons));
    // 다른 도면도 (계약 등록·수정 화면 보관함 — 계약 [저장] 때 함께 저장)
    try {
      const others = list.filter((d) => d.id !== activeId && (d.icons || []).some((ic) => !Number.isInteger(ic.line) && to[ic.type] !== undefined));
      for (const d of others) await api.save({ drawingId: d.id, icons: relink(d.icons) });
      if (others.length) setList((l) => l.map((d) => (others.includes(d) ? { ...d, icons: relink(d.icons) } : d)));
    } catch (e) {
      onError?.(e);
    }
  };
  const quoteBtn = plusQuote && active && (
    <button type="button" className="btn-dark-sm dwg-quote-btn" onClick={() => (onLines ? setQuoteOpen(true) : quoteLink())} title={onLines ? '모든 도면의 아이콘 수로 계약 품목을 채웁니다' : '계약 수정 화면에서 도면 아이콘 수로 품목을 채웁니다'}>
      📋 도면으로 견적 만들기
    </button>
  );
  // 이 도면 → 아파트 타입 기본 도면으로 저장 (아이콘·도형까지, 아이콘 제품은 품목 이름으로)
  const saveAsType = async () => {
    if (dirty) return window.alert('저장하지 않은 변경이 있습니다. 먼저 [💾 도면 저장]을 눌러 주세요.');
    const apt = typeInfo?.aptName || '';
    const typeName = window.prompt(
      `[${active.name}] 도면을 ${apt || '이 아파트'}의 타입 기본 도면으로 저장합니다.\n같은 아파트·타입 계약에서 바로 불러올 수 있습니다.\n\n타입 (예: 84A)`,
      typeInfo?.aptType || '',
    );
    if (typeName === null) return;
    const withIcons = (active.icons || []).length ? window.confirm('아이콘도 함께 저장할까요?\n[확인] 아이콘·도형 모두 / [취소] 그림·도형만') : false;
    try {
      setBusy('기본 도면 저장 중...');
      const r = await api.saveAsType(active.id, { typeName, icons: withIcons });
      window.alert(`${r.aptName} ${r.typeName}타입 기본 도면으로 저장했습니다. (설정 > 아파트 관리에서 고치거나 지울 수 있습니다)`);
      await loadTypes();
    } catch (e) {
      onError?.(e);
    } finally {
      setBusy('');
    }
  };

  // ★스펙 도면 표시 켜기·끄기 (같은 아파트 다른 계약이 불러올 때 위에)
  const toggleSpec = async () => {
    try {
      await api.save({ drawingId: active.id, spec: !active.spec, ...(dirty ? { icons, shapes } : {}) });
      await load(active.id);
    } catch (e) {
      onError?.(e);
    }
  };

  // 범례: 종류별 개수 / 제품(상품 줄)별 개수 ↔ 계약 수량
  const byType = TYPES.map((t) => [t, icons.filter((ic) => ic.type === t).length]).filter(([, n]) => n);
  const byLine = lines.map((l, i) => ({ l, i, n: icons.filter((ic) => ic.line === i).length })).filter((x) => x.n || canEdit);

  // ── 화면 조각 (예전 화면과 새 화면(drawingUxLayout)이 같이 씀) ──
  const zoomBtns = (
    <span className="dwg-zoom">
      <button type="button" onClick={() => setZoom((z) => Math.max(0.3, Math.round((z - 0.2) * 10) / 10))} title="축소">－</button>
      <button type="button" onClick={() => setZoom(1)} title="100%">{Math.round(zoom * 100)}%</button>
      <button type="button" onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.2) * 10) / 10))} title="확대">＋</button>
      {uxView && (
        <button type="button" onClick={fitZoom} title="화면에 맞춤">
          ⤢
        </button>
      )}
    </span>
  );
  const linePalette = palOn && lines.length > 0 && (
    <div className="dwg-palette dwg-line-tools">
      <span className="sub-text">계약 품목</span>
      {lines.map((l, i) => {
        const n = placed[i] || 0;
        const on = tool === l.drawingIcon && toolLine === String(i);
        return (
          <button
            key={i}
            type="button"
            className={`dwg-tool ${on ? 'active' : ''} ${n === Number(l.qty || 1) ? 'ok' : n > Number(l.qty || 1) ? 'over' : ''}`}
            onClick={() => {
              setTool(l.drawingIcon);
              setToolLine(String(i));
            }}
            title={`${l.name} 놓기: 도면을 누르세요 (전체 도면 ${n}개 / 계약 ${l.qty || 1}개)`}
          >
            <DrawingIcon type={l.drawingIcon} iconKey={iconKeyOf(l)} style={{ position: 'static', transform: 'none', pointerEvents: 'none', ...colorStyle(l.drawingColor) }} /> {l.name}{' '}
            <span className="dwg-count">
              {n}/{l.qty || 1}
            </span>
          </button>
        );
      })}
    </div>
  );
  // [고르기] 도구 버튼
  // 왼쪽 도구 막대 아이콘 아래 작은 이름 (화면 보기 편하게, 기능 uiTidy) — 그림만으로는 무슨 도구인지 모르는 분을 위해
  const railLabel = (text) => (currentHasFeature('uiTidy') ? <small className="dwg-rail-label">{text}</small> : '');
  const selectBtn = (
    <button type="button" className={`dwg-tool ${tool === null ? 'active' : ''}`} onClick={() => setTool(null)} title="아이콘을 누르면 선택, 끌면 옮김">
      ✋ {uxLayout ? railLabel('선택') : '선택·옮기기'}
    </button>
  );
  // 예전 아이콘 버튼 줄
  const iconPalette = (
    <div className="dwg-palette">
      {!uxLayout && selectBtn}
      {palOn && lines.length > 0 && (
        <button type="button" className="btn-link" onClick={() => setShowAllIcons((v) => !v)}>
          {showAllIcons ? '견적에 없는 아이콘 접기 ▴' : '견적에 없는 아이콘 ▾'}
        </button>
      )}
      {showAllIcons &&
        pickTypes().map((t) => (
          <button
            key={t}
            type="button"
            className={`dwg-tool ${tool === t ? 'active' : ''}`}
            onClick={() => {
              setTool(t);
              if (palOn) setToolLine('');
            }}
            title={`${ICONS[t].label} 놓기: 도면을 누르세요`}
          >
            <DrawingIcon type={t} style={{ position: 'static', transform: 'none', pointerEvents: 'none' }} /> {ICONS[t].label}
          </button>
        ))}
    </div>
  );
  // 놓을 것 고르기: 새 목록(검색·최근·끌어다 놓기) 또는 예전 버튼들
  const placeTools = uxPlace ? (
    <>
      {!uxLayout && <div className="dwg-palette">{selectBtn}</div>}
      <ItemPicker
        lines={lines}
        placed={placed}
        icons={pickTypes()}
        iconsMeta={ICONS}
        tool={tool}
        toolLine={toolLine}
        recent={recent}
        onPick={pickItem}
        Icon={DrawingIcon}
        colorOf={(i) => lineColor(lines, i)}
      />
    </>
  ) : (
    <>
      {linePalette}
      {iconPalette}
    </>
  );
  const shapeButtons = Object.entries(SHAPES).filter(([k]) => k !== 'dim' || plusScale).map(([k, v]) => (
    <button key={k} type="button" className={`dwg-tool ${tool === `shape:${k}` ? 'active' : ''}`} onClick={() => setTool(`shape:${k}`)} title={k === 'text' ? '글자 넣기: 도면을 누르세요' : k === 'dim' ? '치수선: 벽 끝에서 끝까지 끌고 실제 길이(mm)를 넣으면 축척이 정해집니다' : `${v.label} 그리기: 도면에서 끌어서 그리세요`}>
      <span className="dwg-shape-mark" style={{ color: pen.color }}>{v.mark}</span> {uxLayout ? railLabel(v.label) : v.label}
    </button>
  ));
  // 도형·선·글자 도구
  const penTools = (
    <>
      <span className="dwg-colors">
        {SHAPE_COLORS.map((c) => (
          <button key={c} type="button" className={pen.color === c ? 'on' : ''} style={{ background: c }} onClick={() => (selShape ? setSelShape({ color: c }) : setPen({ ...pen, color: c }))} title="색" />
        ))}
      </span>
      <select className="input-text" value={pen.size} onChange={(e) => (selShape ? setSelShape({ size: Number(e.target.value) }) : setPen({ ...pen, size: Number(e.target.value) }))} title="굵기·글자 크기">
        {[1, 2, 3, 4, 5, 6, 8].map((n) => (
          <option key={n} value={n}>굵기 {n}</option>
        ))}
      </select>
    </>
  );
  const toolLineSel = isIconTool(tool) && (
    <label className="sub-text">
      놓을 아이콘의 제품{' '}
      <select className="input-text" value={toolLine} onChange={(e) => setToolLine(e.target.value)}>
        <option value="">연결 안 함</option>
        {lines.map((l, i) => (
          <option key={i} value={i}>{lineLabel(lines, i)}</option>
        ))}
      </select>
    </label>
  );
  const docActions = active && (
    <>
      {deferred ? (
        <span className="sub-text">{dirty ? '✎ 고치는 중 — ' : ''}계약 [저장] 때 함께 저장됩니다</span>
      ) : (
        dirty ? (
          <button type="button" className="btn-dark-sm" onClick={save} disabled={!!busy}>
            💾 도면 저장
          </button>
        ) : (
          <span className="dwg-saved" title="고친 내용이 없습니다 — 아이콘·도형을 고치면 [💾 도면 저장] 버튼이 나옵니다">✔ 저장됨</span>
        )
      )}
      {uxSafe && auto && !deferred && <span className={`dwg-auto ${auto.startsWith('⚠') ? 'bad' : ''}`}>{auto}</span>}
      {confirmable && !deferred && (
        active.confirmedAt ? (
          <span className="dwg-confirmed">
            ✔ 확정 · 고객 공개 중 <span className="sub-text">({String(active.confirmedAt).slice(0, 10)} {active.confirmedBy})</span>
            <button type="button" className="btn-link" onClick={toggleConfirm}>확정 취소</button>
          </span>
        ) : (
          <button type="button" className="btn-confirm-sm" onClick={toggleConfirm} title="확정한 도면만 고객 확인 페이지·계약서에 보입니다">✔ 확정 (고객 공개)</button>
        )
      )}
      {specOn && !deferred && (
        <button type="button" className={`btn-link ${active.spec ? 'dwg-spec-on' : ''}`} onClick={toggleSpec} title="★ 스펙 도면은 같은 아파트 다른 계약에서 [도면 불러오기] 할 때 맨 위에 나옵니다">
          {active.spec ? '★ 스펙 도면 (해제)' : '☆ 스펙 도면으로 지정'}
        </button>
      )}
      {api.saveAsType && !deferred && (
        <button type="button" className="btn-link" onClick={saveAsType} title="같은 아파트·타입 계약에서 이 도면을 바로 불러올 수 있게 저장">
          🏢 기본 도면으로 저장
        </button>
      )}
      <button type="button" className="btn-link" onClick={rename} title="공간 이름 (거실·안방 …)">✏ 이름 변경</button>
      <label className="btn-link" title="아이콘·도형은 그대로 두고 바탕 도면 그림만 바꿉니다">
        🖼 도면 그림 교체
        <input type="file" accept={PLAN_ACCEPT} onChange={replaceImage} hidden />
      </label>
      <button type="button" className="btn-text-danger" onClick={removeActive}>🗑 도면 삭제</button>
    </>
  );
  const undoBtns = proUndo && (
    <>
      <button type="button" className="dwg-tool" onClick={undo} disabled={!hist.current.past.length} title="되돌리기 (Ctrl+Z)">
        ↶ {uxLayout ? railLabel('되돌리기') : '되돌리기'}
      </button>
      <button type="button" className="dwg-tool" onClick={redo} disabled={!hist.current.future.length} title="다시하기 (Ctrl+Y)">
        ↷ {uxLayout ? railLabel('다시') : '다시하기'}
      </button>
    </>
  );
  const gridBtn = proSnap && (
    <button type="button" className={`dwg-tool ${grid ? 'active' : ''}`} onClick={() => setGrid((g) => !g)} title="격자를 보이고 놓는 자리를 격자에 맞춤 (자석 맞춤은 늘 켜짐)">
      ▦ {uxLayout ? railLabel('격자') : '격자'}
    </button>
  );
  const arraySel = proArray && isIconTool(tool) && (
    <span className="dwg-array">
      한 번에 놓기 가로
      <select className="input-text" value={arr.cols} onChange={(e) => setArr({ ...arr, cols: Number(e.target.value) })}>
        {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
          <option key={n} value={n}>{n}</option>
        ))}
      </select>
      × 세로
      <select className="input-text" value={arr.rows} onChange={(e) => setArr({ ...arr, rows: Number(e.target.value) })}>
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <option key={n} value={n}>{n}</option>
        ))}
      </select>
      {arr.cols * arr.rows > 1 && <span className="sub-text">도면에서 끌면 그 상자 안에 {arr.cols * arr.rows}개가 같은 간격으로 (그냥 누르면 6% 간격)</span>}
    </span>
  );
  // 지금 도구 사용 안내 한 줄
  const hint = (
    <div className="sub-text dwg-hint">
      {tool === 'shape:text'
        ? '도면을 누르면 그 자리에 글자를 넣습니다.'
        : isShapeTool(tool)
          ? `도면에서 끌면 [${SHAPES[tool.slice(6)].label}]이(가) 그려집니다. 고른 도형은 양 끝 손잡이로 크기 조절, 끌어서 옮김.`
          : isPresetTool(tool)
            ? `도면을 누르면 그 자리를 가운데로 [${presets?.find((p) => `preset:${p.id}` === tool)?.name || '배치'}]이(가) 한 번에 놓입니다. (✋ 를 누르면 그만)`
          : tool
            ? `도면을 누르면 [${ICONS[tool]?.label || ''}] 아이콘이 놓입니다.${uxPlace ? ' 목록에서 도면 위로 끌어다 놓아도 됩니다.' : ''}`
            : proMulti
              ? '누르기 = 고르기 · 끌기 = 옮기기 · 빈 곳 끌기(또는 Shift+누르기) = 여러 개 고르기 · Delete = 지우기'
              : '아이콘을 누르면 선택, 끌면 옮겨집니다. 선택한 아이콘은 아래에서 제품 연결·메모·삭제 (Delete 키로도 삭제).'}
      {uxHelp && (
        <button type="button" className="btn-link" onClick={() => setHelp(true)}>
          단축키 보기
        </button>
      )}
    </div>
  );
  // 오른쪽 클릭 메뉴 (기능 drawingDirect) — 고른 것이 있으면 복사·순서·크기·돌리기·잠금·지우기, 빈 곳이면 붙여넣기·모두 고르기
  const ctxN = ctx ? picked().length : 0;
  const ctxLocked = ctx && [...icons, ...shapes].some((it) => picked().includes(it.id) && it.lock);
  const ctxDo = (fn) => () => {
    setCtx(null);
    fn();
  };
  const ctxItem = (label, keys, fn, off = false) => (
    <button type="button" className="dwg-ctx-item" disabled={off} onClick={ctxDo(fn)}>
      <span>{label}</span>
      {keys && <kbd>{keys}</kbd>}
    </button>
  );
  const ctxMenu = ctx && (
    <div
      className="dwg-ctx"
      // 실제 높이를 재서 화면 아래로 넘치면 위로 올림 (여러 개 고르면 메뉴가 길어짐)
      ref={(el) => {
        if (!el) return;
        const r = el.getBoundingClientRect();
        if (r.bottom > window.innerHeight - 8) el.style.top = `${Math.max(8, window.innerHeight - r.height - 8)}px`;
      }}
      style={{ left: Math.min(ctx.x, window.innerWidth - 220), top: ctx.y }}
      onPointerDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      {ctxN > 0 ? (
        <>
          <div className="dwg-ctx-title">{ctxN > 1 ? `${ctxN}개 고름` : selShape ? SHAPES[selShape.kind]?.label : ICONS[selected?.type]?.label}</div>
          {ctxN === 1 && selShape?.kind === 'text' && ctxItem('글자 고치기', '두 번 누르기', () => setTextEdit({ id: selShape.id, x: selShape.x, y: selShape.y, value: selShape.text }), !!selShape.lock)}
          {ctxItem('복사', 'Ctrl+C', copySel)}
          {ctxItem('붙여넣기', 'Ctrl+V', paste, !clip.current)}
          {ctxItem('복제', 'Ctrl+D', () => { copySel(); paste(); })}
          <hr />
          {ctxN > 1 && (
            <>
              {ctxItem('왼쪽 맞춤', '', () => alignItems('left'))}
              {ctxItem('오른쪽 맞춤', '', () => alignItems('right'))}
              {ctxItem('위 맞춤', '', () => alignItems('top'))}
              {ctxItem('아래 맞춤', '', () => alignItems('bottom'))}
              {ctxItem('가로 같은 간격', '', () => arrange('spaceX'), ctxN < 3)}
              {ctxItem('세로 같은 간격', '', () => arrange('spaceY'), ctxN < 3)}
              <hr />
            </>
          )}
          {ctxItem('맨 앞으로', 'Ctrl+Shift+]', () => orderItems('front'))}
          {ctxItem('앞으로', 'Ctrl+]', () => orderItems('forward'))}
          {ctxItem('뒤로', 'Ctrl+[', () => orderItems('backward'))}
          {ctxItem('맨 뒤로', 'Ctrl+Shift+[', () => orderItems('back'))}
          <hr />
          {ctxItem('크게', '+', () => sizeItems(1.25))}
          {ctxItem('작게', '−', () => sizeItems(0.8))}
          {ctxItem('원래 크기', '', () => sizeItems(null))}
          {ctxItem('오른쪽으로 90°', 'R', () => turnItems('cw'))}
          {ctxItem('왼쪽으로 90°', 'Shift+R', () => turnItems('ccw'))}
          {ctxItem('좌우 뒤집기', '', () => turnItems('flipX'))}
          <hr />
          {uxSafe && ctxItem(ctxLocked ? '🔓 잠금 풀기' : '🔒 잠그기', 'Ctrl+L', () => lockItems(!ctxLocked))}
          {ctxItem('지우기', 'Delete', () => (multi.length ? removeMany(multi) : removeSelected()))}
        </>
      ) : (
        <>
          {ctxItem('붙여넣기', 'Ctrl+V', paste, !clip.current)}
          {ctxItem('모두 고르기', 'Ctrl+A', () => {
            const ids = [...icons, ...shapes].map((x) => x.id);
            setMulti(ids.length > 1 ? ids : []);
            setSel(ids.length === 1 ? ids[0] : null);
          })}
        </>
      )}
    </div>
  );
  const tipIcon = uxView && tip ? icons.find((ic) => ic.id === tip) : null;
  const ghostN = proArray && arr.cols * arr.rows > 1 ? arr : { cols: 1, rows: 1 };
  const stageEl = active && (
    <div className="dwg-stage-wrap">
      <div className={`dwg-stage ${uxPlace ? 'dwg-bighit' : ''}`} ref={stage}>
        <div
          ref={board}
          className={`dwg-board ${canEdit && tool ? 'placing' : ''}`}
          style={{ width: width * zoom }}
          onClick={onBoardClick}
          onPointerDown={onBoardDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onPointerLeave={() => ghost && setGhost(null)}
          onContextMenu={direct ? (e) => openCtx(e, null) : undefined}
          onDragOver={onDragOver}
          onDragLeave={() => setGhost(null)}
          onDrop={onDrop}
        >
          <img src={active.image} alt={active.name} draggable={false} />
          {proSnap && grid && <div className="dwg-grid" style={{ backgroundSize: `${GRID}% ${GRID_Y}%` }} />}
          <ShapeLayer w={imgW} h={imgH} shapes={shapesInLayers(shapes, layers).filter((x) => x.id !== textEdit?.id)} k={scaleK} sel={sel} multi={multi} canEdit={canEdit} onDown={onShapeDown} locked={uxSafe} corners={direct} onContext={direct ? openCtx : undefined} onEditText={direct ? (sh) => !isLocked(sh) && setTextEdit({ id: sh.id, x: sh.x, y: sh.y, value: sh.text }) : undefined} />
          {textEdit && (
            // 도면 위 글자 칸 (기능 drawingDirect)
            <input
              className="dwg-text-edit"
              autoFocus
              value={textEdit.value}
              maxLength={100}
              placeholder="글자 입력 후 Enter"
              style={{ left: `${textEdit.x}%`, top: `${textEdit.y}%`, color: (textEdit.id && shapes.find((x) => x.id === textEdit.id)?.color) || pen.color }}
              onChange={(e) => setTextEdit({ ...textEdit, value: e.target.value })}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitText();
                if (e.key === 'Escape') setTextEdit(null);
              }}
              onBlur={commitText}
            />
          )}
          {plusCircuit && layers.circuits && <CircuitLayer paths={cPaths} />}
          {(layers.icons ? icons : []).map((ic) => (
            <DrawingIcon
              key={ic.id}
              type={ic.type}
              rot={ic.rot}
              scale={ic.scale}
              iconKey={iconKeyOf(lines[ic.line])}
              onContextMenu={direct ? (e) => openCtx(e, ic.id) : undefined}
              selected={ic.id === sel || multi.includes(ic.id)}
              className={`${isLocked(ic) ? 'locked' : ''} ${fieldOn && active?.installed?.[ic.id] ? 'installed' : ''}`}
              title={uxView ? false : [ICONS[ic.type]?.label, lineLabel(lines, ic.line), ic.note].filter(Boolean).join(' · ')}
              style={{ left: `${ic.x}%`, top: `${ic.y}%`, ...colorStyle(lineColor(lines, ic.line)), ...(plusCircuit && layers.circuits && cColors[ic.circuit] ? { outline: `3px solid ${cColors[ic.circuit]}`, outlineOffset: '2px' } : {}) }}
              onPointerDown={(e) => onIconDown(e, ic)}
              onPointerEnter={uxView ? () => setTip(ic.id) : undefined}
              onPointerLeave={uxView ? () => setTip((t) => (t === ic.id ? null : t)) : undefined}
            />
          ))}
          {ghost && isIconTool(tool) && ICONS[tool] &&
            Array.from({ length: ghostN.cols * ghostN.rows }, (_, k) => (
              <DrawingIcon
                key={`g${k}`}
                type={tool}
                iconKey={iconKeyOf(toolLine === '' ? null : lines[Number(toolLine)])}
                title={false}
                className="dwg-ghost"
                style={{ left: `${clamp100(ghost.x + 6 * (k % ghostN.cols))}%`, top: `${clamp100(ghost.y + 6 * Math.floor(k / ghostN.cols))}%`, ...colorStyle(lineColor(lines, toolLine === '' ? null : Number(toolLine))) }}
              />
            ))}
          {tipIcon && !drag.current && (
            <div className={`dwg-tip ${tipIcon.y < 15 ? 'below' : ''}`} style={{ left: `${tipIcon.x}%`, top: `${tipIcon.y}%` }}>
              <b>{ICONS[tipIcon.type]?.label}</b>
              {Number.isInteger(tipIcon.line) && lines[tipIcon.line] && <div>{lineLabel(lines, tipIcon.line)}</div>}
              {tipIcon.note && <div className="sub-text">{tipIcon.note}</div>}
              {plusCircuit && tipIcon.circuit && <div className="sub-text">〰 회로 {tipIcon.circuit}</div>}
              {isLocked(tipIcon) && <div className="sub-text">🔒 잠김</div>}
            </div>
          )}
          {/* 크기·회전 손잡이 (기능 drawingDirect): 아이콘 하나를 골랐을 때 */}
          {direct && selected && !isLocked(selected) && layers.icons && !multi.length && (
            <div
              className="dwg-handles"
              style={{ left: `${selected.x}%`, top: `${selected.y}%`, width: `${((ICONS[selected.type]?.wide ? 40 : 28) + 10) * (selected.scale || 1) + 8}px`, height: `${(28 + 10) * (selected.scale || 1) + 8}px`, transform: `translate(-50%, -50%) rotate(${selected.rot || 0}deg)` }}
            >
              {['nw', 'ne', 'sw', 'se'].map((c) => (
                <span key={c} className={`dwg-hd ${c}`} title="끌어서 크기 조절" onPointerDown={(e) => startIconHandle(e, 'resize')} />
              ))}
              <span className="dwg-hd-stem" />
              <span className="dwg-hd rot" title="끌어서 돌리기 (Shift: 15°씩)" onPointerDown={(e) => startIconHandle(e, 'rotate')} />
            </div>
          )}
          {guides?.x != null && <div className="dwg-guide v" style={{ left: `${guides.x}%` }} />}
          {guides?.y != null && <div className="dwg-guide h" style={{ top: `${guides.y}%` }} />}
          {box && (
            <div
              className={`dwg-box ${box.mode}`}
              style={{ left: `${Math.min(box.x1, box.x2)}%`, top: `${Math.min(box.y1, box.y2)}%`, width: `${Math.abs(box.x2 - box.x1)}%`, height: `${Math.abs(box.y2 - box.y1)}%` }}
            />
          )}
        </div>
      </div>
      {uxView && <Minimap image={active.image} stage={stage} board={board} zoom={zoom} />}
    </div>
  );
  // 수량 칸 (기능 drawingUxView): 도면 아래에 늘 보이는 제품별 놓은 수 / 계약 수
  const countBar = uxView && active && (
    <div className="dwg-countbar">
      <b>이 도면 {icons.length}개</b>
      {lines.map((l, i) => {
        const n = placed[i] || 0;
        const q = Number(l.qty || 1);
        return (
          <span key={i} className={n === q ? 'ok' : n > q ? 'over' : n ? 'part' : ''} title="모든 도면의 아이콘 수 / 계약 수량">
            {l.name} {n}/{q}
            {n === q ? ' ✔' : ''}
          </span>
        );
      })}
      {unlinked > 0 && <span className="part">제품 연결 안 됨 {unlinked}</span>}
    </div>
  );
  // 잠금 체크칸
  const lockBox = (it, patch) =>
    uxSafe && (
      <label className="sub-text dwg-lock">
        <input type="checkbox" checked={!!it.lock} onChange={(e) => patch({ lock: e.target.checked || undefined })} /> 🔒 잠그기
      </label>
    );
  const multiEl = canEdit && multi.length > 1 && (
    <div className="dwg-selected dwg-multi">
      <b>{multi.length}개 선택</b>
      <button type="button" className="btn-link" onClick={() => arrange('row')} title="가운데 높이를 같게">⇔ 가로 줄 맞춤</button>
      <button type="button" className="btn-link" onClick={() => arrange('col')} title="가운데 가로 자리를 같게">⇕ 세로 줄 맞춤</button>
      {multi.length > 2 && (
        <>
          <button type="button" className="btn-link" onClick={() => arrange('spaceX')} title="양 끝은 그대로, 사이를 같은 간격으로">↔ 가로 같은 간격</button>
          <button type="button" className="btn-link" onClick={() => arrange('spaceY')}>↕ 세로 같은 간격</button>
        </>
      )}
      {easyBtns(multi.length)}
      <button
        type="button"
        className="btn-link"
        onClick={() => {
          copySel();
          paste();
        }}
      >
        ⧉ 복제
      </button>
      {(() => {
        const ids = new Set(multi);
        const sel0 = icons.filter((ic) => ids.has(ic.id));
        return sel0.length > 0 ? (
          <select
            className="input-text"
            value=""
            onChange={(e) => {
              if (e.target.value === '') return;
              const line = e.target.value === 'none' ? null : Number(e.target.value);
              change(icons.map((ic) => (ids.has(ic.id) ? { ...ic, line } : ic)));
            }}
          >
            <option value="">아이콘 {sel0.length}개 제품 연결 바꾸기…</option>
            <option value="none">제품 연결 안 함</option>
            {lines.map((l, i) => (
              <option key={i} value={i}>{lineLabel(lines, i)}</option>
            ))}
          </select>
        ) : null;
      })()}
      {plusCircuit && pickedIcons().length > 0 && circuitSelect('__keep', (name) => setCircuitOf(pickedIcons().map((ic) => ic.id), name), `아이콘 ${pickedIcons().length}개 회로 지정…`)}
      {scaleK && multi.length === 2 && pickedIcons().length === 2 && <span className="sub-text">두 아이콘 사이 ≈ {fmtMm(pxLen(pickedIcons()[0], pickedIcons()[1], imgW, imgH) * scaleK)}mm</span>}
      {uxSafe && (
        <>
          <button
            type="button"
            className="btn-link"
            onClick={() => {
              const ids = new Set(multi);
              remember();
              setIcons(icons.map((x) => (ids.has(x.id) ? { ...x, lock: true } : x)));
              setShapes(shapes.map((x) => (ids.has(x.id) ? { ...x, lock: true } : x)));
              setDirty(true);
            }}
          >
            🔒 모두 잠그기
          </button>
          <button
            type="button"
            className="btn-link"
            onClick={() => {
              const ids = new Set(multi);
              const un = (x) => (ids.has(x.id) ? (({ lock, ...r }) => r)(x) : x); // eslint-disable-line no-unused-vars
              remember();
              setIcons(icons.map(un));
              setShapes(shapes.map(un));
              setDirty(true);
            }}
          >
            🔓 잠금 풀기
          </button>
        </>
      )}
      <button type="button" className="btn-text-danger" onClick={() => removeMany(multi)}>모두 삭제</button>
      <button type="button" className="btn-link" onClick={() => setMulti([])}>선택 풀기</button>
    </div>
  );
  const shapeSelEl = selShape && canEdit && (
    <div className="dwg-selected">
      <span className="dwg-shape-mark" style={{ color: selShape.color }}>{SHAPES[selShape.kind]?.mark}</span> <b>{SHAPES[selShape.kind]?.label}</b>
      {selShape.kind === 'text' && <input className="input-text" value={selShape.text} onChange={(e) => setSelShape({ text: e.target.value })} maxLength={100} placeholder="글자" />}
      {selShape.kind === 'dim' && (
        <label className="sub-text">
          실제 길이{' '}
          <input
            className="input-text dwg-mm"
            inputMode="numeric"
            value={selShape.text}
            onChange={(e) => setSelShape({ text: e.target.value.replace(/[^0-9]/g, '').replace(/^0+/, '').slice(0, 6) })}
            placeholder={scaleK ? fmtMm(shapeLen(selShape, imgW, imgH) * scaleK) : '예: 3600'}
            disabled={!plusScale}
          />{' '}
          mm {Number(selShape.text) > 0 ? '✓ 축척 기준' : scaleK ? '(비우면 축척으로 계산)' : '— 넣으면 축척 기준이 됩니다'}
        </label>
      )}
      {scaleK && (selShape.kind === 'line' || selShape.kind === 'arrow') && <span className="sub-text">길이 ≈ {fmtMm(shapeLen(selShape, imgW, imgH) * scaleK)}mm</span>}
      {scaleK && (selShape.kind === 'rect' || selShape.kind === 'ellipse') && (
        <span className="sub-text">
          가로 ≈ {fmtMm((Math.abs(selShape.x2 - selShape.x) * imgW * scaleK) / 100)} × 세로 ≈ {fmtMm((Math.abs(selShape.y2 - selShape.y) * imgH * scaleK) / 100)}mm
        </span>
      )}
      <span className="dwg-colors">
        {SHAPE_COLORS.map((c) => (
          <button key={c} type="button" className={selShape.color === c ? 'on' : ''} style={{ background: c }} onClick={() => setSelShape({ color: c })} title="색" />
        ))}
      </span>
      <select className="input-text" value={selShape.size} onChange={(e) => setSelShape({ size: Number(e.target.value) })}>
        {[1, 2, 3, 4, 5, 6, 8].map((n) => (
          <option key={n} value={n}>{selShape.kind === 'text' ? '크기' : '굵기'} {n}</option>
        ))}
      </select>
      {(selShape.kind === 'rect' || selShape.kind === 'ellipse') && (
        <label className="sub-text">
          <input type="checkbox" checked={!!selShape.fill} onChange={(e) => setSelShape({ fill: e.target.checked })} /> 안을 연하게 칠하기
        </label>
      )}
      {(rotOn || alignOn) && !isLocked(selShape) && easyBtns(1)}
      {lockBox(selShape, setSelShape)}
      <button type="button" className="btn-text-danger" onClick={removeSelected} disabled={isLocked(selShape)}>지우기</button>
      <button type="button" className="btn-link" onClick={() => setSel(null)}>닫기</button>
    </div>
  );
  const iconSelEl = selected && (
    <div className="dwg-selected">
      <DrawingIcon type={selected.type} iconKey={iconKeyOf(lines[selected.line])} style={{ position: 'static', transform: 'none' }} />
      {canEdit ? (
        <>
          <select className="input-text" value={selected.type} onChange={(e) => setSelected({ type: e.target.value })}>
            {pickTypes(selected.type).map((t) => (
              <option key={t} value={t}>{ICONS[t].label}</option>
            ))}
          </select>
          <select className="input-text" value={selected.line ?? ''} onChange={(e) => setSelected({ line: e.target.value === '' ? null : Number(e.target.value) })}>
            <option value="">제품 연결 안 함</option>
            {lines.map((l, i) => (
              <option key={i} value={i}>{lineLabel(lines, i)}</option>
            ))}
          </select>
          <input className="input-text" value={selected.note} onChange={(e) => setSelected({ note: e.target.value })} placeholder="메모 (예: 거실 중앙, 높이 2.4m)" maxLength={100} />
          {plusCircuit && circuitSelect(selected.circuit || '', (name) => setCircuitOf([selected.id], name))}
          {rotOn && !isLocked(selected) && (
            <span className="dwg-rot">
              <button type="button" className="btn-link" onClick={() => rotateSelected(-45)} title="왼쪽으로 45°">⟲</button>
              <span className="sub-text">{selected.rot || 0}°</span>
              <button type="button" className="btn-link" onClick={() => rotateSelected(45)} title="오른쪽으로 45°">⟳</button>
              {!!selected.rot && <button type="button" className="btn-link" onClick={() => rotateSelected(null)}>바로</button>}
            </span>
          )}
          {direct && !isLocked(selected) && (
            // 정확한 값 넣기 (기능 drawingDirect): 크기 % · 각도 °
            <span className="dwg-exact">
              <label className="sub-text">
                크기 <input type="number" min="40" max="400" step="5" value={Math.round((selected.scale || 1) * 100)} onChange={(e) => {
                  const sc = Math.min(4, Math.max(0.4, (Number(e.target.value) || 100) / 100));
                  const { scale, ...rest } = selected; // eslint-disable-line no-unused-vars
                  change(icons.map((ic) => (ic.id === sel ? (sc === 1 ? rest : { ...rest, scale: sc }) : ic)), `ic:${sel}:scale`);
                }} />%
              </label>
              <label className="sub-text">
                각도 <input type="number" min="0" max="359" step="1" value={selected.rot || 0} onChange={(e) => setSelected({ rot: normRot(Number(e.target.value) || 0) })} />°
              </label>
            </span>
          )}
                    {alignOn && !isLocked(selected) && easyBtns(1, false)}
          {lockBox(selected, setSelected)}
          <button type="button" className="btn-text-danger" onClick={removeSelected} disabled={isLocked(selected)}>아이콘 삭제</button>
        </>
      ) : renderInfo ? (
        <>
          {renderInfo(selected, selected.line === null || selected.line === undefined ? null : lines[selected.line])}
          <DrawingInfoCard type={selected.type} info={iconInfo[selected.type]} loadPhoto={loadInfoPhoto} />
        </>
      ) : (
        <span>
          <b>{ICONS[selected.type]?.label}</b> {lineLabel(lines, selected.line)} {selected.note && `· ${selected.note}`}
          {plusCircuit && selected.circuit && ` · 〰 회로 ${selected.circuit}`}
          <DrawingInfoCard type={selected.type} info={iconInfo[selected.type]} loadPhoto={loadInfoPhoto} />
        </span>
      )}
      {canEdit && <DrawingInfoCard type={selected.type} info={iconInfo[selected.type]} loadPhoto={loadInfoPhoto} />}
      <button type="button" className="btn-link" onClick={() => setSel(null)}>닫기</button>
    </div>
  );
  const legendEl = active && (
    <>
      <div className="dwg-legend">
        <div>
          <b>범례</b>{' '}
          {byType.length === 0 && <span className="sub-text">아이콘 없음</span>}
          {byType.map(([t, n]) => (
            <span key={t} className="dwg-legend-item">
              <DrawingIcon type={t} style={{ position: 'static', transform: 'none', pointerEvents: 'none' }} /> {ICONS[t].label} {n}개
            </span>
          ))}
        </div>
        {byLine.length > 0 && !renderInfo && !quoteOn && (
          <div className="dwg-legend-lines">
            <b>제품별</b>
            {byLine.map(({ l, i, n }) => (
              <span key={i} className={`dwg-legend-item ${l.qty && n !== Number(l.qty) ? 'mismatch' : ''}`} title="도면 아이콘 수 / 계약 수량">
                {l.name}: 도면 {n}개{l.qty ? ` / 계약 ${l.qty}개` : ''}
              </span>
            ))}
          </div>
        )}
      </div>
      {quoteOn && !renderInfo && lines.length > 0 && <QuoteCheck lines={lines} placed={placed} unlinked={unlinked} unlinkedEtc={unlinkedEtc} />}
      {quoteBtn}
    </>
  );
  const fullBtn = uxLayout && (
    <button type="button" className={`dwg-tool ${full ? 'active' : ''}`} onClick={() => setFull((f) => !f)} title={full ? '원래 크기로 (Esc)' : '화면 가득 크게 편집'}>
      {full ? '✕ 닫기' : '⛶ 크게'}
    </button>
  );
  const helpBtn = uxHelp && (
    <button type="button" className="dwg-tool" onClick={() => setHelp(true)} title="단축키 안내">
      ?
    </button>
  );
  // 빈 도면 3단계 안내 (기능 drawingUxHelp)
  const guideStep = !active ? 1 : !icons.length && !shapes.length ? 2 : 3;
  const startGuide = uxHelp && guideStep < 3 && (
    <StartGuide step={guideStep} confirmable={confirmable}>
      {!active && (
        <label className="btn-dark-sm dwg-guide-upload">
          + 도면 파일 올리기
          <input type="file" accept={PLAN_ACCEPT} onChange={addDrawing} hidden />
        </label>
      )}
    </StartGuide>
  );
  // 휴대폰 아래 버튼 줄 (기능 drawingUxMobile — 좁은 화면에서만 보임)
  const mobileBar = uxMobile && active && (inView || full) && (
    <div className="dwg-mbar">
      <button type="button" className={tool === null ? 'on' : ''} onClick={() => setTool(null)}>
        ✋<span>선택</span>
      </button>
      {proUndo && (
        <>
          <button type="button" onClick={undo} disabled={!hist.current.past.length}>
            ↶<span>되돌리기</span>
          </button>
          <button type="button" onClick={redo} disabled={!hist.current.future.length}>
            ↷<span>다시</span>
          </button>
        </>
      )}
      <button type="button" onClick={() => (multi.length ? removeMany(multi) : removeSelected())} disabled={!sel && !multi.length}>
        🗑<span>지우기</span>
      </button>
      {!deferred && (
        <button type="button" onClick={save} disabled={!dirty || !!busy}>
          💾<span>{dirty ? '저장' : '저장됨'}</span>
        </button>
      )}
      {uxLayout && (
        <button type="button" onClick={() => setFull((f) => !f)}>
          ⛶<span>{full ? '닫기' : '크게'}</span>
        </button>
      )}
    </div>
  );
  const toastEl = toast && (
    <div className="dwg-toast">
      {toast.text}
      <button type="button" onClick={undoToast}>
        되돌리기
      </button>
      <button type="button" className="x" onClick={() => setToast(null)}>
        ×
      </button>
    </div>
  );

  // 도면 2단계: 보기 층 + 수량표 그림 (도구 줄·보기 줄)
  const plusBar = active && (plusLayers || plusSheet) && (
    <div className="dwg-plus-bar">
      {plusLayers && <LayerToggles layers={layers} setLayers={setLayers} hide={plusCircuit ? [] : ['circuits']} />}
      {plusSheet && (
        <button type="button" className="btn-link" onClick={downloadSheet} disabled={!!busy} title="도면 아래에 범례·제품별 수량·회로 표를 붙인 그림(PNG) — 지금 보이는 층 그대로">
          🖼 수량표 붙은 그림 받기
        </button>
      )}
      {scaleK && <span className="sub-text">📏 축척 맞춤 (1px ≈ {scaleK.toFixed(1)}mm)</span>}
    </div>
  );
  // 회로 목록 · 자주 쓰는 배치
  const pickedN = canEdit ? picked().length : 0;
  const circuitBox = plusCircuit && active && (canEdit || cPaths.length > 0) && (
    <CircuitPanel paths={cPaths} canEdit={canEdit} pickedCount={canEdit ? pickedIcons().length : 0} onNew={newCircuit} onRename={renameCircuit} onClear={clearCircuit} onSelect={selectCircuit} />
  );
  const presetBox = plusPresets && active && (
    <PresetPanel
      presets={presets}
      tool={tool}
      pickedCount={pickedN}
      onPick={(p) => {
        setTool(`preset:${p.id}`);
        setMulti([]);
        setSel(null);
      }}
      onSave={savePreset}
      onRemove={removePreset}
    />
  );

  // 도면 목록 탭
  const tabsEl = (
    <div className="dwg-tabs">
      {list.map((d) => (
        <button key={d.id} type="button" className={d.id === activeId ? 'active' : ''} onClick={() => pick(d)}>
          {confirmable && d.confirmedAt ? '✔ ' : ''}{d.name} <span className="sub-text">({(d.id === activeId ? icons : d.icons || []).length})</span>
        </button>
      ))}
      {canEdit && (
        <label className="dwg-add">
          + 도면 추가
          <input type="file" accept={PLAN_ACCEPT} onChange={addDrawing} hidden />
        </label>
      )}
      {canEdit && helper && api.sources && !deferred && (
        <button type="button" className="dwg-add" onClick={async () => (await confirmLeave()) && setPicker(true)}>
          📂 같은 아파트 도면 불러오기
        </button>
      )}
      {canEdit && !deferred && typePlanCount > 0 && (
        <button type="button" className={`dwg-add ${matchType?.plans.length ? 'dwg-type-on' : ''}`} onClick={async () => (await confirmLeave()) && setPicker('type')}>
          🏢 {matchType?.plans.length ? `${matchType.name}타입 기본 도면 (${matchType.plans.length}장)` : '타입 기본 도면'}
        </button>
      )}
      {busy && <span className="sub-text">⏳ {busy}</span>}
      {active && (fullBtn || (helpBtn && !uxLayout)) && (
        <span className="dwg-tabs-right">
          {!uxLayout && helpBtn}
          {fullBtn}
        </span>
      )}
    </div>
  );

  // 예전 화면 (위에 도구 줄)
  const classicEditor = active && (
    <>
      {canEdit && (
        <div className="dwg-toolbar dwg-rows">
          {/* 줄마다 이름표: 도면(저장·확정) / 놓기(아이콘) / 그리기(도형·글자) / 편집·보기 */}
          <div className="dwg-row">
            <span className="dwg-row-label">도면</span>
            <div className="dwg-row-body">{docActions}</div>
          </div>
          <div className="dwg-row">
            <span className="dwg-row-label">놓기</span>
            <div className="dwg-row-body">
              {placeTools}
              {toolLineSel}
              {arraySel}
            </div>
          </div>
          <div className="dwg-row">
            <span className="dwg-row-label">그리기</span>
            <div className="dwg-row-body">
              {shapeButtons}
              {penTools}
            </div>
          </div>
          <div className="dwg-row">
            <span className="dwg-row-label">편집·보기</span>
            <div className="dwg-row-body">
              {undoBtns}
              {gridBtn}
              {zoomBtns}
              {plusBar}
            </div>
          </div>
          {hint}
        </div>
      )}
      {!canEdit && (
        <div className="dwg-zoom-row">
          {zoomBtns}
          {plusBar}
        </div>
      )}
      {stageEl}
      {countBar}
      {multiEl}
      {shapeSelEl}
      {iconSelEl}
      {legendEl}
      {(circuitBox || presetBox) && (
        <div className="dwg-plus-panels">
          {circuitBox}
          {presetBox}
        </div>
      )}
    </>
  );

  // 새 화면 (기능 drawingUxLayout): 왼쪽 도구 막대 · 가운데 도면 · 오른쪽 속성 칸
  const uxEditor = active && (
    <>
      <div className="dwg-ux-actions inline-fields">{docActions}</div>
      <div className="dwg-ux">
        <div className="dwg-rail">
          {selectBtn}
          <span className="dwg-rail-sep" />
          {shapeButtons}
          {(proUndo || proSnap) && <span className="dwg-rail-sep" />}
          {undoBtns}
          {gridBtn}
          <span className="dwg-rail-sep" />
          <button type="button" className="dwg-tool" onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.2) * 10) / 10))} title="확대">＋</button>
          <button type="button" className="dwg-tool dwg-rail-zoom" onClick={() => setZoom(1)} title="100%">{Math.round(zoom * 100)}%</button>
          <button type="button" className="dwg-tool" onClick={() => setZoom((z) => Math.max(0.3, Math.round((z - 0.2) * 10) / 10))} title="축소">－</button>
          {uxView && (
            <button type="button" className="dwg-tool" onClick={fitZoom} title="화면에 맞춤">⤢</button>
          )}
          {helpBtn && <span className="dwg-rail-sep" />}
          {helpBtn}
        </div>
        <div className="dwg-ux-center">
          {plusBar}
          {stageEl}
          {countBar}
          {hint}
        </div>
        <div className="dwg-side">
          {(multiEl || shapeSelEl || iconSelEl) && (
            <section className="dwg-side-sel">
              <h4>고른 것</h4>
              {multiEl}
              {shapeSelEl}
              {iconSelEl}
            </section>
          )}
          <section>
            <h4>놓을 것</h4>
            {placeTools}
            {toolLineSel}
            {arraySel}
          </section>
          <section>
            <h4>도형·글자 색·굵기</h4>
            <div className="dwg-palette">{penTools}</div>
          </section>
          {presetBox && <section>{presetBox}</section>}
          {circuitBox && <section>{circuitBox}</section>}
          <section>{legendEl}</section>
        </div>
      </div>
    </>
  );

  return (
    <div ref={rootRef} className={`dwg ${uxLayout ? 'dwg-ux-on' : ''} ${full ? 'dwg-full' : ''} ${uxMobile ? 'dwg-has-mbar' : ''}`}>
      {tabsEl}

      {chooser && <PageChooser chooser={chooser} setChooser={setChooser} onDone={chooseDone} />}

      {!active && canEdit && matchType?.plans.length > 0 && (
        <div className="dwg-type-banner">
          🏢 <b>{typeInfo.aptName} {matchType.name}타입</b> 기본 도면 {matchType.plans.length}장이 있습니다.{' '}
          <button type="button" className="btn-dark-sm" onClick={() => setPicker('type')}>
            불러오기
          </button>
        </div>
      )}
      {canEdit && startGuide}
      {!active ? (
        !(canEdit && startGuide) && (
          <p className="sub-text">{canEdit ? '등록된 도면이 없습니다. [+ 도면 추가]로 도면 파일(그림 jpg·png, PDF, PPT)을 올려 주세요. PPT 는 슬라이드에 붙인 도면 그림을 꺼내 오고, 도형으로 그린 도면은 PDF 로 저장해서 올리면 그대로 보입니다.' : '등록된 도면이 없습니다.'}</p>
        )
      ) : uxLayout ? (
        uxEditor
      ) : (
        classicEditor
      )}
      {mobileBar}
      {toastEl}
      {ctx && ctxMenu}
      {quoteOpen && <DrawingQuote lines={rawLines} icons={allIcons} onApply={applyQuote} onClose={() => setQuoteOpen(false)} />}
      {help && <HelpCard on={{ place: uxPlace, undo: proUndo, multi: proMulti, touch: proTouch, mobile: uxMobile, safe: uxSafe, direct }} onClose={() => setHelp(false)} />}
      {picker && (
        <SourcePicker
          api={api}
          typeInfo={typeInfo}
          typeFirst={picker === 'type'}
          onError={onError}
          onClose={() => setPicker(false)}
          onCopied={(l) => {
            setPicker(false);
            const before = new Set((list || []).map((d) => d.id));
            const first = l.find((d) => !before.has(d.id));
            setList(l);
            onListChange?.(l);
            const id = first?.id ?? l[0]?.id ?? null;
            setActiveId(id);
            setIcons(l.find((d) => d.id === id)?.icons || []);
            setShapes(l.find((d) => d.id === id)?.shapes || []);
            setDirty(false);
            setSel(null);
          }}
        />
      )}
    </div>
  );
});

// 견적서 ↔ 도면 확인: 계약 품목마다 계약 수량과 모든 도면의 아이콘 수 비교 + 제품 연결 안 된 아이콘
function QuoteCheck({ lines, placed, unlinked, unlinkedEtc = 0 }) {
  const rows = lines.map((l, i) => ({ l, n: placed[i] || 0, q: Number(l.qty || 1) }));
  const bad = rows.filter((r) => r.n !== r.q).length + (unlinked ? 1 : 0);
  return (
    <div className={`dwg-check ${bad ? 'bad' : 'good'}`}>
      <b>{bad ? `⚠ 견적서 ↔ 도면 확인 (${bad}곳 다름)` : '✔ 견적서와 도면 수량이 모두 맞습니다'}</b> <span className="sub-text">모든 도면(공간)을 합친 수</span>
      <table>
        <tbody>
          {rows.map(({ l, n, q }, i) => (
            <tr key={i} className={n === q ? '' : 'diff'}>
              <td>
                <DrawingIcon type={l.drawingIcon} iconKey={iconKeyOf(l)} style={{ position: 'static', transform: 'none', pointerEvents: 'none', ...colorStyle(l.drawingColor) }} /> {l.name}
              </td>
              <td>계약 {q}개</td>
              <td>도면 {n}개</td>
              <td>{n === q ? '✔' : n < q ? `${q - n}개 빠짐` : `${n - q}개 더 있음`}</td>
            </tr>
          ))}
          {unlinked > 0 && (
            <tr className="diff">
              <td colSpan={3}>견적서에 없는(제품 연결 안 된) 아이콘 {unlinked}개</td>
              <td>아이콘을 눌러 제품 연결</td>
            </tr>
          )}
          {unlinkedEtc > 0 && (
            <tr>
              <td colSpan={4} className="sub-text">스위치·콘센트·기타 {unlinkedEtc}개는 견적과 따로 셉니다 (확인에서 뺌)</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// 같은 아파트(·타입) 다른 계약의 도면 불러오기 — ★스펙 도면·같은 타입이 위에
function SourcePicker({ api, typeInfo, typeFirst, onError, onClose, onCopied }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState(api.sources ? null : []);
  const [from, setFrom] = useState(null); // 고른 계약
  const [picked, setPicked] = useState(new Set());
  const [withIcons, setWithIcons] = useState(true);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  // 아파트 이름으로 도면 찾기
  const find = async (text) => {
    if (!api.sources) return;
    try {
      setRows(null);
      setRows(await api.sources(text));
    } catch (e) {
      onError?.(e);
      setRows([]);
    }
  };
  // 아파트 타입 기본 도면: 같은 타입이 있으면 처음부터 골라 둠
  const types = (typeInfo?.types || []).filter((t) => t.plans.length);
  // 아파트 타입을 목록 한 줄 모양으로
  const typeRow = (t) => ({ typeId: t.id, name: t.name, area: t.area, drawings: t.plans.map((p) => ({ id: p.id, name: p.name, icons: p.icons, spec: false })) });
  // 아파트 타입 고르기 (미리보기)
  const chooseType = async (t) => {
    const r = typeRow(t);
    setFrom(r);
    setPicked(new Set(r.drawings.map((d) => d.id)));
    setPreview(null);
    try {
      setPreview(await api.typeImages(typeInfo.apartmentId, t.id));
    } catch (e) {
      onError?.(e);
    }
  };
  useEffect(() => {
    // 처음 열 때 목록 + 같은 타입 미리 고르기
    find('');
    const first = types.find((t) => t.id === typeInfo?.matchTypeId) || (typeFirst ? types[0] : null);
    if (first) chooseType(first);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // 다른 계약 고르기 (도면 미리보기)
  const choose = async (r) => {
    setFrom(r);
    setPicked(new Set(r.drawings.map((d) => d.id)));
    setPreview(null);
    if (api.preview) {
      try {
        setPreview(await api.preview(r.contractId));
      } catch (e) {
        onError?.(e);
      }
    }
  };
  // 고른 도면을 이 계약으로 복사
  const copy = async () => {
    setBusy(true);
    try {
      const opts = { drawingIds: [...picked], icons: withIcons };
      onCopied(from.typeId ? await api.copyType(typeInfo.apartmentId, from.typeId, { planIds: opts.drawingIds, icons: withIcons }) : await api.copy(from.contractId, opts));
    } catch (e) {
      onError?.(e);
    } finally {
      setBusy(false);
    }
  };
  // 현장 한 줄 (아파트 동·호)
  const site = (r) => [r.aptName, r.dong && `${r.dong}동`, r.ho && `${r.ho}호`].filter(Boolean).join(' ');
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="dwg-source-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-top-bar">
          <h3>&gt; 도면 불러오기</h3>
          <button type="button" className="modal-close-x" onClick={onClose}>
            &times;
          </button>
        </div>
        {types.length > 0 && (
          <>
            <div className="bold-text">🏢 {typeInfo.aptName} 타입 기본 도면</div>
            <ul className="dwg-source-list">
              {types.map((t) => (
                <li key={`t${t.id}`} className={from?.typeId === t.id ? 'on' : ''}>
                  <button type="button" onClick={() => chooseType(t)}>
                    <b>{t.name}타입</b> {t.id === typeInfo.matchTypeId && <span className="dwg-same-type">(이 계약 타입)</span>}{' '}
                    <span className="sub-text">
                      {t.area && `${t.area} · `}도면 {t.plans.length}장
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {api.sources && <div className="bold-text">📂 같은 아파트 다른 계약 도면</div>}
        {api.sources && (
        <form
          className="inline-fields"
          onSubmit={(e) => {
            e.preventDefault();
            find(q);
          }}
        >
          <input className="input-text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="다른 아파트 이름으로 찾기 (비우면 이 계약과 같은 아파트)" />
          <button type="submit" className="btn-dark-sm">찾기</button>
        </form>
        )}
        {!api.sources ? null : !rows ? (
          <p className="sub-text">찾는 중...</p>
        ) : !rows.length ? (
          <p className="no-data">도면이 있는 같은 아파트 계약이 없습니다. 아파트 이름으로 찾아 보세요.</p>
        ) : (
          <ul className="dwg-source-list">
            {rows.map((r) => (
              <li key={r.contractId} className={from?.contractId === r.contractId ? 'on' : ''}>
                <button type="button" onClick={() => choose(r)}>
                  {r.spec && <span className="dwg-spec-on">★ 스펙 </span>}
                  <b>{site(r)}</b> {r.aptType && <span className={r.sameType ? 'dwg-same-type' : 'sub-text'}>{r.aptType}타입{r.sameType ? ' (같은 타입)' : ''}</span>}{' '}
                  <span className="sub-text">
                    {r.customerName} · {r.contractDate} · 도면 {r.drawings.length}장
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {from && (
          <div className="dwg-source-pick">
            <div className="dwg-source-drawings">
              {from.drawings.map((d) => {
                const img = preview?.find((x) => x.id === d.id)?.image;
                return (
                  <label key={d.id} className={picked.has(d.id) ? 'on' : ''}>
                    <input
                      type="checkbox"
                      checked={picked.has(d.id)}
                      onChange={(e) => {
                        const s = new Set(picked);
                        if (e.target.checked) s.add(d.id);
                        else s.delete(d.id);
                        setPicked(s);
                      }}
                    />
                    {img ? <img src={img} alt={d.name} /> : <span className="dwg-source-noimg">{preview ? '' : '…'}</span>}
                    <span>
                      {d.spec ? '★ ' : ''}
                      {d.name} <span className="sub-text">아이콘 {d.icons}</span>
                    </span>
                  </label>
                );
              })}
            </div>
            <label className="sub-text">
              <input type="checkbox" checked={withIcons} onChange={(e) => setWithIcons(e.target.checked)} /> 아이콘도 함께 (같은 이름 품목이면 제품 연결도 이어짐 — 끄면 그림·도형만)
            </label>
            <div className="modal-actions">
              <button type="button" className="btn-dark-lg sm" disabled={!picked.size || busy} onClick={copy}>
                {busy ? '불러오는 중...' : `도면 ${picked.size}장 불러오기`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// PDF·PPT 에서 도면으로 쓸 페이지 고르기 (추가: 여러 장 → 공간마다 도면, 바꾸기: 1장)
function PageChooser({ chooser, setChooser, onDone }) {
  const [urls] = useState(() => chooser.pages.map((p) => URL.createObjectURL(p.file)));
  // 창을 닫으면 미리보기 그림 주소 정리
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  const multi = chooser.mode === 'add';
  // 페이지 고르기·풀기 (바꾸기는 1장만)
  const toggle = (i) => setChooser({ ...chooser, picked: chooser.picked.map((v, j) => (multi ? (j === i ? !v : v) : j === i)) });
  const n = chooser.picked.filter(Boolean).length;
  return (
    <div className="dwg-chooser">
      <div className="bold-text">{multi ? '도면으로 쓸 페이지를 고르세요 (여러 장 고르면 한 장씩 도면이 됩니다)' : '바꿀 그림을 고르세요'}</div>
      <div className="dwg-chooser-grid">
        {chooser.pages.map((p, i) => (
          <button key={i} type="button" className={chooser.picked[i] ? 'picked' : ''} onClick={() => toggle(i)}>
            <img src={urls[i]} alt={p.label} />
            <span>{chooser.picked[i] ? '✔ ' : ''}{p.label}</span>
          </button>
        ))}
      </div>
      <div className="inline-fields">
        <button type="button" className="btn-dark-sm" onClick={onDone} disabled={!n}>
          {multi ? `${n}장 도면으로 추가` : '이 그림으로 바꾸기'}
        </button>
        <button type="button" className="btn-link" onClick={() => setChooser(null)}>취소</button>
      </div>
    </div>
  );
}

// 도형·선·글자 그리기 (도면 그림 위 SVG) — 좌표는 도면 그림 크기(w×h) 기준이라 확대해도 비율 그대로
//   치수선(dim): 양 끝 짧은 세로 눈금 + 가운데 길이 글자 (k: 축척 — 없으면 shapes 안의 치수선으로 계산)
//   corners: 사각형·원은 네 모서리 손잡이 (기능 drawingDirect) / onContext(e, id): 오른쪽 클릭 메뉴
//   onEditText(shape): 글자를 두 번 누르면 도면 위에서 바로 고치기 (기능 drawingDirect)
function ShapeLayer({ w, h, shapes, sel, multi = [], canEdit, onDown, locked = false, k, corners = false, onContext, onEditText }) {
  if (!shapes.length) return null;
  const kk = k === undefined ? mmPerPx(shapes, w, h) : k;
  // % 좌표 → 그림 픽셀
  const X = (v) => (v * w) / 100;
  const Y = (v) => (v * h) / 100;
  const sw = (s) => Math.max(1, w * 0.001 * s.size); // 선 굵기
  const handle = Math.max(4, w * 0.006);
  return (
    <svg className="dwg-shapes" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      <defs>
        {SHAPE_COLORS.map((c) => (
          <marker key={c} id={`dwg-arrow-${c.slice(1)}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill={c} />
          </marker>
        ))}
      </defs>
      {shapes.map((s) => {
        const on = (s.id === sel || multi.includes(s.id)) && canEdit;
        const common = { stroke: s.color, strokeWidth: sw(s), fill: s.fill ? s.color : 'none', fillOpacity: s.fill ? 0.15 : undefined };
        const ev = canEdit ? { onPointerDown: (e) => onDown(e, s), ...(onContext ? { onContextMenu: (e) => onContext(e, s.id) } : {}), ...(onEditText && s.kind === 'text' ? { onDoubleClick: () => onEditText(s) } : {}) } : {};
        const x1 = Math.min(s.x, s.x2), y1 = Math.min(s.y, s.y2);
        let el;
        if (s.kind === 'rect') el = <rect x={X(x1)} y={Y(y1)} width={X(Math.abs(s.x2 - s.x))} height={Y(Math.abs(s.y2 - s.y))} {...common} />;
        else if (s.kind === 'ellipse') el = <ellipse cx={X((s.x + s.x2) / 2)} cy={Y((s.y + s.y2) / 2)} rx={X(Math.abs(s.x2 - s.x) / 2)} ry={Y(Math.abs(s.y2 - s.y) / 2)} {...common} />;
        else if (s.kind === 'dim') {
          // 치수선: 선 + 양 끝 눈금(선에 수직) + 가운데 길이
          const ax = X(s.x), ay = Y(s.y), bx = X(s.x2), by = Y(s.y2);
          const len = Math.hypot(bx - ax, by - ay) || 1;
          const nx = (-(by - ay) / len) * w * 0.008, ny = ((bx - ax) / len) * w * 0.008;
          const fs = w * 0.004 * s.size + 8;
          el = (
            <g>
              <line x1={ax} y1={ay} x2={bx} y2={by} stroke={s.color} strokeWidth={sw(s)} />
              <line x1={ax - nx} y1={ay - ny} x2={ax + nx} y2={ay + ny} stroke={s.color} strokeWidth={sw(s)} />
              <line x1={bx - nx} y1={by - ny} x2={bx + nx} y2={by + ny} stroke={s.color} strokeWidth={sw(s)} />
              <text x={(ax + bx) / 2} y={(ay + by) / 2 - fs * 0.7} fill={s.color} fontSize={fs} fontWeight="700" textAnchor="middle" dominantBaseline="middle" stroke="#fff" strokeWidth={fs * 0.25} paintOrder="stroke">
                {dimLabel(s, kk, w, h)}
                {Number(s.text) > 0 ? ' ✓' : ''}
              </text>
            </g>
          );
        } else if (s.kind === 'line' || s.kind === 'arrow')
          el = <line x1={X(s.x)} y1={Y(s.y)} x2={X(s.x2)} y2={Y(s.y2)} stroke={s.color} strokeWidth={sw(s)} strokeLinecap="round" markerEnd={s.kind === 'arrow' ? `url(#dwg-arrow-${s.color.slice(1)})` : undefined} />;
        else
          el = (
            <text x={X(s.x)} y={Y(s.y)} fill={s.color} fontSize={w * 0.006 * s.size + 6} fontWeight="700" dominantBaseline="middle" stroke="#fff" strokeWidth={w * 0.0015 * s.size} paintOrder="stroke">
              {s.text}
            </text>
          );
        // 잡기 쉬운 넓은 투명 테두리 (도형 안쪽은 비워 둠 — 아래 아이콘·도면을 누를 수 있게)
        const hitW = Math.max(sw(s) * 3, w * 0.008);
        let hit = null;
        if (canEdit) {
          if (s.kind === 'rect') hit = <rect x={X(x1)} y={Y(y1)} width={X(Math.abs(s.x2 - s.x))} height={Y(Math.abs(s.y2 - s.y))} fill="none" stroke="transparent" strokeWidth={hitW} />;
          else if (s.kind === 'ellipse') hit = <ellipse cx={X((s.x + s.x2) / 2)} cy={Y((s.y + s.y2) / 2)} rx={X(Math.abs(s.x2 - s.x) / 2)} ry={Y(Math.abs(s.y2 - s.y) / 2)} fill="none" stroke="transparent" strokeWidth={hitW} />;
          else if (s.kind !== 'text') hit = <line x1={X(s.x)} y1={Y(s.y)} x2={X(s.x2)} y2={Y(s.y2)} stroke="transparent" strokeWidth={hitW} />;
        }
        return (
          <g key={s.id} className={`dwg-shape ${on ? 'on' : ''} ${locked && s.lock ? 'locked' : ''}`} {...ev}>
            {el}
            {hit}
            {on && s.kind !== 'text' && !(locked && s.lock) && (
              <>
                <circle className="dwg-handle" cx={X(s.x)} cy={Y(s.y)} r={handle} onPointerDown={(e) => onDown(e, s, 1)} />
                <circle className="dwg-handle" cx={X(s.x2)} cy={Y(s.y2)} r={handle} onPointerDown={(e) => onDown(e, s, 2)} />
                {corners && (s.kind === 'rect' || s.kind === 'ellipse') && (
                  <>
                    <circle className="dwg-handle" cx={X(s.x2)} cy={Y(s.y)} r={handle} onPointerDown={(e) => onDown(e, s, 3)} />
                    <circle className="dwg-handle" cx={X(s.x)} cy={Y(s.y2)} r={handle} onPointerDown={(e) => onDown(e, s, 4)} />
                  </>
                )}
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// 보기 전용 도면 한 장 (계약서 안·인쇄용) — 화면 폭에 맞춰 그림 + 도형·글자 + 아이콘 + 범례
export function DrawingView({ drawing: d, lines = [] }) {
  const icons = d.icons || [];
  const byType = TYPES.map((t) => [t, icons.filter((ic) => ic.type === t).length]).filter(([, n]) => n);
  const byLine = lines.map((l, i) => ({ l, n: icons.filter((ic) => ic.line === i).length })).filter((x) => x.n);
  return (
    <div className="dwg-view">
      <div className="dwg-board dwg-board-view">
        <img src={d.image} alt={d.name} draggable={false} />
        <ShapeLayer w={d.w || 1000} h={d.h || 700} shapes={d.shapes || []} sel={null} canEdit={false} onDown={() => {}} />
        {icons.map((ic) => (
          <DrawingIcon key={ic.id} type={ic.type} iconKey={iconKeyOf(lines[ic.line])} rot={ic.rot} scale={ic.scale} title={[ICONS[ic.type]?.label, lineLabel(lines, ic.line)].filter(Boolean).join(' · ')} style={{ left: `${ic.x}%`, top: `${ic.y}%`, pointerEvents: 'none', ...colorStyle(lineColor(lines, ic.line)) }} />
        ))}
      </div>
      {(byType.length > 0 || byLine.length > 0) && (
        <div className="dwg-legend">
          {byType.length > 0 && (
            <div>
              <b>범례</b>{' '}
              {byType.map(([t, n]) => (
                <span key={t} className="dwg-legend-item">
                  <DrawingIcon type={t} style={{ position: 'static', transform: 'none', pointerEvents: 'none' }} /> {ICONS[t].label} {n}개
                </span>
              ))}
            </div>
          )}
          {byLine.length > 0 && (
            <div className="dwg-legend-lines">
              <b>제품</b>
              {byLine.map(({ l, n }, i) => (
                <span key={i} className="dwg-legend-item">{l.name} {n}개</span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
