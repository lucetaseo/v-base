// 업체 코드가 아닌 첫 주소 단어 (화면 이름) — 한 곳에서만 관리
//   화면 주소 해석(router.js), 서버 첫 화면(server/page.js), 업체 주소 코드 금지 목록(api/services.js)이 함께 씀
//   새 메뉴 주소(/materials 같은 첫 단어)를 만들면 여기에 꼭 추가 — 빠지면 그 단어를 업체 코드로 읽어
//   '존재하지 않는 업체 주소' 가 뜨고, 로그인한 업체 주소(/arte/materials)로 옮겨 가지도 않음
export const PAGES = ['c', 'e', 'm', 't', 'join', 'material', 'materials', 'consult', 'contracts', 'customers', 'schedule', 'calls', 'progress', 'stats', 'admin', 'settings', 'me', 'today', 'engineer', 'sign', 'api', 'assets'];
