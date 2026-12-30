// 업무 코드값 모음. 추후 '설정' 메뉴에서 업체별로 관리하도록 확장할 값들입니다.

export const BRANDS = ['더좋은집', '더스타트'];

// 구분 (품목)
// v-base 기본 구분 (신화탄성 때부터: 탄성 먼저, 페인트 있음, 새집증후군 없음) — 업체마다 운영자가 바꿀 수 있음
export const CATEGORIES = ['탄성', '줄눈', '청소', '나노코팅', '페인트', '기타'];
// 새 업체 등록 때 처음 들어가는 시공 구분 (아르떼: 조명업체 — 목수팀·전선팀·조명팀이 나눠 작업) — 운영자 화면에서 바로 고칠 수 있음
export const LIGHTING_CATEGORIES = ['조명', '목공', '전선', '기타'];
// 조명 구분으로 등록한 새 업체에 처음 만들어 두는 시공팀 (팀관리에서 바꾸거나 지울 수 있음)
export const LIGHTING_TEAMS = [
  { name: '목수팀', description: '천장·벽 목공 (조명 자리·간접조명 박스)' },
  { name: '전선팀', description: '배선·전기 공사' },
  { name: '조명팀', description: '조명 설치·교체' },
];

// ---------------- 신화탄성 탄성·페인트 계약서 (기능 paintContract, 업체 전용) ----------------
// 제품별 시공장소 체크, 품질보증, 구역 / 곰팡이방지 살균시공 / AS 보장범위 / 시공후기 페이백
//   '페인트' 구분은 운영자가 업체/계정관리 > 시공 구분에 넣으면 됨
export const PAINT_STYLE_CATEGORIES = ['탄성', '페인트'];
export const PAINT_PLACES = ['베란다', '대피실', '세탁실', '실외기실'];
export const MOLD_PREFIX = '곰팡이방지 살균시공';
export const MOLD_ROOMS = ['드레스룸', '펜트리'];
export const MOLD_PRICE = 150000;
export const moldLineName = (room) => `${MOLD_PREFIX} (${room})`;
export const isMoldLine = (l) => String(l?.name || '').startsWith(MOLD_PREFIX);
export const REVIEW_PAYBACK = 20000; // 시공 후기이벤트 참여 페이백
// 계약서 하단 업체 정보 (운영자가 업체 등록·수정에서 입력): 업태 / 종목 / 고객센터 / 휴대번호 / 빠른문의
export const COMPANY_DOC_FIELDS = ['bizType', 'bizItem', 'csPhone', 'mobile', 'quickPhone'];
// 고객 페이지 상담 버튼 (기능 customerHelp): 카카오톡 상담 주소 · 상담 시간 — 전화는 고객센터(csPhone)
export const HELP_FIELDS = ['kakaoUrl', 'csHours'];
// 입금 계좌 (기능 bankAccount): 은행 · 계좌번호 · 예금주 — 거래명세서·고객 화면 잔금 안내
export const BANK_FIELDS = ['bankName', 'bankAccount', 'bankHolder'];
// 업체의 입금 계좌 한 줄 (기능 꺼짐·계좌 없음이면 '')
export const bankText = (company) => (hasFeature(company, 'bankAccount') && company?.bankAccount ? [company.bankName, company.bankAccount, company.bankHolder && `(예금주 ${company.bankHolder})`].filter(Boolean).join(' ') : '');
// 이 업체·구분이 신화탄성 양식인지 (기능이 켜져 있고 구분이 탄성·페인트)
export const isPaintStyle = (company, category) => PAINT_STYLE_CATEGORIES.includes(category) && hasFeature(company, 'paintContract');

// 매입·재고 구분: 여러 시공에 같이 쓰는 비용(공통) + 업체의 시공 구분
//   박람회: 박람회 참가비·부스비 등 (매입) / 박람회 현장 판매 등 (매출)
export const purchaseCategories = (company) => [...new Set(['공통', '박람회', ...companyCategories(company)])];
export const currentPurchaseCategories = () => [...new Set(['공통', '박람회', ...currentCategories()])];

// 업체의 시공 구분 (운영자가 업체/계정관리에서 순서까지 정함) — 정하지 않았으면 기본 목록
export function companyCategories(company) {
  const list = Array.isArray(company?.categories) ? company.categories.filter((c) => String(c || '').trim()) : [];
  return list.length ? list : CATEGORIES;
}
// 화면에서 지금 로그인한 업체의 구분 (AuthContext 가 업체 정보를 받을 때마다 맞춤)
let currentCompany = null;
// 로그인한 업체 기억 (화면 곳곳에서 기능 스위치·구분 확인용)
export function setCurrentCompany(company) {
  currentCompany = company || null;
}
// 로그인한 업체의 시공 구분
// 로그인한 업체 정보가 있는 화면인지 (고객·서명 화면은 없음)
export const hasCurrentCompany = () => !!currentCompany;
// 올린 도면 아이콘 이미지 표시 (기능 drawingIconImage): '업체번호|종류:올린때,…' — 바뀌었을 때만 다시 불러오려고
export const currentIconMarks = () =>
  currentCompany ? `${currentCompany.id}|${Object.entries(currentCompany.drawingInfo || {}).filter(([, v]) => v?.icon).map(([t, v]) => `${t}:${v.icon}`).join(',')}` : '';
export const currentCategories = () => companyCategories(currentCompany);
// ---------------- 조명 업체용 예시 글 · 기본값 ----------------
// 시공 구분에 '조명'이 있으면 조명 업체로 봄 (아르떼) — 화면의 '예: …' 글과 기본 목록만 달라지고 기능은 같음
export const isLightingCompany = (company) => companyCategories(company).includes('조명');
// 입력 칸 '예: …' 글: [기본, 조명 업체]
const EXAMPLES = {
  as: ['안방 욕실 바닥 줄눈 들뜸, 현관 쪽 변색', '거실 다운라이트 1개 깜빡임, 식탁등 높이 조절'],
  material: ['크린파파 위너스, 케라폭시', '컨버터, 커넥터'],
  materialNo: ['크린파파 위너스 101번', '컨버터 40W'],
  materialList: ['크린파파 위너스\n빅라이언', '컨버터(안정기)\n커넥터'],
  materialGuide: ['번호(색상)', '규격(수량)'],
  stockKind: ['페인트·자재', '조명·자재'],
  stockWord: ['페인트', '조명'],
  stockName: ['탄성코트 페인트', '다운라이트 3인치'],
  stockSpec: ['화이트 18L', '화이트 · 4000K'],
  purchase: ['줄눈재 20박스, 박람회 부스비', '다운라이트 20박스, 박람회 부스비'],
  extraItem: ['무료 실리콘 오염방지', '기존 조명 철거 · 폐기물 정리'],
  otherWork: ['줄눈 + 청소', '조명 + 목공'],
  call: ['줄눈 견적 문의', '거실 조명 견적 문의'],
  categories: ['줄눈·청소', '조명·목공'],
  category: ['줄눈', '조명'],
};
// 로그인한 업체가 조명 업체인지
export const isLightingCurrent = () => isLightingCompany(currentCompany);
// 로그인한 업체에 맞는 예시 글
export const exampleText = (key) => EXAMPLES[key][isLightingCurrent() ? 1 : 0];

// ---------------- 업체별 기능 스위치 ----------------
// 운영자(super)가 업체/계정관리 > [수정/연장] 에서 업체마다 켜고 끕니다.
// 새 기능을 만들면 여기에 한 줄 추가하고, 화면은 currentHasFeature(key), 서버는 requireFeature(db, user, key) 로 막습니다.
// on: 업체에 따로 정하지 않았을 때의 기본값 (기존 기능은 true, 시험 중인 새 기능은 false 로 두면 켠 업체만 보임)
// parent: 세부 기능 — 큰 기능(parent)이 켜져 있을 때만 의미, 기본은 켜짐(on: true)이라 큰 기능만 켜면 예전처럼 전부 동작
export const FEATURES = [
  { key: 'fair', label: '박람회 일정', on: true },
  { key: 'as', label: 'AS관리', on: true },
  { key: 'workRecord', label: '기사 시공 기록 (완료 보고 때)', on: true },
  { key: 'alimtalk', label: '카카오 알림톡 보내기', on: true },
  { key: 'manager', label: '상담실장 화면 (/t)', on: true },
  { key: 'customer', label: '고객 확인 페이지 (/c)', on: true },
  { key: 'auditUndo', label: '수정로그 되돌리기 (관리자)', on: true },
  { key: 'fastLoad', label: '빠른 불러오기 (계약 보기·저장 때 필요한 계약만 전체로 읽음)', on: true },
  { key: 'lineAmounts', label: '계약 상세에 패키지·추가시공품목 금액 따로 표시', on: true },
  { key: 'autoRetry', label: '서버가 바쁠 때 화면이 알아서 다시 시도', on: true },
  { key: 'installOthers', label: '내 정보에서 상담실장·기사모바일 앱도 설치 (설치 화면 열기·주소 복사)', on: true },
  { key: 'addressMap', label: '현장 주소 검색(우편번호) · 지도 보기 버튼', on: true },
  { key: 'asEngineer', label: 'AS 담당 기사 지정 · 기사모바일 AS관리(알림 · 방문일 등록)', on: true },
  { key: 'asReport', label: '기사모바일 AS 보고 (상태 · 메모, 시공완료면 AS 완료)', on: true },
  { key: 'companyFiles', label: '회사 자료 백업 (PDF · PPT 등 올려 두고 내려받기)', on: true },
  { key: 'purchases', label: '매입·매출관리 (통계정보 > 매입·매출관리: 박람회비 등 비용·기타 수입, 통계에서 매출·매입·차액)', on: true }, // v-base: 신화탄성 때부터 쓰던 기능이라 기본 켜짐
  { key: 'stocks', label: '재고체크 (통계정보 > 재고체크: 자재 입고·사용·실사, 부족 표시)', on: true },
  { key: 'parallelSave', label: '업체별 따로 저장 (다른 업체 저장을 기다리지 않음 — 끄면 예전처럼 모든 업체가 한 줄)', on: true },
  { key: 'paintContract', label: '신화탄성 탄성·페인트 계약서 (시공장소·품질보증·구역, 곰팡이방지·AS보장·후기 페이백, 업체 정보 칸)', on: true },
  { key: 'photoStorage', label: '사진 전용 저장소 (새 사진을 DB 대신 사진 저장소에)', on: true },
  { key: 'stepPhotos', label: '시공 사진 (시공 1~4차 회차마다 사진 올리기 · 기사모바일·계약 상세)', on: true },
  { key: 'photoThumb', parent: 'stepPhotos', label: '시공 사진 작은 미리보기 (새로 올리는 사진부터 작은 그림을 함께 저장 — 목록이 빨리 열림)', on: true },
  { key: 'drawings', label: '시공 도면 (공간별 도면에 조명 아이콘 · 도형 · 글자, 제품 연결, 범례)', on: true },
  { key: 'statement', label: '거래명세서 (계약 상세 → 인쇄 / PDF 저장, 공급자는 업체 정보)', on: false },
  { key: 'bankAccount', label: '입금 계좌 (업체 정보에 은행·계좌번호·예금주 → 거래명세서 아래와 고객 화면 \'남은 잔금\' 옆에 표시)', on: false },
  { key: 'contractScan', label: '계약서 스캔 (종이 계약서 사진 → AI 가 계약 등록 칸 채우기, 사람이 확인 후 저장 · 서버 키 필요)', on: false },
  { key: 'contractScanPages', parent: 'contractScan', label: '계약서 스캔 여러 장 (여러 쪽 계약서를 최대 3장 한 번에 골라 함께 읽음)', on: true },
  { key: 'dataExport', label: '전체 자료 내려받기 (설정 > 업체 관리자가 계약·고객 등 전체 자료를 엑셀 + 자료 파일로 백업)', on: true },
  { key: 'dataExportPhotos', parent: 'dataExport', label: '전체 자료에 설명용 사진도 넣기 (상품 사진 · 도면 아이콘 예시 사진 · 상담 문구 그림 · 아파트 타입 기본 도면)', on: true },
  { key: 'recentList', label: '계약 목록은 최근 1년만 받기 (진행 중·검색·기간 지정은 전체 — 계약이 쌓여도 목록이 무거워지지 않게)', on: true },
  { key: 'drawingConfirm', label: '도면 확정 후 고객 공개 (확정한 도면만 고객 화면·계약서에 — 고치면 다시 확정)', on: true },
  { key: 'customerDocs', label: '고객 문서 내려받기 (계약마다 계약서·확정 도면·거래명세서·파일 중 고른 것만 고객이 받음)', on: true },
  { key: 'drawingsInContract', label: '계약서에 시공 도면 넣기 (계약서 보기·인쇄·고객 서명 화면 아래에 도면)', on: true },
  { key: 'customerDrawings', label: '고객 도면 보기 (고객 확인 페이지에서 도면 · 아이콘 누르면 제품 사진·사양)', on: true },
  { key: 'contractReview', label: '계약 검수 (실물 계약서와 대조 후 [점검 완료] · 검수자·일시 기록)', on: true },
  { key: 'householdLinks', label: '세대 참고 링크 (계약마다 참고 링크 여러 개)', on: true },
  { key: 'customerHelp', label: '고객 페이지 시공 달력 · 카카오톡/전화 상담 버튼', on: true },
  { key: 'photoArchive', label: '시공 사진 정리 (기간별로 ZIP 내려받은 뒤 서버에서 지우기 — 관리자)', on: true },
  { key: 'callLog', label: '상담내역 메뉴 (전화번호별 통화 메모 · 번호 검색)', on: true },
  { key: 'customerLinkExpiry', label: '고객 링크 한 달 사용 (보낸 지 30일 지나면 열리지 않음 — 알림톡·[링크 복사] 때 새 링크로 바뀜)', on: false },
  { key: 'customerLinkOnly', label: '고객 페이지는 받은 링크로만 (이름·휴대폰번호 로그인 막기 — 계약마다 다른 난수 링크)', on: false },
  { key: 'customerAccessLog', label: '고객 링크 접근 기록 (고객이 고객확인 화면을 언제·어떻게(링크/이름·번호) 열었는지 계약 상세 고객 링크 칸에 표시, 최근 30번)', on: false },
  { key: 'customerScheduleText', label: '고객 페이지 시공일은 조명 시공일만 글자로 (달력·목공·도배 등 다른 날짜 숨김)', on: false },
  { key: 'taxRequest', label: '고객 현금영수증·세금계산서 요청 (고객 페이지에서 요청 · 사업자등록증 사진 → 계약 목록 표시 · 발급 완료 · 엑셀)', on: false },
  { key: 'taxReqCash', parent: 'taxRequest', label: '현금영수증 요청 받기', on: true },
  { key: 'taxReqInvoice', parent: 'taxRequest', label: '세금계산서 요청 받기', on: true },
  { key: 'taxReqCert', parent: 'taxRequest', label: '사업자등록증 사진 올리기 (세금계산서)', on: true },
  { key: 'taxReqExcel', parent: 'taxRequest', label: '요청 목록 엑셀 내려받기', on: true },
  { key: 'taxIssueInfo', parent: 'taxRequest', label: '[발급 완료] 때 승인번호·발급 금액·발급일 적기 (목록·엑셀·고객 화면에 보임)', on: true },
  { key: 'scheduleBoard', label: '일정 달력 개선 (팀별 색 · 그날 담당별로 골라 보기 · 일정 메모 · 세대 정보 펼치기)', on: false },
  { key: 'scheduleTeamColor', parent: 'scheduleBoard', label: '팀별 색 (달력·상세일정, 팀관리에서 색 지정)', on: true },
  { key: 'scheduleWhoFilter', parent: 'scheduleBoard', label: '그날 담당별로 골라 보기', on: true },
  { key: 'scheduleMemo', parent: 'scheduleBoard', label: '일정 메모 (집마다 특이사항 · 달력에 📝 표시)', on: true },
  { key: 'scheduleUnitInfo', parent: 'scheduleBoard', label: '세대 정보 펼치기 (상세일정에서 이름 누르면)', on: true },
  { key: 'scheduleMemoNote', parent: 'scheduleBoard', label: '일정 메모 = 기사전달사항 (한 칸으로 연동 — 달력에서 고치면 기사모바일·계약서에도)', on: true },
  { key: 'quickLinks', label: '바로가기 링크 (상단 [🔗 바로가기] — 사내 도구·매뉴얼·공유 폴더 주소, 기사모바일에도 고를 수 있음)', on: false },
  { key: 'toolEmbed', parent: 'quickLinks', label: '사내 도구를 프로그램 화면 안에서 열기 (주소 붙이기 · HTML 파일 올리기)', on: true },
  { key: 'contractCopy', label: '계약 복사 (계약 상세 [📄 계약 복사] — 시공 품목·금액·메모까지 같은 내용으로 새 계약 작성)', on: false },
  { key: 'drawingPro', label: '도면 편집 고급 (되돌리기 · 여러 개 선택·정렬 · 여러 개 한 번에 놓기 · 격자·자석 맞춤 · 손가락 확대)', on: false },
  { key: 'drawingUndo', parent: 'drawingPro', label: '되돌리기 · 다시하기 (Ctrl+Z · Ctrl+Y)', on: true },
  { key: 'drawingMulti', parent: 'drawingPro', label: '여러 개 선택 (끌어서 상자 · Shift+누르기) → 한꺼번에 옮기기 · 줄 맞춤 · 같은 간격 · 복사·붙여넣기 · 화살표 키로 조금씩', on: true },
  { key: 'drawingArray', parent: 'drawingPro', label: '여러 개 한 번에 놓기 (가로 × 세로 개수 정하고 끌면 같은 간격으로)', on: true },
  { key: 'drawingSnap', parent: 'drawingPro', label: '격자 · 자석 맞춤 (옆 아이콘과 줄이 자동으로 맞음)', on: true },
  { key: 'drawingTouch', parent: 'drawingPro', label: '손가락 두 개로 확대·축소 · Ctrl+휠 확대', on: true },
  { key: 'drawingUx', label: '도면 업데이트 (새 편집 화면 — 도구 막대·속성 칸·크게 보기 · 제품 검색·끌어다 놓기 · 전체 지도 · 자동 저장·잠금 · 단축키 안내 · 휴대폰 버튼 줄)', on: false },
  { key: 'drawingUxLayout', parent: 'drawingUx', label: '화면 배치: 왼쪽 도구 막대 · 오른쪽 속성 칸 · [⛶ 크게] 화면 가득 편집', on: true },
  { key: 'drawingUxPlace', parent: 'drawingUx', label: '놓기 편하게: 제품 검색 · 최근 쓴 것 · 목록에서 끌어다 놓기 · 놓을 자리 미리 보기 · 누르는 범위 넓게', on: true },
  { key: 'drawingUxView', parent: 'drawingUx', label: '보기 편하게: 작은 전체 지도 · 화면 맞춤 · 아이콘 정보 말풍선 · 수량 칸 고정', on: true },
  { key: 'drawingUxSafe', parent: 'drawingUx', label: '실수 줄이기: 자동 저장 · 나가기 전 확인 · 아이콘·도형 잠그기 · 지운 뒤 되돌리기 알림', on: true },
  { key: 'drawingUxHelp', parent: 'drawingUx', label: '처음 쓰는 분 안내: [?] 단축키 카드 · 빈 도면 3단계 안내', on: true },
  { key: 'drawingUxMobile', parent: 'drawingUx', label: '휴대폰·태블릿: 아래 큰 버튼 줄 · 길게 눌러 여러 개 선택', on: true },
  { key: 'drawingPlus', label: '도면 2단계 (치수·축척 · 회로 묶기 · 보기 층 켜고 끄기 · 수량표 붙은 도면 그림 · 자주 쓰는 배치 저장)', on: false },
  { key: 'drawingScale', parent: 'drawingPlus', label: '치수·축척: 치수선 하나에 실제 길이(mm)를 넣으면 다른 치수선·선·두 아이콘 사이 길이를 mm 로 계산', on: true },
  { key: 'drawingCircuit', parent: 'drawingPlus', label: '회로 묶기: 같은 스위치로 켜지는 조명을 색 선으로 묶어 "거실 1" 처럼 표시 (고객 화면에는 안 보임)', on: true },
  { key: 'drawingLayers', parent: 'drawingPlus', label: '보기 층: 조명 · 회로 · 도형·글자 · 치수를 각각 켜고 끄기', on: true },
  { key: 'drawingSheet', parent: 'drawingPlus', label: '수량표 붙은 도면 그림 내려받기 (범례 · 제품별 수량 · 회로)', on: true },
  { key: 'drawingQuote', parent: 'drawingPlus', label: '도면으로 견적 만들기: 모든 도면 아이콘 수로 계약 품목 수량 맞추기 · 제품 연결 안 된 아이콘은 상품 골라 새 품목으로 (계약 수정 화면에서 적용 → [저장])', on: true },
  { key: 'drawingPresets', parent: 'drawingPlus', label: '자주 쓰는 배치 저장 (고른 아이콘·도형 묶음을 저장해 다른 도면·계약에서 한 번에 놓기 — 업체 전체 공유)', on: true },
  { key: 'drawingEasy', label: '도면 3단계 (기사모바일 도면 보기·설치 체크 · 돌리기·뒤집기 · 맞춤·격자 배치)', on: false },
  { key: 'drawingField', parent: 'drawingEasy', label: '기사모바일 도면 보기 + 설치 체크 (아이콘을 눌러 설치 완료 표시 → 사무실 계약 상세에 설치 N/M)', on: true },
  { key: 'customerInstall', parent: 'drawingField', label: '고객 페이지 설치 진행 (고객확인 화면에 \'설치 N/M 완료\' 막대 — 기사가 도면에서 설치 체크한 수)', on: true },
  { key: 'fieldProduct', parent: 'drawingField', label: '기사 도면에서 제품 사진·사양 보기 (상품관리에 넣은 사진·사양 — [정보 보기]에서 아이콘을 누르면)', on: true },
  { key: 'drawingRotate', parent: 'drawingEasy', label: '돌리기·뒤집기 (아이콘 45° 돌리기 · 고른 것 묶음 90° 돌리기 · 좌우/상하 뒤집기)', on: true },
  { key: 'drawingAlign', parent: 'drawingEasy', label: '맞춤 더하기 (왼쪽·오른쪽·위·아래 맞춤 · 도면 가운데로 · 격자로 고르게 배치 — 여러 개 선택 기능 drawingMulti 와 함께)', on: true },
  { key: 'drawingInfo', parent: 'drawings', label: '도면 아이콘 정보 (설정 › 도면 아이콘 정보에서 아이콘 종류마다 설명·예시 사진 → 사무실·기사·고객 도면에서 아이콘을 누르면 보임)', on: true },
  { key: 'drawingDirect', label: '도면 PPT식 직접 조작 (아이콘 모서리 손잡이로 크기·위 손잡이로 회전(Shift 15°씩) · 사각형·원 네 모서리 · Shift 로 선 45° · 오른쪽 클릭 메뉴 · 앞/뒤 순서 · 크기·각도 숫자 입력 · 단축키)', on: true },
  { key: 'drawingIconSmart', parent: 'drawings', label: '상품 분류까지 보고 도면 아이콘 고르기 (실링팬·식탁등·스위치 등 — 이름에 종류가 없어도 맞게) + 새 아이콘 직부등·엣지등', on: true },
  { key: 'drawingIconImage', parent: 'drawingInfo', label: '도면 아이콘 이미지 바꾸기 (설정 › 도면 아이콘 정보에서 종류마다 원하는 이미지를 올리면 사무실·기사·고객 도면에 그 이미지로 보임)', on: true },
  { key: 'productIconImage', parent: 'drawingIconImage', label: '상품마다 도면 아이콘 이미지 (설정 › 상품관리에서 그 상품만의 이미지 — 계약 품목으로 놓은 아이콘이 그 이미지로 보임)', on: true },
  { key: 'productIconBulk', parent: 'drawingIconColors', label: '상품 도면 아이콘 한 번에 바꾸기 (설정 › 상품관리 [🎨 아이콘 한 번에] — 여러 상품을 골라 아이콘·색을 같이)', on: true },
  // 사용자 요청: 확인 전에는 켜지 않음 — 그래서 모든 업체 기본 꺼짐
  { key: 'drawingSymbols', parent: 'drawings', label: "도면 아이콘을 조명 모양 그림으로 ('DL'·'팬' 글자 대신 — 사무실·기사·고객 도면, 계약서, 내려받는 그림 모두)", on: false },
  { key: 'drawingNotice', parent: 'drawings', label: '도면 보임 안내 (계약 상세 시공 도면 위에 고객·기사에게 보이는지, 안 보이면 까닭을 표시)', on: true },
  { key: 'drawingShowAll', parent: 'drawings', label: '도면 모두 보이기 ([확정]을 누르지 않아도 고객 화면·계약서에, 기능을 따로 켜지 않아도 기사모바일에 — 켜면 확정 버튼은 숨김)', on: false, onFor: ['arte'] },
  { key: 'drawingTools', label: '도면 도우미 (계약 품목 아이콘 버튼·견적서↔도면 수량 확인·같은 아파트 도면 불러오기·★스펙 도면·상품별 아이콘 색)', on: false },
  { key: 'drawingLinePalette', parent: 'drawingTools', label: '계약 품목 버튼 (견적 품목만 바로 놓기 · 놓은 수/계약 수)', on: true },
  { key: 'drawingQuoteCheck', parent: 'drawingTools', label: '견적서 ↔ 도면 수량 확인', on: true },
  { key: 'drawingCopy', parent: 'drawingTools', label: '같은 아파트 다른 계약 도면 불러오기', on: true },
  { key: 'drawingSpec', parent: 'drawingTools', label: '★ 스펙 도면 표시 (불러오기 목록 맨 위)', on: true },
  { key: 'drawingIconColors', parent: 'drawingTools', label: '상품별 도면 아이콘 · 색 (세트 = 빨강 등)', on: true },
  { key: 'aptTypePlans', label: '아파트 타입별 기본 도면 (아파트관리에서 타입·평면도 등록 → 같은 아파트·타입 계약 도면에서 바로 불러오기 · 계약 도면을 기본 도면으로 저장)', on: false },
  { key: 'aptTypeAuto', parent: 'aptTypePlans', label: '타입 기본 도면 자동 넣기 (계약 등록·수정에서 아파트·타입을 적고 저장하면, 도면이 없는 계약에 그 타입 기본 도면을 아이콘까지 바로 넣음)', on: true },
  { key: 'engineerSettle', label: '기사 정산 (상품 도급가 × 수량, 기사가 품목마다 완료 사진 → 정산 대기 → 사무실 확인, 보름 단위)', on: false },
  { key: 'settleInContract', parent: 'engineerSettle', label: '계약 안에서 정산 (계약 상세 › 시공관리 [기사 정산] 칸 — 품목마다 완료 기사·도급가를 바로 고치고 사진 없이도 완료 처리, 그 자리에서 정산 완료·취소)', on: true },
  { key: 'installSettle', parent: 'engineerSettle', label: '설치 체크 → 정산 (기사가 도면에서 품목 줄의 아이콘을 모두 설치 체크하면 사진 없이도 그 줄 완료 — 기능 drawingField 도 켜야 함)', on: true },
  { key: 'statsSettle', parent: 'engineerSettle', label: '통계에 기사 정산 반영 (통계정보 차액 = 매출 − 매입 − 정산 완료한 기사 도급비, 정산한 날 기준)', on: true },
  { key: 'settleInvoice', parent: 'engineerSettle', label: '기사 세금계산서 발행 알림 (기사모바일 [정산]에서 보름치 정산 완료 금액에 [🧾 계산서 발행했어요] → 기사정산 화면에 표시·[확인])', on: true },
  { key: 'cannedMessages', label: '상담 문구 모음 (상단 [💬 상담 문구] — 자주 보내는 문구·그림을 묶음별로 모아 한 번에 복사, 설정 권한이 추가·수정)', on: false },
  { key: 'materialRequest', label: '자재 요청 (기사·사무실이 현장별 필요 자재 요청 → 자재 담당이 준비·발송 처리, 서로 답글)', on: false },
  { key: 'materialApp', parent: 'materialRequest', label: '자재 담당 전용 주소 (/업체주소/material — 자재 요청 화면만, 휴대폰 앱 설치)', on: true },
  { key: 'materialAppSuper', parent: 'materialApp', label: '자재 담당 주소에 운영자(super) 아이디로도 로그인 (그 업체 자재 요청만 처리)', on: true },
  { key: 'drawingMaterial', parent: 'materialRequest', label: '도면 수량으로 자재 요청 채우기 (자재 요청 칸에 [📐 도면 수량으로 채우기] — 도면 아이콘 수를 품목별로 세어 넣음, 기능 drawings 도 켜야 함)', on: true },
  { key: 'materialStock', parent: 'materialRequest', label: '자재 발송 → 재고 빼기 ([→ 발송 완료] 때 재고 품목·수량을 고르면 재고체크에 \'사용\'으로 기록, 되돌리면 재고도 되돌림 — 재고체크 stocks 도 켜야 함)', on: true },
  { key: 'materialShipping', parent: 'materialRequest', label: '배송 상태 (자재 [→ 발송 완료] 때 택배사·송장번호·도착 예정일 → 기사 화면 \'🚚 배송 중\', 기사가 [📦 도착 확인] → \'✅ 도착\')', on: true },
  { key: 'materialCalendar', parent: 'materialRequest', label: '특이 자재 달력 (상품관리에서 \'특이 자재\' 표시한 상품이 든 계약을 시공일 달력에 · 발송 체크)', on: true },
  { key: 'materialStockView', parent: 'materialRequest', label: '자재요청에서 남은 자재 보기 ([📦 남은 자재] 창 — 재고 품목별 남은 수량·부족 표시, 관리자·운영자·재고 권한 있는 직원만)', on: true },
  { key: 'stockShortage', parent: 'stocks', label: '계약 대비 재고 부족 (재고 품목에 상품 연결 → 시공일 잡힌 계약 수량보다 모자라면 빨간 표시)', on: true },
  { key: 'photoDrive', label: '사진 드라이브 백업 (구글 드라이브·원드라이브 연결 → 6개월마다 시공 사진을 월별 ZIP 으로 자동 올리기 + [지금 올리기], 관리자만)', on: false },
  { key: 'photoDriveClean', parent: 'photoDrive', label: '드라이브에 올린 사진 서버에서 정리 (시공일이 고른 개월 수 지난 것만 · 정산 안 끝난 품목 사진은 남김 — 되돌릴 수 없음)', on: false },
  { key: 'photoHigh', label: '시공 사진 고화질 (시공기사 사진을 긴 변 2560px 로 — 확대해서 흠집·점 확인, 용량 약 2~3배)', on: false },
  { key: 'easyLogin', label: '쉬운 로그인 (주소 하나로 로그인하면 계정 종류에 맞는 화면으로 · 직원·기사 초대 링크로 본인이 비밀번호 정하기 · 첫 로그인 앱 설치 안내) — 업체 전용, 기본 꺼짐', on: false },
  { key: 'listColumns', label: '계약 목록 보기 칸 고르기 (목록 위 [보기 칸 ▾] — 브랜드·접수형태·시공담당 등 안 보는 칸 숨김, 기기마다 기억, 좁은 화면·태블릿용)', on: true },
  { key: 'helpGuide', label: "사용법 안내 버튼 (도면·자재 요청·기사 정산·품목 완료 사진 제목 옆 [사용법 ?] — 누르면 순서 3~4줄)", on: true },
  { key: 'uiTidy', label: '화면 보기 편하게 (휴대폰: 계약 검색 조건 접기·상단 줄이기·메뉴 옆으로 밀기 표시, 계약 상세 탭 한 줄, 일정 달력 기사 칸 한 줄)', on: true },
  { key: 'scheduleLock', label: '시공일자·기사배정은 권한 있는 사람만 (권한 없으면 계약 등록에서 시공 칸 숨김)', on: true },
  { key: 'overlapWarn', label: '기사 시간 겹침 알림 (같은 기사·팀이 같은 날 1시간 안에 다른 현장이 있으면 저장 전에 물어봄 — 막지는 않음)', on: true },
  { key: 'signSnapshot', label: '서명 당시 계약서 보관 (고객이 서명한 순간의 품목·금액을 그대로 남김 — 계약서 보기에서 [서명 당시 계약서])', on: true },
  { key: 'signTogether', label: '조명·목공·전선 계약서 한 번에 서명 (같은 고객·현장·계약일이면 한 장으로 — 끄면 구분마다 따로)', on: true },
  { key: 'unpaidFilter', label: '잔금 남은 계약만 보기 (계약관리 제목 옆 단추 — 1년 지난 계약까지 찾음, 금액 권한 있는 계정만)', on: true },
  { key: 'todayBoard', label: '오늘 할 일 화면 (상단 메뉴 — 오늘·내일 시공, 기사 미배정, 서명 대기, 확정 안 된 도면, 자재 요청, 시공 끝난 잔금)', on: true },
  { key: 'dayBefore', parent: 'todayBoard', label: '시공 전날 안내 (내일 시공할 고객 목록과 보낼 글 — 복사·문자·보냄 표시, 자동 발송 아님)', on: true },
  { key: 'todayAs', parent: 'todayBoard', label: '오늘 할 일에 AS 표시 (아직 안 끝난 AS — 요청 내용·담당 기사·방문일)', on: true },
  { key: 'scheduleNotice', label: '기사님께 바뀐 일정 표시 (기사모바일 맨 위에 새 일정·바뀐 일정·빠진 일정 — [확인했어요] 누르면 사무실 계약 상세에 표시)', on: true },
  { key: 'estimate', label: '견적서 (계약 등록 화면·계약 상세 → 유효기간·부가세·안내 글 넣어 인쇄 / PDF 저장, 금액 권한 있는 계정만)', on: true },
  { key: 'stockOrder', parent: 'stocks', label: '부족한 자재 주문서 (재고체크 → 모자란 품목·수량을 모아 거래처에 보낼 글·엑셀, 주문함 표시)', on: true },
  { key: 'vendorContact', parent: 'stockOrder', label: '자재 거래처 연락 (재고체크에 거래처 이름·전화 등록, 품목마다 거래처 지정 → 부족한 자재를 거래처별로 모아 [문자 보내기]·[전화하기] — 휴대폰 문자 앱이 글이 채워진 채 열림, 자동 발송 아님)', on: true },
  { key: 'asWarranty', parent: 'as', label: 'AS 보증기간 (설정 > AS 보증기간에 시공 구분·상품별 기간 → AS 접수 창·AS관리·계약 상세·기사모바일에 무상·유상 표시)', on: true },
  { key: 'workConfirm', label: '시공 확인 서명 (시공이 끝나면 고객이 기사님 휴대폰이나 고객 페이지에서 서명 — 계약 상세에서 보기)', on: true },
];
// 업체에 기능이 켜져 있는지 (세부 기능은 큰 기능도 켜져야)
//   도면 모두 보이기(drawingShowAll)를 켜면: 확정 없이 공개, 고객·기사 도면 보기는 스위치와 상관없이 켜짐 (시공 도면 자체를 끈 업체는 그대로 꺼짐)
const SHOW_ALL = { drawingConfirm: false, customerDrawings: true, drawingField: true };
export function hasFeature(company, key) {
  if (key in SHOW_ALL && hasFeature(company, 'drawingShowAll')) return SHOW_ALL[key];
  const f = FEATURES.find((x) => x.key === key);
  if (f?.parent && !hasFeature(company, f.parent)) return false; // 세부 기능: 큰 기능이 꺼져 있으면 함께 꺼짐
  return featureValue(company, key);
}
// 스위치에 저장된 값 (없으면 기본값) — 다른 기능의 영향은 빼고. onFor: 그 업체 주소에만 기본으로 켜 두는 기능
export function featureValue(company, key) {
  const f = FEATURES.find((x) => x.key === key);
  const v = company?.features?.[key];
  return typeof v === 'boolean' ? v : f ? f.on || !!f.onFor?.includes(company?.code) : true;
}
// 일정 달력 팀 색 (기능 scheduleBoard): 팀에 색을 안 정했으면 번호 순으로 자동
export const TEAM_COLORS = ['#2563eb', '#16a34a', '#ea580c', '#9333ea', '#0891b2', '#db2777', '#ca8a04', '#4f46e5', '#059669', '#dc2626', '#65a30d', '#0d9488', '#7c3aed', '#c2410c'];
// 팀 색 (정한 색, 없으면 번호 순 색)
export const teamColor = (team) => (team ? team.color || TEAM_COLORS[(Number(team.id) || 0) % TEAM_COLORS.length] : '#6b7280');
// 로그인한 업체에 기능이 켜져 있는지
// 자재 배송 택배사 고르기 (기능 materialShipping) — 목록에 없으면 '기타'
export const CARRIERS = ['CJ대한통운', '한진택배', '롯데택배', '우체국택배', '로젠택배', '경동택배', '화물', '직접 배송', '기타'];
export const currentHasFeature = (key) => hasFeature(currentCompany, key);
// 운영자 입력 → { key: true/false } (모르는 이름은 버림)
export function parseFeatures(value) {
  const out = {};
  FEATURES.forEach((f) => {
    if (value && typeof value[f.key] === 'boolean') out[f.key] = value[f.key];
  });
  return out;
}

export const currentWorkCategories = () => currentCategories().filter((c) => c !== '기타');
// 통계 등 순서: 업체 구분 순서 → 그 밖의 예전 구분
export const categoryOrder = () => [...new Set([...currentCategories(), ...CATEGORIES])];

// 기사 담당시공 · 상품 구분 등 실제 시공 구분 ('기타' 제외)
export const workCategories = (company) => companyCategories(company).filter((c) => c !== '기타');

// 운영자 입력(쉼표·줄바꿈 구분) → 구분 목록 (앞뒤 공백·중복 제거, 최대 20개, 이름 20자)
export function parseCategories(value) {
  const raw = Array.isArray(value) ? value : String(value || '').split(/[,\n]/);
  return [...new Set(raw.map((c) => String(c || '').trim().replace(/[[\]]/g, '').slice(0, 20)).filter(Boolean))].slice(0, 20);
}
export const PRODUCT_KINDS = ['패키지', '추가시공품목', '무료시공']; // 상품 구분

// 고객에게 계약서 한 장으로 묶어 보내는 구분 (같은 계약자·현장일 때). 그 외(나노코팅 등)는 따로
export const SIGN_TOGETHER = ['줄눈', '청소'];
export const LIGHTING_SIGN_TOGETHER = ['조명', '목공', '전선']; // 조명 업체 (기능 signTogether)
// 이 구분과 한 장으로 서명할 구분들 (없으면 빈 목록 = 따로 서명)
export const signTogetherOf = (company, category) =>
  SIGN_TOGETHER.includes(category) ? SIGN_TOGETHER : LIGHTING_SIGN_TOGETHER.includes(category) && hasFeature(company, 'signTogether') ? LIGHTING_SIGN_TOGETHER : [];

// 시공종류
export const WORK_TYPES = ['시공', 'AS', '하자보수'];

export const RECEPTION_TYPES = ['박람회', '음성계약', '사전계약', '옵션', '무상시공']; // 맨 앞이 새 계약의 기본값

// 시공상태(최종) — 고객 모바일웹에 표시되는 값
export const WORK_STATUS = ['미정', '해피콜완료', '배정', '시공완료', '시공연기', '취소'];

// 기사가 모바일웹에서 보고하는 회차별 상태 ('' = 입력 전)
//   현장도착·시공시작은 진행 중 알림용 (완료 집계에는 들어가지 않음)
export const MOBILE_STATUS = ['현장도착', '시공시작', '시공완료', '시공연기요청', '시공불가'];

// 계약승인

// 시공 담당 지정 방식
export const ASSIGN_TYPES = { ENGINEER: 'engineer', TEAM: 'team' };

// 기사 휴무 구분
export const OFF_PERIODS = [
  { value: 'AM', label: '오전' },
  { value: 'PM', label: '오후' },
  { value: 'DAY', label: '종일' },
];
export const OFF_LABEL = { AM: '오전', PM: '오후', DAY: '종일' };

// 일정관리설정 기본값 (업체별로 설정 > 일정관리설정에서 변경)
export const DEFAULT_SCHEDULE_SETTINGS = {
  amEnd: '12:00', // 이 시각 이전 시작 = 오전, 이후 = 오후
  startTime: '08:00',
  endTime: '20:00',
  interval: 30,
  maxPerDay: 0, // 기사 1인 하루 최대 배정 건수 (0 = 제한 없음)
  // 시공 자재 목록 — 기사가 시공완료 보고 때 골라 쓰고 번호(색상)만 적음 (예: 크린파파 위너스 101번)
  materials: ['크린파파 위너스', '빅라이언', '케라폭시', '폴리'],
};
// 조명 업체의 시공 자재 기본 목록 (기사는 규격·수량만 적음, 예: 컨버터 40W)
export const LIGHTING_MATERIALS = ['컨버터(안정기)', '커넥터', '전선', '스위치·콘센트', '피스·앙카'];
// 업체의 일정관리설정: 저장한 값 → 없으면 기본값
//   조명 업체는 자재 목록을 정한 적이 없거나 예전 줄눈 기본 목록 그대로면 조명용 목록 (직접 고친 목록은 그대로)
export function scheduleSettingsOf(company, saved = company?.scheduleSettings) {
  const s = { ...DEFAULT_SCHEDULE_SETTINGS, ...(saved || {}) };
  const untouched = (s.materials || []).join('|') === DEFAULT_SCHEDULE_SETTINGS.materials.join('|');
  return isLightingCompany(company) && untouched ? { ...s, materials: [...LIGHTING_MATERIALS] } : s;
}

// 입금 구분
export const PAYMENT_KINDS = ['계약금', '중도금', '잔금', '추가금', '환불'];

// 영수증 발행 구분
export const RECEIPT_TYPES = ['미발행', '현금영수증', '세금계산서', '카드전표'];

// 계약 단위 세금계산서 / 현금영수증 발행 상태
export const ISSUE_STATUS = ['', '발행요청', '발행완료', '해당없음'];

// 계약서 '계약 조건' — 운영자(super) > 계약조건 화면에서 업체·브랜드별로 입력 (company.contractTerms[브랜드])
//   형식: 문자열 묶음 목록. '[구분]' 첫 줄 + 한 줄에 한 항목 → 그 구분 계약서에만 표시,
//         '[구분]'으로 시작하지 않는 묶음(계약 당사자·대금 등 중요 조항)은 모든 계약서 맨 앞에 강조
//   입력하지 않은 브랜드는 아래 기본(예전부터 쓰던 조건) 사용
//   이미 서명한 계약서는 서명할 때의 조건이 계약에 함께 저장되어 바뀌지 않음
export const DEFAULT_CONTRACT_TERMS = [
  '시공 일정은 고객과 협의하여 확정하며, 일정 변경은 시공 3일 전까지 요청해야 합니다.',
  '잔금은 시공 완료 후 당일 결제를 원칙으로 합니다.',
  '시공 후 하자 발생 시 보증기간 내 무상 A/S 를 제공합니다.',
  '고객 사정에 의한 계약 취소 시 계약금은 환불되지 않을 수 있습니다.',
];

// 더좋은집 계약서 안내 — '[구분]' 첫 줄 + '*' 항목들. 계약서에는 그 계약의 구분(줄눈·청소) 부분만 표시
//   '[구분]'으로 시작하지 않는 항목(맨 앞 계약 당사자·대금 조항)은 모든 계약서에 항상 표시
const THEGOOD_TERMS = [
  `본 계약에서 계약 의뢰인을 “갑”, 시공 업체 [더좋은집]을 “을”이라 칭하며, “갑”과 “을”은 아래의 사항에 합의하여 본 계약을 체결합니다.

1. “갑”은 “을”에게 총 시공 금액 중 일부를 계약금으로 납부하며, 이 계약금은 “더좋은집”에 귀속됩니다. 시공 완료 후 지급하는 잔금은 현장 시공을 담당하는 팀장에게 직접 지급하며, 이는 현장 작업비로 사용되어 본사 매출로 처리되지 않습니다. 또한 “갑”은 “을”의 시공이 완료되는 당일 잔금을 납부해야 합니다.`,
  `[줄눈]
*AS규정 : 시공 하자 3년 / 아파트 하자 시공일로부터 3개월 이내 (타일 5장이내, 1회에 한하여 무상지원 / 그 외 유상)
*현관/욕실벽(600*600), 화장실/세탁실/베란다(300*300), 아트월(600*1200), 폴리싱/포세린(600*600mm)기준과 다른 경우 비용 발생`,
  `[청소]
*발코니 / 테라스 / 복층 청소는 별도협의.
*한국인 팀장 및 내.외국인 팀원구성
*청소 후 당일 검수, 당일결제 원칙 (미방문 시 사진 검수 후 AS 1일 이내 가능)
*창문 외부를 바라보고 있는 모든 '면' 과 난간 제외
*인테리어 후 청소비용 별도 협의
*가전제품 내부(에어컨/냉장고/세탁기 등), 기본옵션 외 추가된 가구(옵션/사제 붙박이장 등) 청소 요청 시 별도 협의
*보양지 제거 비용은 별도 협의
*본드, 녹, 페인트, 스티커자국 및 약품성 오염등은 청소만으로는 완벽한 제거가 힘듭니다. 가능한 최대한 제거 작업을 해드리오나, 청소팀이 손을대는 경우 '소비자 과실로 인한 하자처리 불가' 사항으로 청소 시 발견된 부분은 별도 표시 후 안내드립니다. (시공사의 하자 접수로 처리가 가능합니다.)`,
];

// 화면에서 입력하기 전부터 쓰던 조건 (업체주소코드:브랜드) — 운영자가 저장하면 저장한 것이 우선
// 신화탄성 탄성·페인트 계약서 기본 조건 (계약서 비고) — {업체} 자리에 업체명
const PAINT_TERMS = [
  `위의 제품을 설치함에 있어 계약자를 "갑"으로 하고 {업체}을 "을"이라 하며 다음과 같이 계약을 체결한다.`,
  '제1조[계약] 본 계약서 작성 및 계약금 납부와 동시에 계약이 성립됨을 확인한다.',
  '제2조[계약금 및 잔금] "갑"은 본 계약에 의한 계약금은 총 금액의 10%이며, "갑"은 계약한 시공장소에 시공이 완료 상태를 확인 후 잔금을 납부한다.',
  '제3조[해약 및 취소] 본 계약서 작성 및 계약 체결 후 일정이 정해지지 않는 한 계약금은 100% 환불 가능하다. 단, 일정이 정해진 후에 취소는 다른 일정을 받지 못하였으므로 계약금 환불은 불가하다.',
  '제4조[시공] "을"은 "갑"의 시공 장소에 계약 제품을 표준시방서에 따라 시공한다. 또한, "을"이 계약서에 달리 정하지 않는 한 "갑"이 요청하는 날까지 시공을 완료하여야 한다.',
];

const BUILTIN_TERMS = {
  'thegood:더좋은집': THEGOOD_TERMS,
};

// '[줄눈]' 처럼 구분 이름으로 시작하는 조건 묶음
export const termSection = (t) => (/^\[([^\]]+)\]/.exec(String(t)) || [])[1] || '';

// 계약 조건이 어디서 오는지: 'saved'(운영자 입력) / 'builtin'(예전 고정 조건) / 'default'(기본 4줄)
export function termsSource(company, brand) {
  const saved = company?.contractTerms?.[brand];
  if (Array.isArray(saved) && saved.some((t) => String(t).trim())) return 'saved';
  return BUILTIN_TERMS[`${company?.code || ''}:${brand}`] ? 'builtin' : 'default';
}

// 업체·브랜드의 계약 조건 전체 (운영자 저장 > 예전 고정 조건 > 기본)
export function brandTerms(company, brand) {
  const src = termsSource(company, brand);
  if (src === 'saved') return company.contractTerms[brand];
  return src === 'builtin' ? BUILTIN_TERMS[`${company.code}:${brand}`] : DEFAULT_CONTRACT_TERMS;
}

// 그 계약서에 보일 조건. categories(계약서의 구분들)에 맞는 '[구분]' 묶음 + 중요 조항(구분 없는 묶음)
//   맞는 구분 묶음이 없으면(예: 나노코팅) 중요 조항만, 중요 조항도 없으면 전체
export function contractTermsFor(company, brand, categories = []) {
  // 신화탄성 양식(기능 paintContract) 탄성·페인트 계약서: 운영자가 조건을 넣지 않았으면 신화탄성 계약서 비고 조항
  if (hasFeature(company, 'paintContract') && termsSource(company, brand) === 'default' && categories.length && categories.every((c) => PAINT_STYLE_CATEGORIES.includes(c))) {
    return PAINT_TERMS.map((t) => t.replace('{업체}', company?.name || brand || '시공사'));
  }
  const list = brandTerms(company, brand);
  if (!categories.length || !list.some(termSection)) return list;
  const picked = list.filter((t) => !termSection(t) || categories.includes(termSection(t)));
  return picked.length ? picked : list;
}

// 전자계약(서명) 상태
export const ESIGN_STATUS = {
  NONE: '미발송',
  WAITING: '서명대기',
  SIGNED: '서명완료',
};

export const PAYMENT_METHODS = ['계좌이체', '카드', '현금']; // 맨 앞이 새 입금 줄의 기본값

// 계약목록 날짜검색 기준
export const DATE_TYPES = [
  { value: 'contractDate', label: '계약일' },
  { value: 'scheduleDate', label: '시공예정일' },
  { value: 'completedDate', label: '시공완료일' },
  { value: 'canceledDate', label: '취소일' },
  { value: 'moveInDate', label: '입주예정일' },
  { value: 'createdAt', label: '등록일' },
];

export const SORT_OPTIONS = [
  { value: 'no_desc', label: '번호순(최신)' },
  { value: 'no_asc', label: '번호순(과거)' },
  { value: 'scheduleDate_asc', label: '시공예정일순' },
];

export const MAX_SCHEDULE_STEPS = 4; // 시공 회차 ①~④ (아르떼: 1~4차)

// 사용자관리: 부서 / 직책 (선택 목록)
export const DEPARTMENTS = ['본사', '지부', '협력업체', '기타', '상담팀', '시공팀', '박람회팀'];
export const POSITIONS = ['대표', '지부장', '이사', '상무', '전무', '실장', '부장', '차장', '과장', '대리', '주임', '사원', '팀장', '줄눈시공팀', '나노시공팀', '탄성시공팀', '청소시공팀', '조명시공팀', '목공시공팀', '전선시공팀', '기타'];
// 직책 선택 목록: 조명 업체에는 줄눈·나노·탄성·청소 시공팀 대신 조명·목공·전선 시공팀만 (다른 업체는 예전 목록 그대로)
export const positionsFor = (company) => {
  const hide = isLightingCompany(company) ? /^(줄눈|나노|탄성|청소)시공팀$/ : /^(조명|목공|전선)시공팀$/;
  return POSITIONS.filter((p) => !hide.test(p));
};
