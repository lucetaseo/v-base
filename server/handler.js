// ============================================================
// 서버 요청 처리 (POST /api/rpc)
//
// 화면이 { service, method, args } 를 보내면, 브라우저 데모 모드와 똑같은
// 업무 코드(frontend/src/api/services.js)를 서버에서 실행합니다.
//   1) 쿠키로 로그인 사용자 확인 → 그 업체의 데이터만 PostgreSQL 에서 읽음
//   2) 업무 코드 실행 (권한 검사 포함)
//   3) 업무 코드가 저장(saveDb)한 변경분만 DB 에 반영, 오류면 되돌림(롤백)
// 쓰기 요청은 DB 잠금으로 한 번에 하나씩 처리해 동시 수정 충돌을 막습니다.
// ============================================================

import { AsyncLocalStorage } from 'node:async_hooks';
import * as services from '../frontend/src/api/services.js';
import { setRuntimeAdapter } from '../frontend/src/api/runtime.js';
import { ApiError } from '../frontend/src/api/core.js';
import { bizgoConfigured, listSenders, sendAlimtalk, inquiryReport } from './bizgo.js';
import { getPool, loadSnapshot, persistChanges, saveAuditLog, resolveCompanyId, contractByEsignToken, contractIdsByEsignToken, companyIdForCustomer, fingerprint, touchedSlim } from './pg.js';
import { AUDIT_KEEP_DAYS, buildAuditEntry, skipAudit, undoSnapshot } from '../frontend/src/api/audit.js';
import { hashPassword, verifyPassword } from './password.js';
import { bootstrap } from './bootstrap.js';
import { turnOnOnce } from './featureOnce.js';
import { hasFeature } from '../frontend/src/constants.js';
import { CANNED_SLOT } from '../frontend/src/api/canned.js';
import { BACKUP_PHOTO_KINDS } from '../frontend/src/api/backup.js';
import { DRAWING_INFO_SLOT, ICON_IMAGE_SLOT } from '../frontend/src/api/drawingInfo.js';
import { ocrConfigured, readContract } from './ocr.js';
import { driveGateway, handleCallback as handleDriveCallback, runDue as runDriveDue } from './drive.js';
import { createUploadUrl, photoStoreConfigured, removeObjects, signDownloads, signPhotosIn } from './photoStore.js';
import { COOKIE_NAME, decodeSession, encodeSession, parseCookies, sessionCookie } from './session.js';
import { APP_HEADER, CO_HEADER, DEVICE_HEADER, appOf, mergeSession, viewSession } from '../frontend/src/api/sessionSlots.js';

const store = new AsyncLocalStorage();
// 깊은 복사
const clone = (v) => JSON.parse(JSON.stringify(v));

// 업무 코드가 쓰는 저장/세션/암호화 기능을 서버용으로 연결
setRuntimeAdapter({
  async loadDb() {
    // 요청 하나 안에서는 같은 기준 데이터(마지막 저장 시점)의 사본을 돌려줌
    //   읽기 전용 요청은 저장하지 않으므로 사본 없이 그대로 (계약 수천 건 복사 비용 절약)
    const ctx = store.getStore();
    return ctx.readOnly ? ctx.committed : clone(ctx.committed);
  },
  saveDb(db) {
    store.getStore().committed = clone(db);
  },
  hashPassword,
  verifyPassword,
  getSession: () => store.getStore().session,
  // 지금 화면(일반 / 기사모바일)의 로그인 칸만 바꾸고 다른 칸은 그대로 (sessionSlots.js)
  setSession(data) {
    const ctx = store.getStore();
    writeSession(ctx, mergeSession(ctx.fullSession, ctx.app, data, ctx.co));
  },
  clearSession() {
    const ctx = store.getStore();
    writeSession(ctx, mergeSession(ctx.fullSession, ctx.app, null, ctx.co));
  },
  publicBaseUrl: () => store.getStore().baseUrl,
  requestCompany: () => store.getStore().co || '',
  clientInfo: () => ({ userAgent: store.getStore().userAgent, ip: store.getStore().ip }),
  async resetDemoData() {
    throw new ApiError('서버 모드에서는 데이터 초기화를 할 수 없습니다.', 'FORBIDDEN');
  },
  // 비즈고 알림톡 (API Key 는 서버 환경변수에만)
  alimtalk: { configured: bizgoConfigured, listSenders, sendAlimtalk, inquiryReport },
  // 회사 자료 파일 저장소 (사진 저장소와 같은 Supabase Storage) — 시험(FILE_STORE_FAKE=1)은 가짜 주소
  files:
    process.env.FILE_STORE_FAKE === '1'
      ? { configured: () => true, uploadUrl: async (p) => `fake://upload/${p}`, downloadUrls: async (items) => Object.fromEntries(items.map((x) => [x.path, `fake://download/${x.path}`])), remove: async () => {} }
      : { configured: photoStoreConfigured, uploadUrl: createUploadUrl, downloadUrls: signDownloads, remove: removeObjects },
  // 계약서 스캔 (ANTHROPIC_API_KEY 는 서버 환경변수에만) — 시험(OCR_FAKE=1)은 가짜 값
  ocr: { configured: ocrConfigured, readContract },
  // 사진 드라이브 백업 (구글·원드라이브 — 연결 열쇠는 drive_links 표에 암호화)
  drive: driveGateway,
});

// 호출 가능한 서비스/함수 목록 (그 외는 거부)
const SERVICES = {
  auth: services.auth,
  companies: services.companies,
  users: services.users,
  auditLogs: services.auditLogs,
  engineers: services.engineers,
  teams: services.teams,
  callLogs: services.callLogs,
  purchases: services.purchases,
  stocks: services.stocks,
  products: services.products,
  apartments: services.apartments,
  customers: services.customers,
  contracts: services.contracts,
  esign: services.esign,
  notifications: services.notifications,
  reports: services.reports,
  schedules: services.schedules,
  engineerOffs: services.engineerOffs,
  engineerApp: services.engineerApp,
  scheduleSettings: services.scheduleSettings,
  fairs: services.fairs,
  imports: services.imports,
  customerApp: services.customerApp,
  companyFiles: services.companyFiles,
  photoArchive: services.photoArchive,
  photoDrive: services.photoDrive,
  backup: services.backup,
  materials: services.materials,
  specialMaterials: services.specialMaterials,
  settlements: services.settlements,
  canned: services.canned,
  drawingInfo: services.drawingInfo,
  todayBoard: services.todayBoard,
};
const BLOCKED = new Set(['auth.resetDemoData']);

// 읽기 전용 호출 (DB 잠금 불필요)
const READ_ONLY = new Set([
  'auth.me',
  'auth.inviteInfo',
  'companies.list',
  'users.list',
  'users.staffOptions',
  'engineers.list',
  'teams.list',
  'products.list',
  'apartments.list',
  'callLogs.list',
  'purchases.list',
  'stocks.list',
  'stocks.shortage',
  'stocks.vendors',
  'customers.list',
  'customers.findByPhone',
  'contracts.list',
  'contracts.listWithHidden',
  'contracts.listCached',
  'contracts.get',
  'contracts.group',
  'contracts.signBundle',
  'contracts.paperPhotos',
  'contracts.scanStatus',
  'contracts.scanPaper', // AI 가 읽는 동안(수십 초) 저장 잠금을 잡지 않게 (DB 는 안 바꿈)
  'contracts.asPhotos',
  'contracts.stepPhotos',
  'contracts.drawings',
  'contracts.taxRequests',
  'materials.list',
  'materials.count',
  'materials.drawingItems',
  'materials.stockItems',
  'materials.stockBoard', // 남은 자재 창 (기능 materialStockView)
  'engineerApp.drawingMaterialItems',
  'specialMaterials.calendar',
  'settlements.list',
  'canned.list',
  'canned.images',
  'drawingInfo.list',
  'drawingInfo.photo',
  'drawingInfo.icons',
  'customerApp.drawingInfoPhoto',
  'contracts.drawingSources',
  'contracts.typePlans',
  'apartments.planImages',
  'settlements.photos',
  'settlements.ofContract',
  'engineerApp.linePhotos',
  'engineerApp.lineWork',
  'engineerApp.mySettlements',
  'engineerApp.materialRequests',
  'contracts.taxPhoto',
  'products.photo',
  'contracts.customerDocs',
  'customerApp.documents',
  'customerApp.drawings',
  'esign.getByToken',
  'esign.drawings',
  'customerApp.login',
  'customerApp.linkLogin',
  'customerApp.me',
  'customerApp.logout',
  'notifications.history',
  'notifications.gatewayStatus', // 비즈고 응답을 기다리는 동안 저장 잠금을 잡지 않게 (DB 는 안 바꿈)
  'notifications.testSend',
  'notifications.testResult',
  'companies.termsSettings',
  'auditLogs.list',
  'reports.contracts',
  'reports.settleCosts',
  'reports.engineers',
  'schedules.list',
  'engineerOffs.list',
  'engineerApp.mySchedules',
  'engineerApp.myOffs',
  'engineerApp.contract',
  'engineerApp.paperPhotos',
  'engineerApp.myAs',
  'companyFiles.list',
  'photoArchive.summary',
  // 사진 드라이브 백업: 업무 자료(db)는 바꾸지 않고 drive_links 표만 (오래 걸리는 step 이 다른 저장을 막지 않게 잠금 없이)
  'photoDrive.status',
  'photoDrive.connect',
  'photoDrive.disconnect',
  'photoDrive.start',
  'photoDrive.step',
  'photoDrive.retry',
  'photoDrive.cancel',
  'photoDrive.cleanSummary', // 서버에서 정리할 대상 (계약은 가볍게 — SLIM_CALLS)
  'backup.info',
  'backup.part',
  'backup.photoList', // 설명용 사진 (기능 dataExportPhotos)
  'backup.photos',
  'schedules.overlaps', // 시간 겹침 확인 (기능 overlapWarn)
  'contracts.signSnapshots', // 서명 당시 계약서 (기능 signSnapshot)
  'engineerApp.drawingLines', // 기사 도면 제품 설명 (기능 fieldProduct)
  'engineerApp.scheduleNotices', // 새 일정·바뀐 일정 (기능 scheduleNotice)
  'contracts.workConfirmSign', // 시공 확인 서명 그림 (기능 workConfirm)
  'photoArchive.photos',
  'engineerApp.colleagues',
  'engineerApp.asPhotos',
  'engineerApp.stepPhotos',
  'engineerApp.drawings', // 기사 도면 보기 (기능 drawingField)
  'contracts.receipt',
  'companies.publicInfo',
  'companies.toolHtml',
  'companies.drawingPresets', // 도면 자주 쓰는 배치 (기능 drawingPresets)
  'scheduleSettings.get',
  'fairs.list',
  'engineerApp.myFairs',
  'todayBoard.board', // 오늘 할 일 (기능 todayBoard)
  'todayBoard.notices', // 시공 전날 안내 (기능 dayBefore)
]);

// 트래픽 절약: 자주 불리는 가벼운 요청은 필요한 업체 표만 읽음 (나머지는 계약 등 전체)
//   여기 적은 함수가 다른 표를 쓰게 바뀌면 목록도 함께 고쳐야 합니다.
// 운영자가 특정 업체(args[0])의 자료를 읽고 쓰는 요청
const SUPER_COMPANY_CALLS = new Set(['contracts.sampleAdd', 'contracts.sampleClear']);
// 수정 로그를 남기지 않는 요청 (시연용 샘플)

const LIGHT_TABLES = {
  'schedules.overlaps': ['contracts', 'teams'],
  'backup.photoList': ['products', 'apartments'],
  'backup.photos': [],
  'photoDrive.status': [],
  'photoDrive.connect': [],
  'photoDrive.disconnect': [],
  'photoDrive.start': [],
  'photoDrive.step': [],
  'photoDrive.retry': [],
  'photoDrive.cancel': [],
  'auth.me': [],
  'auth.login': [],
  'auth.inviteInfo': [], // 초대 링크 (기능 easyLogin): 로그인 전이라 계정 표만
  'auth.acceptInvite': [],
  'auth.logout': [],
  'auth.changePassword': [],
  'companies.publicInfo': [],
  'users.staffOptions': [],
  'engineers.list': [],
  'teams.list': ['teams'],
  'teams.addLightingTeams': ['teams'],
  'contracts.scanStatus': [],
  'contracts.scanPaper': [],
  'products.list': ['products'],
  'products.photo': ['products'],
  'products.setPhoto': ['products'],
  'products.setIcons': ['products'],
  'imports.products': ['products'],
  'callLogs.list': ['callLogs'],
  'purchases.list': ['purchases'],
  'purchases.save': ['purchases', 'stocks'], // 재고 입고 연결
  'purchases.remove': ['purchases', 'stocks'],
  'stocks.list': ['stocks'],
  'stocks.saveItem': ['stocks', 'products'], // 연결 상품 확인 (기능 stockShortage)
  'stocks.removeItem': ['stocks'],
  'stocks.addMove': ['stocks'],
  'stocks.vendors': [], // 자재 거래처: 업체 표만 (기능 vendorContact)
  'stocks.saveVendors': ['stocks'], // 지운 거래처를 품목에서도 뺌
  'stocks.setOrdered': ['stocks'], // 주문함 표시 (기능 stockOrder)
  'stocks.removeMove': ['stocks'],
  'callLogs.save': ['callLogs'],
  'callLogs.remove': ['callLogs'],
  'apartments.list': ['apartments'],
  'apartments.importMany': ['apartments'],
  'apartments.saveTypes': ['apartments'], // 타입별 기본 도면: 아파트 표 + 그 아파트 도면 그림만
  'apartments.addPlan': ['apartments'],
  'apartments.renamePlan': ['apartments'],
  'apartments.removePlan': ['apartments'],
  'apartments.planImages': ['apartments'],
  'scheduleSettings.get': [],
  'fairs.list': [], // 박람회 일정: 업체 표만 (계약은 읽지 않음)
  'fairs.save': [],
  'fairs.remove': [],
  'engineerApp.myFairs': [],
  'engineerApp.colleagues': [], // 기사 목록만
  'companyFiles.list': [], // 회사 자료: 업체 정보만
  'canned.list': [], // 상담 문구: 업체 정보만 (그림은 canned.images 로 따로)
  'drawingInfo.list': [], // 도면 아이콘 정보: 업체 정보만 (사진은 drawingInfo.photo 로 따로)
  'drawingInfo.save': [],
  'canned.save': [],
  'companyFiles.add': [],
  'companyFiles.confirm': [],
  'companyFiles.remove': [],
  'notifications.gatewayStatus': [],
  'notifications.testSend': [],
  'notifications.testResult': [],
  'notifications.saveAlimtalkSettings': [],
  'companies.termsSettings': [], // 계약조건: 업체 표만
  'auditLogs.list': [], // 수정 로그: 로그 표만 (scope.auditLogs)
  'todayBoard.saveText': [], // 시공 전날 안내 글: 업체 표만
  'companies.saveQuickLinks': [], // 업체 표만 바꿈
  'companies.saveWarranty': ['products'], // AS 보증기간 (기능 asWarranty)
  'companies.toolUpload': [], // 사내 도구 HTML (기능 toolEmbed)
  'companies.toolHtml': [],
  'companies.drawingPresets': [], // 도면 자주 쓰는 배치: 업체 표만
  'companies.saveDrawingPreset': [],
  'companies.removeDrawingPreset': [],
  'companies.saveContractTerms': [], // 업체 표만 바꿈 (운영자가 전체 업체 계약까지 읽지 않게)
};

// 입금 영수증 사진을 읽거나 바꾸는 요청 (첫 인자 = 계약 번호)
const RECEIPT_CALLS = new Set(['contracts.receipt', 'contracts.addPayment', 'contracts.updatePayment', 'contracts.removePayment', 'contracts.update', 'contracts.paymentPhotos', 'contracts.paperPhotos', 'contracts.setPaperPhotos', 'contracts.asPhotos', 'contracts.setAs', 'contracts.addAsPhotos', 'contracts.stepPhotos', 'contracts.addStepPhotos', 'contracts.removeStepPhoto', 'contracts.updateStepPhoto', 'contracts.drawings', 'contracts.saveDrawing', 'contracts.removeDrawing', 'engineerApp.paperPhotos', 'engineerApp.asPhotos', 'engineerApp.stepPhotos', 'engineerApp.drawings', 'engineerApp.addStepPhotos', 'engineerApp.removeStepPhoto', 'engineerApp.updateStepPhoto', 'photoArchive.photos', 'photoArchive.purge', 'photoDrive.clean', 'contracts.taxPhoto', 'contracts.signSnapshots', 'contracts.workConfirmSign', 'contracts.clearWorkConfirm', 'engineerApp.confirmWork', 'engineerApp.addLinePhotos', 'engineerApp.linePhotos', 'engineerApp.removeLinePhoto', 'settlements.photos']);

// 상품 사진(제품 사진)을 읽거나 바꾸는 요청
const APT_PLAN_CALLS = new Set(['apartments.saveTypes', 'apartments.addPlan', 'apartments.renamePlan', 'apartments.removePlan', 'apartments.planImages', 'apartments.remove']);
const PRODUCT_PHOTO_CALLS = new Set(['products.photo', 'products.setPhoto', 'products.remove']);
// 상담 문구 그림 (기능 cannedMessages): 그림 자리(CANNED_SLOT)의 그림만 읽음
const CANNED_IMAGE_CALLS = new Set(['canned.images', 'canned.addImage', 'canned.removeImage', 'canned.remove']);
// 도면 아이콘 예시 사진 (기능 drawingInfo): 사진 자리(DRAWING_INFO_SLOT)의 사진만 읽음
const DRAWING_INFO_PHOTO_CALLS = new Set(['drawingInfo.photo', 'drawingInfo.setPhoto']);

// 계약 목록·통계: 저장하지 않는 요청이라 계약의 긴 글·변경이력 없이 읽어도 됨
const SLIM_CALLS = new Set(['schedules.overlaps', 'engineerApp.scheduleNotices', 'contracts.list', 'contracts.listWithHidden', 'contracts.listCached', 'reports.contracts', 'reports.engineers', 'engineerApp.myAs', 'photoArchive.summary', 'photoDrive.cleanSummary', 'todayBoard.notices', 'materials.stockBoard']);

// 계약 하나(또는 고른 몇 건)를 보거나 고치는 요청: 그 계약만 전체로 읽고 나머지 계약은 긴 글·변경이력 없이 (트래픽·속도)
//   다른 계약까지 고치게 되면 자동으로 전체를 다시 읽어 처음부터 처리 (touchedSlim) — 결과는 예전과 같음
//   첫 인자 = 계약 번호(또는 번호 목록). contracts.create 는 모두 가볍게 (새 계약만 전체)
const FOCUS_CALLS = new Set([
  'contracts.get',
  'contracts.signSnapshots',
  'contracts.workConfirmSign',
  'contracts.clearWorkConfirm',
  'engineerApp.confirmWork',
  'engineerApp.ackSchedules',
  'contracts.confirmDrawing',
  'contracts.customerDocs',
  'contracts.setCustomerDocs',
  'contracts.confirmFile',
  'contracts.removeFile',
  'contracts.create',
  'contracts.update',
  'contracts.updateSchedule',
  'contracts.setScheduleMemo',
  'contracts.setTaxDone',
  'settlements.confirm',
  'settlements.cancel',
  'settlements.checkInvoice',
  'settlements.editLine',
  'settlements.ofContract',
  'contracts.setAs',
  'contracts.moveToTrash',
  'contracts.restore',
  'contracts.setDiscount',
  'contracts.paperPhotos',
  'contracts.setPaperPhotos',
  'contracts.receipt',
  'contracts.addPayment',
  'contracts.updatePayment',
  'contracts.paymentPhotos',
  'contracts.removePayment',
  'contracts.addNote',
  'contracts.asPhotos',
  'contracts.addAsPhotos',
  'contracts.stepPhotos',
  'contracts.addStepPhotos',
  'contracts.removeStepPhoto',
  'contracts.updateStepPhoto',
  'contracts.setReview',
  'todayBoard.markSent',
  'contracts.drawings',
  'contracts.saveDrawing',
  'contracts.removeDrawing',
]);
// 이 요청이 다루는 계약 번호들 (필요한 계약만 읽기용)
const focusOf = (name, args) => (name === 'contracts.create' ? [] : [].concat(args[0]).map(Number).filter((x) => Number.isSafeInteger(x)));

const STATUS = { UNAUTHORIZED: 401, FORBIDDEN: 403, NOT_FOUND: 404 };
// 저장 줄 서기(잠금) 최대 대기 — 기본 15초 (시험에서만 짧게: DB_LOCK_TIMEOUT=1s)
const LOCK_TIMEOUT = () => (/^\d{1,5}(ms|s)$/.test(String(process.env.DB_LOCK_TIMEOUT || '')) ? process.env.DB_LOCK_TIMEOUT : '15s');

// 서버 인스턴스마다 첫 요청 때 한 번 DB 준비 (표 생성 / 최초 운영자 계정)
let ready = null;
// 첫 요청 때 한 번: 표 만들기·운영자 계정
function ensureReady() {
  if (!ready) {
    ready = (async () => {
      const client = await getPool().connect();
      try {
        await bootstrap(client, { log: (m) => console.log(`[bootstrap] ${m}`) });
        // 아르떼 예전 기능 한 번 켜기 — 실패해도 서비스는 그대로 (다음 서버 시작 때 다시)
        await turnOnOnce(client, (m) => console.log(`[features] ${m}`)).catch((e) => console.error('[features] 실패:', e.message));
      } finally {
        client.release();
      }
    })().catch((e) => {
      ready = null; // 다음 요청에서 다시 시도
      throw e;
    });
  }
  return ready;
}

// 수정 로그 한 줄 저장 (실패해도 본 저장은 그대로 — SAVEPOINT 로 분리)
async function writeAuditLog(client, { name, args, session, db, scope, changes }) {
  let actor;
  if (session?.userId) {
    const u = db.users.find((x) => x.id === session.userId);
    actor = { id: session.userId, kind: 'user', name: u?.name || '', loginId: u?.loginId || '', role: u?.role || '' };
  } else if (session?.engineerId) {
    const e = db.engineers.find((x) => x.id === session.engineerId);
    actor = { id: session.engineerId, kind: 'engineer', name: e?.name || '', loginId: e?.loginId || '', role: 'ENGINEER' };
  } else {
    actor = { id: null, kind: 'customer', name: '고객', loginId: '', role: 'CUSTOMER' };
  }
  const entry = buildAuditEntry({ action: name, actor, changes, db });
  if (!entry) return;
  // 되돌리기용: 바뀐 행의 이전·이후 전체 (화면 목록에는 보내지 않음)
  const undo = undoSnapshot(name, changes);
  if (undo) entry.undo = undo;
  if (name === 'auditLogs.undo') entry.undoOf = Number(args[0]);
  const first = changes[0];
  const row = first.after || (typeof first.before === 'string' ? JSON.parse(first.before) : first.before) || {};
  const companyId = scope.companyId ?? (first.table === 'companies' ? row.id : row.companyId) ?? null;
  await client.query('SAVEPOINT audit_log');
  try {
    await saveAuditLog(client, companyId, entry, AUDIT_KEEP_DAYS);
    await client.query('RELEASE SAVEPOINT audit_log');
  } catch (e) {
    await client.query('ROLLBACK TO SAVEPOINT audit_log').catch(() => {});
    console.error('[수정 로그] 저장 실패:', e.message);
  }
}

// 로그인 상태 바꾸기 + 쿠키 만들기
function writeSession(ctx, full) {
  ctx.fullSession = full;
  ctx.session = viewSession(full, ctx.app, ctx.co);
  ctx.setCookie = sessionCookie(full ? encodeSession(full) : '', { secure: ctx.secure, browserOnly: ctx.pc });
}

// 로그인 만료 시: 직원·기사모바일·고객모바일 로그인이 한 쿠키에 같이 있으므로 실패한 쪽만 지움
function keepOtherLogin(ctx, service) {
  const full = ctx.fullSession || {};
  // 업체 주소별 로그인: 예전 쿠키(업체 칸 없음)를 다른 업체 화면에서 열었으면 쿠키는 건드리지 않음 (원래 업체 로그인 유지)
  if (ctx.co && !full.cos) return null;
  let keep;
  if (ctx.co) {
    const cos = { ...full.cos };
    const part = cos[ctx.co] || {};
    if (service === 'customerApp') {
      const { customer, ...rest } = part; // eslint-disable-line no-unused-vars
      cos[ctx.co] = rest;
    } else {
      cos[ctx.co] = mergeSession(part, ctx.app, null) || {};
      if (part.customer) cos[ctx.co].customer = part.customer;
    }
    if (!Object.keys(cos[ctx.co]).filter((k) => k !== 'exp').length) delete cos[ctx.co];
    const { cos: _old, ...top } = full; // eslint-disable-line no-unused-vars
    keep = Object.keys(cos).length ? { ...top, cos } : top;
  } else if (service === 'customerApp') {
    const { customer, ...rest } = full; // eslint-disable-line no-unused-vars
    keep = rest;
  } else {
    keep = mergeSession(full, ctx.app, null) || {}; // 지금 화면의 직원/상담실장/기사 로그인만 지움
    if (full.customer) keep.customer = full.customer; // 고객모바일 로그인은 그대로
  }
  const out = keep && Object.keys(keep).filter((k) => k !== 'exp').length ? keep : null;
  return sessionCookie(out ? encodeSession(out) : '', { secure: ctx.secure, browserOnly: ctx.pc });
}

// req: { body, headers }  → { status, headers, body }
// 쓰기 잠금 (advisory lock): 업체마다 따로 줄을 세워 다른 업체 저장을 기다리지 않게
//   업체 요청: 전체 잠금(공유) + 그 업체 잠금(단독)  /  운영자·로그인 전·업체 없는 요청·외부 발송: 전체 잠금(단독 = 예전처럼 한 줄)
const LOCK_NS_ALL = 7351;
const LOCK_NS_COMPANY = 7352;
// 외부 서비스(알림톡 등)를 부르는 호출: 다시 실행되면 안 되므로 항상 한 줄로 (번호 충돌로 다시 실행될 일이 없게)
const GLOBAL_WRITE_CALLS = new Set(['notifications.send', 'notifications.testSend']);
// 로그인 아이디는 모든 업체에서 겹치면 안 됨 → 직원·기사 계정을 만들고 바꾸는 요청(가져오기 포함)도 한 줄로
const GLOBAL_WRITE_SERVICES = new Set(['users', 'engineers', 'imports', 'companies', 'auth']);
class SeqConflict extends Error {
  constructor() {
    super('번호 충돌 — 다시 실행');
    this.code = 'SEQ_CONFLICT';
  }
}

const RETRY = Symbol('retry');

// 요청 처리: 번호 충돌(다른 업체와 같은 순간 새 자료를 만듦)이면 연결을 돌려준 뒤 처음부터 다시 (최대 3번)
export async function handleRpc(req) {
  for (let attempt = 0; ; attempt += 1) {
    const out = await handleRpcOnce(req, attempt);
    if (out !== RETRY) return out;
    await new Promise((r) => setTimeout(r, 20 + Math.random() * 80));
  }
}

// 요청 하나 처리: 로그인·잠금 → DB 읽기 → 업무 함수 실행 → 바뀐 것만 저장 → 수정로그
async function handleRpcOnce(req, attempt) {
  const { body, headers } = req;
  const { service, method, args = [] } = body || {};
  const name = `${service}.${method}`;
  const fn = SERVICES[service] && Object.prototype.hasOwnProperty.call(SERVICES[service], method) ? SERVICES[service][method] : null;
  if (typeof fn !== 'function' || BLOCKED.has(name) || !Array.isArray(args)) {
    return json(400, { error: { message: '알 수 없는 요청입니다.', code: 'BAD_REQUEST' } });
  }

  const cookies = parseCookies(headers.cookie || '');
  const proto = headers['x-forwarded-proto'] || (process.env.NODE_ENV === 'production' ? 'https' : 'http');
  const host = headers['x-forwarded-host'] || headers.host || 'localhost';
  const ctx = {
    co: /^[a-z0-9-]{2,30}$/.test(String(headers[CO_HEADER] || '')) ? String(headers[CO_HEADER]) : '', // 이 탭의 업체 주소 — 업체마다 로그인 따로
    pc: headers[DEVICE_HEADER] === 'pc', // PC: 창을 닫으면 로그인이 풀리는 쿠키
    app: appOf(headers[APP_HEADER]), // 화면 종류 — 상담실장(/t)·기사모바일(/m)은 일반 화면과 따로 로그인
    fullSession: decodeSession(cookies[COOKIE_NAME]),
    setCookie: null,
    secure: proto === 'https',
    baseUrl: process.env.PUBLIC_BASE_URL || `${proto}://${host}/`,
    userAgent: String(headers['user-agent'] || '').slice(0, 300),
    ip: String(headers['x-forwarded-for'] || '').split(',')[0].trim(),
    committed: null,
    readOnly: READ_ONLY.has(name),
  };
  ctx.session = viewSession(ctx.fullSession, ctx.app, ctx.co);

  const readOnlyCall = READ_ONLY.has(name);
  const startedAt = Date.now();
  try {
    await ensureReady();
  } catch (e) {
    console.error('[bootstrap] 실패:', e.message);
    return json(503, { error: { message: `서버 설정이 완료되지 않았습니다: ${e.message}`, code: 'SETUP' } });
  }
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    // 무엇이든 무한정 기다리지 않게: 잠금 대기 15초, 한 문장 45초, 트랜잭션 중 멈춤 60초 넘으면 오류로 끝냄
    //   (Vercel 함수 제한 60초 안에서 '불러오는 중...'이 끝없이 이어지지 않도록)
    await client.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT()}'; SET LOCAL statement_timeout = '45s'; SET LOCAL idle_in_transaction_session_timeout = '60s'`);

    // 필요한 업체 데이터 범위 결정
    let scope;
    if (service === 'esign') {
      const { companyId, contractId } = await contractByEsignToken(client, args[0]);
      scope = { companyId };
      if (name === 'esign.getByToken' && contractId) scope.signatureFor = contractId; // 서명 후 다시 열면 본인 서명 표시
      if (name === 'esign.sign') scope.receiptsFor = await contractIdsByEsignToken(client, args[0]); // 서명 당시 계약서를 남기려고 (기능 signSnapshot)
      if (name === 'esign.drawings') scope.receiptsFor = [...(await contractIdsByEsignToken(client, args[0])), ICON_IMAGE_SLOT]; // 계약서에 넣을 도면 그림
    } else if (service === 'customerApp') {
      scope = { companyId: await companyIdForCustomer(client, name, args, ctx.session) }; // 고객모바일
      if (name === 'customerApp.drawings') Object.assign(scope, { receiptsFor: [args[0], ICON_IMAGE_SLOT], productPhotos: true }); // 도면 그림 + 올린 아이콘 이미지 + 제품 사진
      if (name === 'customerApp.confirmWork') scope.receiptsFor = args[0]; // 시공 확인 서명 (기능 workConfirm)
      if (name === 'customerApp.documents') scope.receiptsFor = [args[0], ICON_IMAGE_SLOT]; // 내려받을 도면 그림
      if (name === 'customerApp.requestTax') scope.receiptsFor = args[0]; // 사업자등록증 사진 (한 장 — 새로 올리면 바꿈)
      if (name === 'customerApp.drawingInfoPhoto') scope.receiptsFor = [DRAWING_INFO_SLOT]; // 도면 아이콘 예시 사진 (기능 drawingInfo)
    } else {
      const who = await resolveCompanyId(client, ctx.session);
      scope = who.isSuper ? { allCompanies: true } : { companyId: who.companyId };
      if (who.isSuper && SUPER_COMPANY_CALLS.has(name)) scope = { companyId: Number(args[0]) || -1 }; // 운영자가 한 업체 자료를 다룸 (시연 샘플)
      if (LIGHT_TABLES[name]) scope.tables = LIGHT_TABLES[name];
      if (name === 'contracts.get' || name === 'contracts.signBundle') scope.signatureFor = args[0]; // 계약서 보기일 때만 서명 이미지 로드
      if (RECEIPT_CALLS.has(name)) scope.receiptsFor = args[0]; // 이 계약의 영수증 사진만 로드
      if (name === 'contracts.copyDrawings') scope.receiptsFor = [args[0], args[1]]; // 도면 불러오기: 이 계약 + 가져올 계약의 도면 그림
      if (APT_PLAN_CALLS.has(name)) scope.receiptsFor = [-Math.abs(Number(args[0]) || 0)]; // 아파트 타입 기본 도면 그림 (contractId = -아파트번호)
      if (name === 'contracts.copyTypePlans') scope.receiptsFor = [args[0], -Math.abs(Number(args[1]) || 0)]; // 이 계약 + 그 아파트 기본 도면
      if (name === 'contracts.saveAsTypePlan') scope.receiptsFor = args[0];
      if (name === 'engineerApp.drawingLines') scope.productPhotos = true;
      if (name === 'backup.photoList') scope.receiptKinds = { kinds: Object.keys(BACKUP_PHOTO_KINDS) };
      if (name === 'backup.photos') scope.receiptKinds = { kinds: Object.keys(BACKUP_PHOTO_KINDS), ids: [].concat(args[0] || []).map(Number).filter(Number.isSafeInteger).slice(0, 20) };
      if (PRODUCT_PHOTO_CALLS.has(name)) scope.productPhotos = true; // 상품 사진 (kind 'productPhoto')
      if (name === 'products.remove') scope.receiptsFor = [ICON_IMAGE_SLOT]; // 그 상품만의 아이콘 이미지도 함께 지움
      if (CANNED_IMAGE_CALLS.has(name)) Object.assign(scope, { receiptsFor: [CANNED_SLOT], tables: [] }); // 상담 문구 그림만
      if (DRAWING_INFO_PHOTO_CALLS.has(name)) Object.assign(scope, { receiptsFor: [DRAWING_INFO_SLOT], tables: [] }); // 도면 아이콘 예시 사진만
      if (name === 'drawingInfo.icons' || name === 'drawingInfo.setIcon') Object.assign(scope, { receiptsFor: [ICON_IMAGE_SLOT], tables: ['products'].slice(name === 'drawingInfo.icons' ? 1 : 0) }); // 올린 아이콘 이미지만
      if (name === 'auditLogs.list') scope.auditLogs = true; // 수정 로그 화면
      if (name === 'auditLogs.undo') scope.auditLogId = Number(args[0]) || -1; // 되돌리기: 그 기록 하나 (+ 이미 되돌렸는지)
      if (SLIM_CALLS.has(name) && readOnlyCall) scope.slimContracts = true; // 목록: 긴 글·변경이력은 읽지 않음
      if (FOCUS_CALLS.has(name) && scope.companyId && !scope.tables && hasFeature(await companyRow(client, scope.companyId), 'fastLoad')) {
        scope.focusContracts = focusOf(name, args);
      }
    }
    // 쓰기 잠금: 업체마다 따로 (기능 parallelSave 가 꺼진 업체·운영자 등은 예전처럼 전체 한 줄)
    if (!readOnlyCall) {
      const cid = Number(scope.companyId) > 0 ? Number(scope.companyId) : null;
      const perCompany = cid && !scope.allCompanies && !GLOBAL_WRITE_CALLS.has(name) && !GLOBAL_WRITE_SERVICES.has(service) && hasFeature(await companyRow(client, cid), 'parallelSave');
      if (perCompany) {
        await client.query('SELECT pg_advisory_xact_lock_shared($1, 0)', [LOCK_NS_ALL]);
        await client.query('SELECT pg_advisory_xact_lock($1, $2)', [LOCK_NS_COMPANY, cid]);
      } else {
        await client.query('SELECT pg_advisory_xact_lock($1, 0)', [LOCK_NS_ALL]);
      }
    }
    // 계약 목록 '바뀌었나' 확인: 먼저 계약 요약만 읽어 보고, 바뀌었을 때만 계약 전체를 다시 읽음 (트래픽 절약)
    const quickCheck = name === 'contracts.listCached' && args[1] && scope.companyId;
    const { focusContracts: _focus, ...fullScope } = scope; // eslint-disable-line no-unused-vars
    if (quickCheck) Object.assign(scope, { tables: ['teams'], contractSummary: true });
    const sessionAtStart = ctx.session; // 수정 로그: 요청한 사람
    const fullSessionAtStart = ctx.fullSession;
    const tLoad = Date.now();
    let { db, readOnly, slimIds } = await loadSnapshot(client, scope);
    let seqBase = { ...(db.seq || {}) }; // 읽은 때의 번호표 — 저장할 때 다른 업체가 그사이 늘린 번호와 합침
    let loadMs = Date.now() - tLoad;
    let before = readOnlyCall ? null : fingerprint(db); // 저장 비교용 지문 (읽기 전용은 생략)
    ctx.committed = db;

    let result;
    let error = null;
    try {
      result = await store.run(ctx, () => fn(...args));
    } catch (e) {
      error = e;
    }
    if (quickCheck && error?.code === 'NEED_FULL_LOAD') {
      const t2 = Date.now();
      ({ db, readOnly } = await loadSnapshot(client, fullScope));
      seqBase = { ...(db.seq || {}) };
      loadMs += Date.now() - t2;
      ctx.committed = db;
      error = null;
      try {
        result = await store.run(ctx, () => fn(...args));
      } catch (e) {
        error = e;
      }
    }

    // 가볍게 읽은 계약까지 고쳤으면 → 전체를 다시 읽고 처음부터 (빠진 긴 글·변경이력이 지워지지 않게)
    if (slimIds && !readOnlyCall && touchedSlim(before, ctx.committed, slimIds)) {
      const t2 = Date.now();
      ({ db, readOnly } = await loadSnapshot(client, fullScope));
      seqBase = { ...(db.seq || {}) };
      loadMs += Date.now() - t2;
      before = fingerprint(db);
      Object.assign(ctx, { session: sessionAtStart, fullSession: fullSessionAtStart, setCookie: null, committed: db });
      slimIds = null;
      error = null;
      try {
        result = await store.run(ctx, () => fn(...args));
      } catch (e) {
        error = e;
      }
    }
    // 시험용: 가볍게 읽은 결과가 전체로 읽은 결과와 똑같은지 매번 비교 (VB_VERIFY_FAST=1)
    if (slimIds && process.env.VB_VERIFY_FAST === '1') {
      await verifyFast({ slimIds, client, fullScope, fn, args, ctx, sessionAtStart, fullSessionAtStart, readOnlyCall, result, error, slimDb: ctx.committed, name, seqBase });
    }

    // 업무 코드가 저장(saveDb)한 내용만 반영. (예: 로그인 실패 횟수는 오류여도 저장됨)
    if (!readOnlyCall) {
      // 번호표(seq): 이번 요청이 늘린 표만 반영. 그사이 다른 업체가 같은 표 번호를 늘렸으면 처음부터 다시 (번호 겹침 방지)
      const seqAfter = ctx.committed.seq || {};
      const grown = Object.keys(seqAfter).filter((t) => (seqAfter[t] || 0) !== (seqBase[t] || 0));
      let seqWrite = null;
      if (grown.length) {
        const cur = (await client.query(`SELECT value FROM meta WHERE key = 'seq' FOR UPDATE`)).rows[0]?.value || {};
        if (grown.some((t) => (cur[t] || 0) !== (seqBase[t] || 0))) throw new SeqConflict();
        seqWrite = { ...cur, ...Object.fromEntries(grown.map((t) => [t, seqAfter[t]])) };
      }
      const changes = await persistChanges(client, before, ctx.committed, readOnly, seqWrite);
      if (!error && changes.length && !skipAudit(name)) await writeAuditLog(client, { name, args, session: sessionAtStart, db, scope, changes });
    }
    await client.query('COMMIT');
    // 느린 요청 기록 (Vercel 로그에서 '[느림]' 으로 검색) — 다음에 느릴 때 원인을 바로 찾기 위함
    const totalMs = Date.now() - startedAt;
    if (totalMs > 3000) console.warn(`[느림] ${name} 전체 ${totalMs}ms (DB 읽기 ${loadMs}ms, 계약 ${db.contracts?.length ?? 0}건)`);

    const extraHeaders = ctx.setCookie ? { 'Set-Cookie': ctx.setCookie } : {};
    if (error) {
      if (error instanceof ApiError) {
        const kept = error.code === 'UNAUTHORIZED' ? keepOtherLogin(ctx, service) : null;
        const cookieHeaders = kept ? { 'Set-Cookie': kept } : error.code === 'UNAUTHORIZED' ? {} : extraHeaders;
        return json(STATUS[error.code] || 400, { error: { message: error.message, code: error.code } }, cookieHeaders);
      }
      throw error;
    }
    const ok = json(200, { result: result === undefined ? null : result }, extraHeaders);
    if (photoStoreConfigured()) ok.body = await signPhotosIn(ok.body); // 사진 저장소의 사진 → 4시간짜리 주소
    return ok;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e?.code === 'SEQ_CONFLICT' && attempt < 3) return RETRY; // finally 에서 연결을 돌려준 뒤 handleRpc 가 다시 실행
    console.error(`[rpc] ${name} 실패:`, e);
    // 55P03 잠금 대기 초과, 57014 시간 초과 → 다른 요청이 처리 중이라 잠시 뒤 다시 시도하면 됨
    //   code 'BUSY' 는 저장이 취소(롤백)된 것이 확실한 경우 → 화면이 알아서 다시 보냄 (remote.js)
    const busy = e && (e.code === '55P03' || e.code === '57014');
    const message = busy ? '다른 작업을 처리하느라 서버가 바쁩니다. 잠시 후 다시 시도해 주세요.' : '서버 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
    return json(busy ? 503 : 500, { error: { message, code: busy ? 'BUSY' : 'SERVER' } });
  } finally {
    client.release();
  }
}

// 업체 정보 한 줄 읽기
async function companyRow(client, companyId) {
  const r = await client.query(`SELECT data FROM companies WHERE id = $1`, [companyId]);
  return r.rows[0]?.data || null;
}

// 시험용 비교: 같은 요청을 전체로 읽은 자료에서 한 번 더 실행해 응답·저장될 자료가 같은지 (다르면 오류)
async function verifyFast({ slimIds, client, fullScope, fn, args, ctx, sessionAtStart, fullSessionAtStart, readOnlyCall, result, error, slimDb, name, seqBase }) {
  const { db: full } = await loadSnapshot(client, fullScope);
  if (seqBase) full.seq = { ...seqBase }; // 같은 번호표로 비교 (그사이 다른 업체가 번호를 늘렸을 수 있음)
  const originals = new Map(full.contracts.map((r) => [r.id, r]));
  const ctx2 = { ...ctx, session: sessionAtStart, fullSession: fullSessionAtStart, setCookie: null, committed: clone(full) };
  let result2;
  let error2 = null;
  try {
    result2 = await store.run(ctx2, () => fn(...args));
  } catch (e) {
    error2 = e;
  }
  // 항목 순서·시각·무작위 값(토큰)은 빼고 비교
  const norm = (v) => {
    const walk = (x, k = '') => {
      if (/token/i.test(k)) return '*';
      if (typeof x === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(x)) return 'T';
      if (Array.isArray(x)) return x.map((y) => walk(y));
      if (x && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map((key) => [key, walk(x[key], key)]));
      return x;
    };
    return JSON.stringify(walk(v ?? null));
  };
  const problems = [];
  if (norm(result) !== norm(result2)) problems.push('응답이 다름');
  if ((error?.message || '') !== (error2?.message || '')) problems.push(`오류가 다름: ${error?.message} / ${error2?.message}`);
  if (!readOnlyCall) {
    // 저장될 자료: 가볍게 읽고 안 바뀐 계약은 원래 전체 행으로 바꿔 놓고 비교
    const a = { ...slimDb, contracts: slimDb.contracts.map((r) => (slimIds.has(r.id) ? originals.get(r.id) : r)) };
    for (const key of Object.keys(ctx2.committed)) {
      if (!Array.isArray(ctx2.committed[key])) continue;
      const x = norm((a[key] || []).slice().sort((p, q) => p.id - q.id));
      const y = norm(ctx2.committed[key].slice().sort((p, q) => p.id - q.id));
      if (x !== y) problems.push(`저장 자료가 다름: ${key}`);
    }
  }
  if (problems.length) throw new Error(`[빠른 읽기 비교] ${name}: ${problems.join(', ')}`);
}

// JSON 응답 만들기
function json(status, body, headers = {}) {
  return { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }, body: JSON.stringify(body) };
}

// ---------------- 사진 드라이브 백업 (GET /api/drive-callback · 매일 새벽 자동 실행) ----------------
// 구글·마이크로소프트에서 돌아온 주소 처리 → 설정 화면으로 돌려보낼 주소
export async function driveCallback(query) {
  await ensureReady();
  const r = await handleDriveCallback(query || {});
  const q = new URLSearchParams({ drive: r.ok ? 'ok' : 'fail', msg: r.message });
  return `${r.co ? `/${r.co}` : ''}/settings/drive?${q}`;
}
// 매일 새벽 점검 때: 1월·7월이면 지난 6개월 올리기 시작 + 하던 작업 이어서 (시간 안에서)
export async function driveCron(ms) {
  await ensureReady();
  return runDriveDue({ ms });
}
