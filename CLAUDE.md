# 작업 규칙 (Claude Code)

- 사용자에게 드리는 설명·안내는 모두 **한국어**로, 전문 용어는 풀어서 설명합니다.
- 변경 후에는 **커밋·푸시·PR 까지 자동으로** 진행합니다 (사용자 승인됨). PR 은 CI 통과 후 `main` 에 합칩니다.
- 비밀값(DB 주소·비밀번호·SESSION_SECRET)은 코드·커밋·채팅에 넣지 않습니다. `.env`(git 제외) 또는 Vercel 환경변수에만.

- **코드 찾기: 먼저 `docs/CODEMAP.md`(기능 스위치 → 파일 표·새 기능 체크리스트·자주 고치는 자리) → 기능 키·함수 이름으로 grep → 그 근처만 읽기.** 큰 파일(`contracts.js`·`ContractEditor.jsx`·`ContractDetail.jsx`·`DrawingEditor.jsx`·`tests/server.test.js` 등)은 통째로 읽지 않습니다. 새 기능을 만들면 CODEMAP 도 같은 PR 에서 고칩니다.

## 구조
- 업무 로직: `frontend/src/api/` — 브라우저(데모)와 서버가 **같은 코드**를 실행. 권한 검사는 반드시 여기서.
  - 저장/세션/암호화는 `runtime.js` 를 통해서만 사용 (브라우저 전용 API 직접 사용 금지)
  - 새 서비스 함수를 만들면 `server/handler.js` 의 `SERVICES`(및 읽기 전용이면 `READ_ONLY`)와 `frontend/src/api/remote.js` 의 `SERVICE_NAMES` 에 등록
  - 데이터 형태를 바꾸면 `seed.js` 의 `migrate()` 와 `SCHEMA_VERSION` 갱신
  - **새 기능은 반드시 업체별 기능 스위치를 함께 만듭니다.** `frontend/src/constants.js` 의 `FEATURES` 에 한 줄 추가(**새 기능은 켜진 상태로 넣음** — 사용자 요청: 모든 업체용은 `on: true`, 아르떼에만 맞는 기능은 `on: false, onFor: ['arte']` 로 아르떼에는 자동으로 켜짐. 운영자가 끈 것은 그대로 꺼져 있음), 화면은 `currentHasFeature(key)`(또는 `hasFeature(company, key)`)로 숨기고, 서버 함수는 `requireFeature(db, user, key)` 로 막습니다. 운영자(super)가 업체/계정관리 > [수정/연장] > '기능 켜기/끄기'에서 업체마다 켭니다. 서버 시험도 추가.
- 서버: `server/` (PostgreSQL, 쿠키 세션, scrypt), Vercel 입구 `api/rpc.js`

## 파일 지도 (찾을 때 여기부터)
업무 로직 `frontend/src/api/`
- `contracts.js` 계약 전체(등록·수정·입금·사진·AS·서명·알림톡 `notifications`·가져오기 `imports`·고객확인 `customerApp`) — 큰 파일이라 함수 이름으로 grep
- `services.js` 로그인 `auth`·업체 `companies`·직원 `users`·기사 `engineers`·팀·상품·아파트·수정로그 `auditLogs`(되돌리기)·상담내역 `callLogs`·매입 `purchases`·재고 `stocks`
- `schedule.js` 일정·휴무·박람회 `fairs`·기사모바일 `engineerApp` / `core.js` 세션·권한·`requireFeature` / `views.js` 화면용 계약 모양·변경이력
- `drawings.js` 시공 도면(층별 도면·조명 아이콘, 고객 보기 `customerApp.drawings`, 도면 도우미 `drawingTools`: 상품 `drawingIcon`·`drawingColor`·★스펙·같은 아파트 도면 불러오기 `contracts.drawingSources`·`copyDrawings`) · 아파트 타입 기본 도면(기능 `aptTypePlans`: 아파트 `types[].plans`, 그림은 kind `aptPlan`·contractId=-아파트번호, `apartments.saveTypes`·`addPlan`, `contracts.typePlans`·`copyTypePlans`·`saveAsTypePlan`, 화면 `components/AptTypePlans.jsx` — 저장 때 자동 넣기 기능 `aptTypeAuto`: ContractEditor 저장 끝 `autoNote`) / 도면 2단계(기능 `drawingPlus`: 치수선 `dim`·축척, 회로 `circuit`, 보기 층, 수량표 그림, 자주 쓰는 배치 `companies.drawingPresets`, 도면으로 견적 `drawingQuote` → `components/DrawingQuote.jsx`) 화면 `components/DrawingPlus.jsx`·계산 `utils/drawingPlus.js` / 도면 3단계(기능 `drawingEasy`: 기사 도면 보기·설치 체크 `drawingField` — `engineerApp.drawings`·`checkInstall`, 화면 `components/FieldDrawings.jsx` — 연결: 설치 체크 → 정산 품목 완료 `installSettle`(`settlements.js` `syncInstallDone`), 도면 수량 → 자재 요청 `drawingMaterial`(`drawingMaterialText`), 고객 설치 진행 `customerInstall` / 돌리기·뒤집기 `drawingRotate` 아이콘 `rot` / 맞춤·격자 `drawingAlign`) / PPT식 직접 조작 `drawingDirect`(아이콘 `scale`·회전 손잡이·오른쪽 클릭 메뉴·앞뒤 순서 — DrawingEditor `startIconHandle`·`ctxMenu`) / 아이콘 정보 `drawingInfo`(`api/drawingInfo.js`, 설정 `pages/settings/DrawingInfoPage.jsx`, 카드 `components/DrawingInfoCard.jsx`) / 도면 파일 읽기 `utils/planFile.js`(그림·PDF·PPT)
- 도면 모두 보이기 `drawingShowAll`(확정·기사 도면 스위치를 덮어씀 — constants `SHOW_ALL`, 아르떼만 기본 켜짐 `onFor`) · 도면 보임 안내 `drawingNotice`(`components/DrawingNotice.jsx`)
- 도면 아이콘 그림 `drawingSymbols`(기본 꺼짐, `utils/drawingSymbols.js` — 화면 svg 와 내려받는 그림이 같은 선을 씀)
- 상품 → 도면 아이콘 짐작 `drawingIconSmart`(`utils/drawingGuess.js` `guessIcon(이름, 내용)` — 상품 분류 먼저, 이름 다음 / 직부등 `ceiling`·엣지등 `panel`)
- 도면 아이콘 이미지 바꾸기 `drawingIconImage`(설정 › 도면 아이콘 정보에서 올림 — `drawingInfo.setIcon`·`icons`, 화면 `utils/iconImages.js`)
- 상품만의 아이콘 이미지 `productIconImage`(이름 'p상품번호') · 상품 아이콘 한 번에 바꾸기 `productIconBulk`(`products.setIcons`, `components/ProductIconModal.jsx`)
- `customerDocs.js` 고객 공개 문서(계약별 고를 문서·올린 파일, 고객 내려받기 `customerApp.documents`)
- `taxRequests.js` 고객 현금영수증·세금계산서 요청(계약 `taxRequest`, [발급 완료] 때 승인번호·금액·발급일 기능 `taxIssueInfo`, 사무실 목록 `components/TaxRequestModal.jsx`) / 고객 링크 30일·링크로만은 `contracts.js` 의 `customerLink`·`linkLogin`
- `materials.js` 자재 요청 `materials`(사무실·자재 담당, 권한 `material.manage`) + 기사 `engineerApp.materialRequests` 등 — 화면 `pages/MaterialPage.jsx`·`components/MaterialRequests.jsx` / 배송 상태 기능 `materialShipping`(요청 `ship`: 택배사·송장·도착 예정, `engineerApp.materialArrived`) / 특이 자재 달력 `specialMaterials`(기능 `materialCalendar`, `components/SpecialMaterialCalendar.jsx`) / 자재 담당 주소 `/업체/material`(기능 `materialApp`, `pages/MaterialApp.jsx` — 운영자 super 로그인도 기능 `materialAppSuper`: 세션 `materialCo`, `core.js` `superAsMaterial`)
- 남은 5가지: 통계 기사 정산 `statsSettle`(`reports.settleCosts`) · 자재 발송 → 재고 `materialStock`(`materials.stockItems`·`update` 의 `stock`) · 고객 접근 기록 `customerAccessLog`(`customerApp.recordVisit`, 계약 `customerVisits`) · 입금 계좌 `bankAccount`(업체 `bankName`·`bankAccount`·`bankHolder`, constants `bankText`) · 스캔 여러 장 `contractScanPages`(`scanPaper` 에 사진 목록)
- 빈틈 5가지(기본 켜짐): 시간 겹침 알림 `overlapWarn`(`schedules.overlaps`, 화면 `utils/overlap.js`) · 서명 당시 계약서 `signSnapshot`(`contracts.signSnapshots`, 사진 표 kind `signSnapshot`) · 기사 도면 제품 사양 `fieldProduct`(`engineerApp.drawingLines`, `components/ProductCard.jsx`) · 백업에 설명용 사진 `dataExportPhotos`(`backup.photoList`·`photos`) · 시공 사진 미리보기 `photoThumb`(사진 줄 `thumb`)
- `settlements.js` 기사 정산 `settlements`(권한 `settle.manage`) + 기사 `engineerApp.lineWork`·`addLinePhotos`·`mySettlements` — 상품 도급가 `contractPrice`, 계약 `lineDone`·`settles`(기사 계산서 발행 알림 `settles[기사].invoice`, 기능 `settleInvoice` — `engineerApp.invoiceIssued`·`settlements.checkInvoice`), 품목 사진은 시공 사진 표에 `lineKey` / 계약 안에서 정산 기능 `settleInContract`(`settlements.ofContract`·`editLine`, 계약 도급가 `settlePrices`, 화면 `components/ContractSettle.jsx` — 계약 상세 › 시공관리) / 화면 `pages/SettlePage.jsx`(통계정보 > 기사정산)·`components/EngineerSettle.jsx`
- `todayBoard.js` 오늘 할 일(기능 `todayBoard`, 화면 `pages/TodayPage.jsx`)·시공 전날 안내(기능 `dayBefore`, `components/DayBeforeNotice.jsx`) / 조명·목공·전선 한 번에 서명 `signTogether`(constants `signTogetherOf`) / 잔금 남은 계약만 `unpaidFilter`(ContractPage) / 자재요청 남은 자재 창 `materialStockView`(`materials.stockBoard`, `components/StockLeftModal.jsx`)
- 안 끝난 AS `todayAs`(`todayBoard.js`) · 기사님께 바뀐 일정 `scheduleNotice`(계약 `engSeen`, `components/ScheduleNotices.jsx`) · 견적서 `estimate`(`components/EstimateModal.jsx`) · 부족한 자재 주문서 `stockOrder`(재고 `ordered`, `components/StockOrderModal.jsx`) · 자재 거래처 연락 `vendorContact`(업체 `vendors`·재고 `vendorId`, `components/StockVendorsModal.jsx`) · AS 보증기간 `asWarranty`(업체 `warranty`, 계산 `utils/warranty.js`, 설정 `pages/settings/WarrantyPage.jsx`, 표시 `components/WarrantyChip.jsx`) · 시공 확인 서명 `workConfirm`(`api/workConfirm.js`, `components/WorkConfirm.jsx`, 서명 칸은 `SignPad.jsx` 공용)
- 날짜 `utils/date.js` `today()` 는 항상 한국 날짜 (서버 시계는 세계 표준시)
- `canned.js` 상담 문구 모음 `canned`(기능 `cannedMessages`, 업체 `cannedMessages`, 그림은 사진 표 kind `cannedImage` — 화면 `components/CannedMessages.jsx` 상단 [💬 상담 문구])
- 쉬운 로그인 기능 `easyLogin`(업체 전용·기본 꺼짐: 주소 하나 로그인 `utils/loginTarget.js`·AuthContext `login`, 초대 링크 `/업체/join/값` — `auth.inviteInfo`·`acceptInvite`·`users.invite`·`engineers.invite`, 화면 `pages/JoinPage.jsx`·`components/InviteModal.jsx`) / 계약 목록 보기 칸 고르기 기능 `listColumns`(화면만, `components/ContractTable.jsx` `ColumnPicker`) / 사용법 안내 버튼 기능 `helpGuide`(`components/HelpButton.jsx` 의 `HELP` 에 화면별 안내 글) / 화면 보기 편하게 기능 `uiTidy`(화면만: App.jsx `ui-tidy`·`SearchFilter.jsx` 조건 더보기·달력 기사 칸, CSS 는 App.css 끝)
- 바로가기 링크 `companies.saveQuickLinks`(업체 `quickLinks`, 화면 `pages/settings/QuickLinksPage.jsx`) / 계약 복사는 화면만(`utils/contract.js` 의 `copyPrefill`, 주소 `/contracts/new?copy=번호`)
- `backup.js` 전체 자료 내려받기 `backup`(표마다 나눠 받기, 비밀값 제외 — 화면 `pages/settings/BackupPage.jsx`)
- `photoDrive.js` 사진 드라이브 백업 `photoDrive`(기능 `photoDrive`, 구글·원드라이브 — 실제 연결·ZIP·올리기는 서버 `server/drive.js`, 열쇠는 `drive_links` 표에 암호화, 화면 `pages/settings/PhotoDrivePage.jsx` — 올린 사진 서버에서 정리 기능 `photoDriveClean`: `photoDrive.cleanSummary`·`clean`) / 시공 사진 고화질 기능 `photoHigh`(화면만, `utils/image.js` `sitePhotoOptions`)
- `files.js` 회사 자료 백업 `companyFiles`(파일은 Supabase Storage, 목록은 업체 정보 `files`)
- `audit.js` 수정로그 문구·되돌리기 자료 / `numbering.js` 계약번호(계약일 순) / `seed.js` 데모 자료·`migrate()` / `sessionSlots.js` 탭별 로그인 칸
- 엑셀 부품 `xlsx` 는 npm 판(0.18.5)에 보안 약점이 있어 공식 수정판을 `frontend/vendor/` 에 넣어 씀 — `npm install xlsx` 로 되돌리지 않기
- `constants.js`(src 바로 아래) 브랜드·시공 구분·`FEATURES` 기능 스위치

서버 `server/`
- `handler.js` 요청 처리(호출 목록 `SERVICES`·`READ_ONLY`·`LIGHT_TABLES`·`FOCUS_CALLS`, 잠금·BUSY)
- `pg.js` DB 읽기/쓰기(`loadSnapshot`·`persistChanges`) / `photoStore.js` 사진 저장소 / `page.js` 업체 주소별 첫 화면·앱 정보(manifest·아이콘)
- `drive.js` 사진 드라이브 백업(구글·원드라이브 연결·월별 ZIP·자동 6개월, 환경변수 `GOOGLE_DRIVE_*`·`ONEDRIVE_*`)
- `featureOnce.js` 예전 '기본 꺼짐' 기능을 아르떼에 한 번 켜기(뺀 것: `easyLogin`·`customerLinkExpiry`·`customerLinkOnly`·`photoDriveClean`)
- `session.js` 쿠키 / `health.js` `/api/rpc` 점검 / `bizgo.js` 알림톡 발송 / `ocr.js` 계약서 스캔(Claude, `ANTHROPIC_API_KEY`)

화면 `frontend/src/`
- `App.jsx` 메뉴·주소 연결(새 첫 주소 단어는 `routePages.js` 에) / `pages/ContractPage.jsx` 계약 목록 / `ContractDetail.jsx` 계약 상세 / `ContractEditor.jsx` 계약 등록·수정
- `pages/StatsPage.jsx` 통계(매출·매입·차액) / `PurchasePage.jsx` 매입관리 / `StockPage.jsx` 재고체크 / `SettlePage.jsx` 기사정산 (통계정보 하위, 기능 `purchases`·`stocks`·`engineerSettle`)
- `pages/EngineerApp.jsx` 기사모바일 / `ConsultHome.jsx` 상담실장 / `CustomerApp.jsx` 고객확인 / `SignPage.jsx` 서명 / `AccountManagement.jsx` 운영자 업체·계정
- `pages/settings/` 설정 화면들(가져오기·회사 자료 백업·알림톡·계약조건·수정로그·기사/팀/상품/아파트) / `components/ScheduleManagement.jsx` 일정 달력
- `components/DrawingEditor.jsx` 시공 도면 편집(확정 포함) / `CustomerDocsPanel.jsx` 고객 공개 문서 / `utils/drawingImage.js` 도면 → 그림 파일 / `ContractScan.jsx` 계약서 스캔 / `StatementModal.jsx` 거래명세서
- `components/InstallCard.jsx` + `utils/install.js` 앱 설치 / `auth/AuthContext.jsx` 로그인 상태

아르떼 진행 상황·받을 자료 `docs/ARTE.md` / 사용성 점검·남은 것 목록 `docs/UX-CHECK.md`

시험 `tests/server.test.js`(서버 시험, `VB_VERIFY_FAST=1` 로 빠른 불러오기 비교) · `tests/load/run.mjs`(부하 시험)

## 확인 명령
```bash
npm run build                       # 화면 빌드
TEST_DATABASE_URL=... npm test      # 서버 시험 (시험 전용 DB, 실서비스 DB 거부)
LOAD_DATABASE_URL=... npm run loadtest  # 부하 시험: 150명 동시 사용·동시 저장 (빈 시험 DB, 실서비스 DB 거부)
```
CI(`.github/workflows/ci.yml`)가 PR 마다 빌드와 서버 시험을 실행합니다.
