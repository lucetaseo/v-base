// ============================================================
// 실행 환경 어댑터
//
// 업무 로직(core/contracts/schedule/index.js)은 이 파일의 함수만 사용하고,
// 실제 저장·세션·암호화 방식은 실행 환경이 주입합니다.
//   - 브라우저 데모 모드: browserAdapter.js (localStorage)
//   - 서버:              server/adapter.js (PostgreSQL + 쿠키 세션 + scrypt)
// 그래서 같은 권한 검사/휴무 규칙 코드가 브라우저와 서버에서 똑같이 동작합니다.
// ============================================================

import { browserAdapter } from './browserAdapter.js';

let adapter = browserAdapter;

// 어댑터 정하기 (브라우저 데모 / 서버 시작 때 한 번)
export function setRuntimeAdapter(next) {
  adapter = next;
}

// 아래는 모두 지금 어댑터에 그대로 넘김: 자료 읽기·저장, 비밀번호 암호화·확인, 로그인 상태, 주소, 데모 초기화
export const loadDb = () => adapter.loadDb();
export const saveDb = (db) => adapter.saveDb(db);
export const hashPassword = (password) => adapter.hashPassword(password);
export const verifyPassword = (password, hash) => adapter.verifyPassword(password, hash);
export const getSession = () => adapter.getSession();
export const setSession = (data) => adapter.setSession(data);
export const clearSession = () => adapter.clearSession();
export const publicBaseUrl = () => adapter.publicBaseUrl();
export const clientInfo = () => adapter.clientInfo();
export const resetDemoData = () => adapter.resetDemoData();
// 이 요청(탭)의 업체 주소 — 다른 업체 로그인으로 이 업체 화면을 쓰지 못하게 (없으면 '')
export const requestCompany = () => (adapter.requestCompany ? adapter.requestCompany() : '');
// 알림톡 발송(비즈고) — 서버에서만. 브라우저 데모 모드는 '연결 안 됨'
export const alimtalkGateway = () => adapter.alimtalk || null;
// 회사 자료 파일 저장소(Supabase Storage) — 서버에서만. 브라우저 데모 모드는 null
export const fileStore = () => adapter.files || null;
// 계약서 스캔(OCR, Claude) — 서버에서만. 브라우저 데모 모드는 null
export const ocrGateway = () => adapter.ocr || null;
// 사진 드라이브 백업(구글·원드라이브) — 서버에서만 (server/drive.js). 브라우저 데모 모드는 null
export const driveGateway = () => adapter.drive || null;

export { nextId } from './seed.js';
