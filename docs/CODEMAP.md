# 코드 지도 (CODEMAP) — 모든 코드를 읽지 말고 여기서 찾아 들어가기

> Claude Code 작업 순서: **① 이 파일 → ② 기능 키로 grep → ③ 나온 함수·줄 근처만 Read(offset/limit)**.
> 큰 파일(아래 표)은 통째로 읽지 않습니다. 새 기능·파일을 만들면 이 지도도 같은 PR 에서 고칩니다.

## 1. 찾는 법 (grep 요령)
| 찾는 것 | 명령 (예) |
| --- | --- |
| 기능 스위치를 쓰는 곳 전부 | `grep -rn "'drawingTools'" frontend/src server` |
| 서비스 함수 정의 | `grep -n "async copyDrawings(" frontend/src/api/*.js` |
| 서버 등록(읽기 전용·범위) | `grep -n "contracts.copyDrawings" server/handler.js` |
| 화면에서 부르는 곳 | `grep -rn "\.copyDrawings(" frontend/src/pages frontend/src/components` |
| 그 기능 서버 시험 | `grep -n "test('도면 도우미" tests/server.test.js` (시험 제목 앞머리 = 기능 이름) |
| 화면 글자로 찾기 | `grep -rn "같은 아파트 도면 불러오기" frontend/src` |

큰 파일 (줄 수 — 함수 이름으로 찾아서 부분만 읽기)
`tests/server.test.js` 3400 · `api/contracts.js` 2500 · `pages/ContractEditor.jsx` 1400 · `pages/ContractDetail.jsx` 1100 · `api/services.js` 1100 · `components/DrawingEditor.jsx` 1100 · `pages/EngineerApp.jsx` 1050 · `components/ScheduleManagement.jsx` 870 · `api/schedule.js` 770 · `pages/AccountManagement.jsx` 750 · `server/handler.js` 640

## 2. 기능 스위치 → 파일 (경로는 `frontend/src/` 기준, `server/` 는 그대로)
| 키 | 하는 일 | 업무 로직 | 화면 |
| --- | --- | --- | --- |
| `fair` | 박람회 일정 | api/schedule.js `fairs` | components/ScheduleManagement.jsx, App.jsx |
| `as` · `asEngineer` · `asReport` | AS 관리·담당 기사·기사 보고 | api/contracts.js `setAs`, api/schedule.js | pages/ContractPage.jsx, ContractDetail.jsx, components/AsModal.jsx, pages/EngineerApp.jsx |
| `workRecord` | 기사 시공 기록 | api/schedule.js | pages/EngineerApp.jsx |
| `alimtalk` | 알림톡 | api/contracts.js `notifications`, server/bizgo.js, utils/alimtalk.js(업체별 문구·버튼 주소 `alimtalkTemplates` — 더좋은집은 승인받은 그대로) | pages/settings/AlimtalkSettings.jsx, ContractDetail.jsx |
| `manager` · `customer` | 상담실장 /t · 고객 /c | api/services.js `auth`, api/sessionSlots.js | pages/ConsultHome.jsx, CustomerApp.jsx |
| `auditUndo` | 수정로그 되돌리기 | api/services.js `auditLogs`, api/audit.js | pages/settings/AuditLogPage.jsx |
| `fastLoad` · `parallelSave` · `photoStorage` | 서버 성능·사진 저장소 | server/handler.js, server/pg.js, server/photoStore.js | — |
| `autoRetry` | 바쁠 때 다시 시도 | api/remote.js | — |
| `lineAmounts` | 품목 금액 따로 | — | ContractDetail.jsx |
| `installOthers` | 다른 앱 설치 | — | components/InstallCard.jsx |
| `addressMap` | 주소 검색·지도 | — | components/MapLink.jsx, ContractEditor.jsx |
| `companyFiles` | 회사 자료 백업 | api/files.js | pages/settings/CompanyFilesPage.jsx |
| `purchases` · `stocks` | 매입·매출 · 재고 | api/services.js `purchases`·`stocks` | pages/PurchasePage.jsx, StockPage.jsx, StatsPage.jsx |
| `paintContract` | 신화탄성 계약서 양식 | api/contracts.js | ContractEditor.jsx, components/ContractDocument.jsx |
| `stepPhotos` | 시공 사진(회차별) | api/stepPhotos.js, contracts.js `addStepPhotos` | ContractDetail.jsx `stepPhotoSection`, EngineerApp.jsx |
| `drawings` · `drawingConfirm` · `drawingsInContract` · `customerDrawings` | 시공 도면·확정·계약서에 도면·고객 보기 | api/drawings.js, contracts.js `saveDrawing`·`confirmDrawing` | components/DrawingEditor.jsx, ContractDetail.jsx `drawingSection`, components/ContractViewModal.jsx, CustomerApp.jsx |
| `drawingPro` (세부: `drawingUndo`·`drawingMulti`·`drawingArray`·`drawingSnap`·`drawingTouch`) | 도면 편집 고급(되돌리기·여러 개 선택·정렬·한 번에 놓기·격자/자석·손가락 확대) — 화면만, 서버 함수 없음 | (없음 — 저장은 `saveDrawing` 그대로) | DrawingEditor.jsx `proUndo`·`proMulti`·`proArray`·`proSnap`·`proTouch`, `remember`/`undo`, `onBoardDown`·`finishBox`, `arrange`, `.dwg-pro`·`.dwg-multi` |
| `drawingUx` (세부: `drawingUxLayout`·`drawingUxPlace`·`drawingUxView`·`drawingUxSafe`·`drawingUxHelp`·`drawingUxMobile`) | 도면 업데이트(새 편집 화면: 도구 막대·속성 칸·크게 보기, 제품 검색·끌어다 놓기·미리 보기, 전체 지도·말풍선·수량 칸, 자동 저장·나가기 확인·잠금·지운 뒤 되돌리기, 단축키·빈 도면 안내, 휴대폰 버튼 줄·길게 눌러 선택) | api/drawings.js `cleanIcons`·`cleanShapes`의 `lock`(켠 것만 저장) | DrawingEditor.jsx `ux*` 플래그·`uxEditor`/`classicEditor`(화면 조각 `placeTools`·`docActions`·`stageEl` 등)·자동 저장 `useEffect`, 조각 `components/DrawingUx.jsx`(`ItemPicker`·`Minimap`·`HelpCard`·`StartGuide`), CSS `.dwg-ux`·`.dwg-rail`·`.dwg-side`·`.dwg-mbar` |
| `drawingPlus` (세부: `drawingScale`·`drawingCircuit`·`drawingLayers`·`drawingSheet`·`drawingPresets`·`drawingQuote`) | 도면 2단계(치수선 kind `dim`·축척, 아이콘 `circuit` 회로, 보기 층, 수량표 붙은 그림, 자주 쓰는 배치) | api/drawings.js `saveDrawing`(꺼진 업체는 새 dim·circuit 막음)·`cleanPreset`, services.js `companies.drawingPresets`·`saveDrawingPreset`·`removeDrawingPreset`(업체 `drawingPresets`), contracts.js 고객 보기에서 `circuit` 뺌 | DrawingEditor.jsx `plus*` 플래그·`scaleK`·`cPaths`·`placePreset`·`plusBar`·`circuitBox`·`presetBox`·견적 `applyQuote`·`quoteBtn`(props `onLines`·`quoteLink`·`autoQuote`, ContractEditor `?quote=1`), components/DrawingQuote.jsx, `ShapeLayer` 치수선, components/DrawingPlus.jsx, utils/drawingPlus.js(계산), utils/drawingImage.js(opts.sheet) |
| (스위치 아님) 예전 '기본 꺼짐' 기능을 아르떼에 한 번 켜기 | 서버 첫 요청 때 한 번, 끝난 표시·바꾸기 전 값은 meta `features_on_arte_1` | server/featureOnce.js (`handler.js` `ensureReady`) | `/api/rpc` 점검의 `예전기능켜기` |
| `drawingShowAll` (아르떼만 기본 켜짐 `onFor`) · `drawingNotice` | 도면 모두 보이기(확정 없이 고객·계약서, 기사모바일도) · 고객/기사에게 보이는지 안내 | constants.js `SHOW_ALL`·`hasFeature`·`featureValue` | components/DrawingNotice.jsx (ContractDetail.jsx `drawingSection`) |
| `drawingSymbols` (모두 기본 꺼짐 — 사용자 요청: 확인 전에는 켜지 않음) | 도면 아이콘을 글자(DL·팬) 대신 조명 모양 그림으로 | utils/drawingSymbols.js `SYMBOLS`(그림 선)·`symbolsOn`·`drawSymbol`(그림 파일), 고객 `customerApp.me`·서명 `esign.getByToken` 의 `company.drawingSymbols` | DrawingEditor.jsx `DrawingIcon`, utils/drawingImage.js, CustomerApp.jsx·SignPage.jsx `setViewerSymbols` |
| `drawingIconSmart` | 상품 분류(내용 칸 맨 앞 '대분류 / 소분류')까지 보고 도면 아이콘 고르기 + 새 아이콘 직부등 `ceiling`·엣지등 `panel` (상품관리에서 직접 정한 아이콘이 항상 먼저) | utils/drawingGuess.js `guessIcon`·`NEW_ICONS`, api/drawings.js `ICON_TYPES` | DrawingEditor.jsx `ICONS`·`pickTypes`, DrawingQuote.jsx, MasterSettings.jsx, DrawingInfoPage.jsx |
| `drawingIconImage` | 도면 아이콘 종류마다 업체가 올린 이미지로 바꾸기 (`setIcon`·`icons`, 사진 표 kind `iconImage`·자리 `ICON_IMAGE_SLOT`) | api/drawingInfo.js `iconImagesOf`, contracts.js(`customerApp.drawings`·`documents`, `esign.drawings` 의 `iconImages`) | settings/DrawingInfoPage.jsx, utils/iconImages.js, utils/drawingSymbols.js `setIconImages` |
| `productIconImage` | 상품 하나만의 도면 아이콘 이미지 (`drawingInfo.setIcon('p상품번호')`, 줄의 `iconKey`) | api/drawings.js `lineLooks`, contracts.js `iconKeysIn` | MasterSettings.jsx `ProductIconField`, utils/drawingSymbols.js `iconKeyOf` |
| `productIconBulk` | 상품 도면 아이콘·색 한 번에 바꾸기 (`products.setIcons`) | api/services.js | components/ProductIconModal.jsx |
| `drawingEasy` (세부: `drawingField`·`drawingRotate`·`drawingAlign`) | 도면 3단계: 기사모바일 도면 보기·설치 체크(도면 `installed`{아이콘id:{at,by}} — 아이콘과 따로라 도면을 고쳐도·확정 안 풀림), 아이콘 각도 `rot`·묶음 90° 돌리기·뒤집기, 왼쪽/오른쪽/위/아래·도면 가운데 맞춤·격자로 고르게 | api/drawings.js `cleanRot`·`installCount`·`contractInstallCount`·`setInstalled`·`fieldDrawings`(saveDrawing: 꺼진 업체는 새 각도 막음), schedule.js `engineerApp.drawings`·`checkInstall`(기사 계약 보기 `drawingCount`·`install`) | components/FieldDrawings.jsx(기사), DrawingEditor.jsx `fieldOn`·`rotOn`·`alignOn`·`turnItems`·`alignItems`·`gridItems`·`easyBtns`, `DrawingIcon` 의 `rot`, utils/drawingImage.js(각도), ContractDetail.jsx `drawingSection` 의 '기사 설치 N/M', CSS `.dwg-icon.installed`·`.field-dwg` |
| `installSettle` (부모 `engineerSettle`) · `drawingMaterial` (부모 `materialRequest`) · `customerInstall` (부모 `drawingField`) | 연결 3가지: 설치 체크로 정산 품목 완료(`lineDone[줄].install`, 사진 0장 — 체크를 풀면 되돌림) · 도면 아이콘 수 → 자재 요청 글 · 고객 페이지 '설치 N/M' 막대 | settlements.js `syncInstallDone`(schedule.js `checkInstall` 이 부름, 결과 `lineDone`), drawings.js `drawingMaterialText` → materials.js `materials.drawingItems`·`engineerApp.drawingMaterialItems`, contracts.js `customerInstall`(고객 계약 모양 `install`) | EngineerSettle.jsx(🔧 설치 체크로 완료), EngineerApp.jsx `lwTick`, MaterialRequests.jsx `MaterialForm` `fromDrawing`(📐 도면 수량으로 채우기), CustomerApp.jsx `.cust-install` |
| `materialShipping` (부모 `materialRequest`) | 자재 배송 상태: [→ 발송 완료] 때 택배사·송장번호·도착 예정일(`r.ship`) → 기사 '🚚 배송 중' → [📦 도착 확인](`ship.arrivedAt`) → '✅ 도착', 발송 완료에서 벗어나면 지움 | materials.js `materials.update` 의 `ship`·`arrived`, `engineerApp.materialArrived`(`markArrived`), constants `CARRIERS` | MaterialRequests.jsx `MaterialCard`(`.mat-ship-info`·`.mat-shipping`), EngineerApp.jsx 자재 api `arrived`, MaterialPage 엑셀 택배사·송장 |
| `settleInContract` (부모 `engineerSettle`) | 계약 안에서 기사 정산 (기사모바일 품목 완료 사진·[정산] 탭도 같은 계약 도급가·'✍ 사무실에서 완료 처리' 표시): 계약 상세 › 시공관리 [기사 정산] 칸 — 품목마다 완료 기사 고르기(사진 없이 사무실 처리 `lineDone[줄].manual`)·이 계약만 도급가(`c.settlePrices[줄]`)·그 자리에서 정산 완료/취소, 정산 완료 기사 줄은 잠김 | settlements.js `settlements.ofContract`(READ_ONLY)·`editLine`, `priceOf`(계약 도급가 우선)·`contractSettleView` | components/ContractSettle.jsx(ContractDetail `settleSection`), HelpButton `settleContract`, SettlePage 안내 줄 |
| `statsSettle` (부모 `engineerSettle`) · `materialStock` (부모 `materialRequest`, 재고 `stocks` 도) · `customerAccessLog` · `bankAccount` · `contractScanPages` (부모 `contractScan`) | 남은 5가지: 통계 차액에서 정산 완료 기사 도급비를 뺌(정산한 날 기준) · [→ 발송 완료] 때 재고 품목·수량 골라 '사용' 기록(요청 `stockUsed`, 되돌리면 재고도 되돌림) · 고객이 고객 화면을 연 기록 `customerVisits`[{at,via}] 최근 30개 · 업체 입금 계좌(`bankName`·`bankAccount`·`bankHolder`, `bankText`) · 계약서 스캔 최대 3장 한 번에 | contracts.js `reports.settleCosts`·`customerApp.recordVisit`(링크 값이면 쿠키 없이 그 계약, server/pg.js `companyIdForCustomer`)·`scanPaper`(`SCAN_PAGES_MAX`)·고객 계약 모양 `bank`, materials.js `materials.stockItems`·`update`의 `stock`(`takeStock`·`returnStock`), services.js `companies.create/update`(BANK_FIELDS), server/ocr.js(사진 블록 여러 개) | StatsPage.jsx `showSettle`·`setCols`·`gapCols`, MaterialRequests.jsx `MaterialCard` `.mat-ship`, CustomerLinkBox.jsx `visits`(ContractDetail 에서 넘김), CustomerApp.jsx `done(d, via)`·`.cust-bank`, StatementModal.jsx `.stmt-bank`, AccountManagement.jsx '입금 계좌', ContractScan.jsx(여러 장) |
| `drawingTools` (세부: `drawingLinePalette`·`drawingQuoteCheck`·`drawingCopy`·`drawingSpec`·`drawingIconColors`) | 도면 도우미(품목 버튼·견적 확인·같은 아파트 불러오기·★스펙·아이콘 색) — 세부 스위치는 DrawingEditor 의 `palOn`·`quoteOn`·`specOn`·`colorOn` | api/drawings.js `lineLooks`·`drawingSources`·`copyDrawings` | DrawingEditor.jsx `helper`·`QuoteCheck`·`SourcePicker`, MasterSettings.jsx(상품 아이콘·색) |
| `aptTypePlans` (세부: `aptTypeAuto`) | 아파트 타입 기본 도면 (+ 계약 저장 때 도면이 없으면 타입 기본 도면 자동 넣기 — 화면만, 기존 `contracts.typePlans`·`copyTypePlans` 사용) | api/drawings.js `saveAptTypes`·`typePlansFor`·`copyTypePlans`·`saveAsTypePlan`, services.js `apartments.*Plan*` | components/AptTypePlans.jsx, MasterSettings.jsx `ApartmentSettings`, DrawingEditor.jsx, AptSearchInput.jsx `useAptTypes` |
| `statement` | 거래명세서 | api/contracts.js | components/StatementModal.jsx |
| `contractScan` | 계약서 스캔(AI) | contracts.js `scanPaper`, server/ocr.js | components/ContractScan.jsx |
| `dataExport` | 전체 자료 내려받기 | api/backup.js | pages/settings/BackupPage.jsx |
| `dataExportPhotos` (부모 `dataExport`) | 전체 자료 ZIP 에 설명용 사진(상품·도면 아이콘 예시·상담 문구 그림·아파트 타입 기본 도면) — 고객 사진은 아님 | api/backup.js `photoList`·`photos`, server/pg.js `scope.receiptKinds` | pages/settings/BackupPage.jsx |
| `overlapWarn` | 기사 시간 겹침 알림(같은 기사·팀, 1시간 안, 다른 집 — 막지 않고 물어봄) | api/schedule.js `findOverlaps`·`schedules.overlaps` | utils/overlap.js `confirmOverlap` → ScheduleManagement.jsx · ContractEditor.jsx |
| `signSnapshot` | 서명 당시 계약서 보관 — 사진 표 kind `signSnapshot`(계약마다 한 줄, 다시 서명하면 쌓임) | contracts.js `saveSignSnapshot`·`contracts.signSnapshots` | components/ContractViewModal.jsx |
| `fieldProduct` (부모 `drawingField`) | 기사 도면 [정보 보기]에서 제품 사진·사양 (금액 없음) | drawings.js `productLines`, `engineerApp.drawingLines` | components/FieldDrawings.jsx · ProductCard.jsx(고객 도면과 공통) |
| `photoThumb` (부모 `stepPhotos`) | 시공 사진 작은 미리보기 — 사진 줄의 `thumb`(저장소면 `-s.jpg`), 예전 사진은 원본으로 보임 | api/stepPhotos.js `thumbOk`·`storePathsOf`, server/pg.js | utils/image.js `thumbOf`, StepPhotos.jsx · EngineerSettle.jsx |
| `recentList` | 목록 최근 1년 | contracts.js `list` | ConsultHome.jsx |
| `customerDocs` | 고객 공개 문서 | api/customerDocs.js | components/CustomerDocsPanel.jsx |
| `contractReview` | 계약 검수 | contracts.js | ContractDetail.jsx `basicInfo` |
| `householdLinks` | 세대 참고 링크(30개) | contracts.js `cleanLinks` | ContractEditor.jsx |
| `customerHelp` · `customerScheduleText` | 고객 페이지 달력·상담 버튼 · 조명 시공일만 | contracts.js `customerApp` | CustomerApp.jsx |
| `customerLinkExpiry` · `customerLinkOnly` | 고객 링크 30일 · 링크로만 | contracts.js `customerLink`·`linkLogin`, services.js `auth` | ContractDetail.jsx |
| `taxRequest` (세부: `taxReqCash`·`taxReqInvoice`·`taxReqCert`·`taxReqExcel`·`taxIssueInfo`) | 현금영수증·세금계산서 요청 (고객 화면 `tax.kinds`·`tax.cert`) / `taxIssueInfo`: [발급 완료] 때 승인번호·금액·발급일 (`cleanIssueInfo`, 계약 `taxRequest.issueNo`·`issueAmount`·`issueDate`) | api/taxRequests.js, contracts.js `setTaxDone` | components/TaxRequestModal.jsx(`TaxDoneDialog`), CustomerLinkBox.jsx, ContractPage.jsx, CustomerApp.jsx |
| `photoArchive` | 시공 사진 정리 | api/photoArchive.js | pages/settings/PhotoArchivePage.jsx |
| `photoDrive` | 사진 드라이브 백업 (구글·원드라이브, 6개월마다 월별 ZIP) — 연결 열쇠는 `drive_links` 표에 암호화(화면·db 로 안 감), 작업 상태도 그 표 | api/photoDrive.js(`photoDrive.*`, gateway `driveGateway()`), server/drive.js(연결·ZIP·올리기·`runDue`), server/handler.js `driveCallback`·`driveCron`, api/rpc.js GET(`/api/drive-callback`·자동 실행·이어하기) | pages/settings/PhotoDrivePage.jsx |
| `photoDriveClean` | 드라이브에 올린 사진 서버에서 정리 (photoDrive 세부, 기본 꺼짐) — 올린 사진 번호는 `drive_links.data.backed`{'계약:회차': ids}, 시공일 N개월(1·3·6·12) 지난 것만, 정산 안 끝난 품목 사진은 남김 | api/photoDrive.js(`cleanSummary`·`clean`·`cleanCutoff`), server/drive.js(`backed`·`setBacked`) | pages/settings/PhotoDrivePage.jsx `CleanBox` |
| `photoHigh` | 시공 사진 고화질 (긴 변 2560px·약 700KB, 3장씩 보냄 — 화면만) | utils/image.js `SITE_PHOTO_HIGH`·`sitePhotoOptions` | components/StepPhotos.jsx · EngineerSettle.jsx |
| `callLog` | 상담내역 | services.js `callLogs` | App.jsx |
| `scheduleBoard` (세부: `scheduleTeamColor`·`scheduleWhoFilter`·`scheduleMemo`·`scheduleUnitInfo`) | 일정 달력 개선(팀 색·필터·메모·세대 정보) — 화면 변수 `teamColorOn`·`whoOn`·`memoOn`·`unitOn` | contracts.js `setScheduleMemo` | ScheduleManagement.jsx, MasterSettings.jsx(팀 색) |
| `scheduleLock` | 시공일·기사배정 권한 | contracts.js | ContractEditor.jsx |
| `quickLinks` | 바로가기 링크 | services.js `companies.saveQuickLinks`, `auth.me` | pages/settings/QuickLinksPage.jsx, App.jsx, EngineerApp.jsx |
| `contractCopy` | 계약 복사 | (화면만) utils/contract.js `copyPrefill` | ContractDetail.jsx, ContractPage.jsx `?copy=` |
| `engineerSettle` (세부: `settleInvoice`) | 기사 정산 / `settleInvoice`: 기사 세금계산서 발행 알림 (`engineerApp.invoiceIssued` → 정산 `settles[기사].invoice` → `settlements.checkInvoice`) | api/settlements.js | pages/SettlePage.jsx, components/EngineerSettle.jsx(`MySettle`), EngineerApp.jsx `/m/settle` |
| `cannedMessages` | 상담 문구 모음 (업체 `cannedMessages`, 그림은 사진 표 kind `cannedImage`·contractId `CANNED_SLOT`) | api/canned.js (`canned.*`), server/handler.js `CANNED_IMAGE_CALLS` | components/CannedMessages.jsx (`CannedButton`), App.jsx 상단 버튼 |
| `uiTidy` | 화면 보기 편하게 (기본 켜짐 · 화면만, 서버 함수 없음) — 휴대폰: 계약 검색 [조건 더보기]·상단 줄이기·메뉴 줄 흐림·지금 메뉴로 밀기·계약 상세 탭 한 줄 / 달력 기사 칸 이름+건수 / 노트북 계약 표 여백·도면 도구 이름·기사 빈 시공 칸 숨김·기사 상세시공 카드 `eng-line-cards`·현장 보고 맨 위·도급가 0원 안내 한 줄(EngineerSettle `noPrice`)·운영자 기능 창 묶음 접기(AccountManagement `FeatureSwitches` `openKids`·`closedGroups`) (점검 기록 `docs/UX-CHECK.md`) | — | App.jsx(`ui-tidy` 클래스·메뉴 밀기), components/SearchFilter.jsx(`filter-more`), ScheduleManagement.jsx(`sb-name`·`sb-n`), DrawingEditor.jsx(`railLabel`), EngineerApp.jsx(`steps`), App.css 끝 '화면 보기 편하게' |
| `drawingInfo` (부모 `drawings`, 기본 켜짐) | 도면 아이콘 정보: 설정 › 도면 아이콘 정보에서 아이콘 종류(12가지)마다 이름·설명·예시 사진 1장 → 사무실·기사·고객 도면에서 아이콘을 누르면 카드 (기사는 [설치 체크]/[정보 보기] 나눔). 글은 업체 `drawingInfo`, 사진은 사진 표 kind `drawingInfoPhoto`(contractId `DRAWING_INFO_SLOT`) | api/drawingInfo.js `list`·`photo`·`save`·`setPhoto`, contracts.js `customerApp.drawings` 의 `info`·`customerApp.drawingInfoPhoto`(자기 도면에 있는 종류만), handler `DRAWING_INFO_PHOTO_CALLS` | pages/settings/DrawingInfoPage.jsx, components/DrawingInfoCard.jsx, DrawingEditor.jsx(`iconInfo`·`infoApi`), FieldDrawings.jsx(`mode`), CustomerApp.jsx |
| `drawingDirect` (기본 켜짐 — 도면 기능 켠 업체) | 도면 PPT식 직접 조작 (컴퓨터 기준): 아이콘 모서리 손잡이로 크기(`icon.scale` 0.4~4)·위 손잡이로 자유 회전(Shift 15°) · 사각형·원 네 모서리 · Shift 로 선 끝 0/45/90° · 오른쪽 클릭 메뉴(복사·붙여넣기·복제·앞/뒤 순서·크기·90° 돌리기·뒤집기·잠금·지우기) · 크기 %·각도 ° 숫자 칸 · 단축키 Ctrl+]/[ · +/− · R · Ctrl+L · Shift+끌기 가로·세로로만(그냥 누르면 여러 개 고르기) · 글자 도구는 누른 자리에서 바로 쓰기, 글자 두 번 누르면 바로 고치기(`textEdit`·`commitText`) · 여러 개 오른쪽 클릭에 맞춤·같은 간격 | drawings.js `cleanScale`(꺼진 업체는 새 배율 못 넣음, 각도는 drawingRotate 또는 drawingDirect) | DrawingEditor.jsx(`direct`·`startIconHandle`·`openCtx`·`ctxMenu`·`orderItems`·`sizeItems`·`lockItems`, ShapeLayer `corners`, `DrawingIcon` `scale`), DrawingUx.jsx HelpCard, FieldDrawings.jsx·utils/drawingImage.js(배율), App.css 끝 'PPT식 직접 조작' |
| `easyLogin` (기본 꺼짐 — 업체 전용) | 쉬운 로그인: 어느 로그인 주소로 들어와도 계정 종류에 맞는 화면 칸으로 다시 로그인·이동(기사 → /m, 자재 담당만 → /material) · 직원·기사 초대 링크 `/업체/join/값`(7일·한 번만, 계정 `invite`, 목록엔 `invitedAt` 만) → 본인이 비밀번호(아이디 없는 기사는 아이디도) 정하고 바로 시작·앱 설치 안내 · 비밀번호 없이 계정 만들기 | services.js `auth.login`(easy 분기·`loginAs`)·`auth.inviteInfo`·`acceptInvite`·`users.invite`·`engineers.invite`(`findInvite`·`appKindOf`), core.js `publicUser`(invite 숨김), handler `LIGHT_TABLES` | utils/loginTarget.js(`targetApp`·`APP_PATH`), AuthContext.jsx `login`(칸 바꿔 다시 로그인), pages/JoinPage.jsx, components/InviteModal.jsx, AccountManagement.jsx(사용자관리 🔗 초대), MasterSettings.jsx·EngineerForm.jsx(기사 🔗 초대), routePages.js `join` |
| 로그인 화면 (기능 아님 — 모든 업체) | 화면별 색(일반 파랑·기사 주황·상담 초록·자재 청록) · 로고 56px · 비밀번호 보기/숨기기 · 틀리면 비밀번호 비우고 그 칸으로 · 꽉 찬 흰 로그인 버튼 · 없는 업체 주소면 입력 잠금 · 운영자 연락처 전화 연결 · 아이디 자동 대문자 끔 · 낱말 단위 줄바꿈 | — | pages/LoginPage.jsx(`login-${kind}`·`login-pw`·`badCode`), App.css 끝 '로그인 화면 다듬기' |
| `listColumns` | 계약 목록 보기 칸 고르기 (기본 켜짐 · 화면만) — [보기 칸 ▾]로 칸 숨김, 이 기기 localStorage `uffice.contractListHidden` 에 기억 | — | components/ContractTable.jsx(`LIST_COLUMNS`·`ColumnPicker`, 표 class `hide-칸`, 머리 `th[data-col]`), App.css 끝 '보기 칸 고르기' |
| `helpGuide` | 사용법 안내 버튼 (기본 켜짐 · 화면만) — 도면·자재 요청·기사정산·품목 완료 사진 제목 옆 [사용법 ?], 줄마다 기능 키로 숨김 | — | components/HelpButton.jsx(`HELP` 안내 글), MaterialPage·SettlePage·ContractDetail·ContractEditor·MaterialRequests·EngineerSettle 제목, App.css 끝 `help-guide` |
| `materialAppSuper` | 자재 담당 주소(/업체/material)에 운영자(super) 아이디로도 로그인 (materialApp 세부, 기본 켜짐) — 세션 `materialCo`, 자재 처리 권한만 가진 그 업체 직원처럼 | api/services.js `auth.login`, api/core.js `session()`·`superAsMaterial`, server/pg.js `resolveCompanyId` | pages/MaterialApp.jsx (그대로) |
| `materialRequest` | 자재 요청 | api/materials.js | pages/MaterialPage.jsx, components/MaterialRequests.jsx, ContractDetail.jsx `materialSection` |
| `materialApp` | 자재 담당 전용 주소 `/업체/material` (로그인 칸 'mat', 직원 + `material.manage`) | services.js `auth.login`(kind `material`), api/sessionSlots.js `SLOTS`, server/page.js `KINDS`, vercel.json | pages/MaterialApp.jsx, App.jsx `pathKind`, LoginPage.jsx, AccountManagement.jsx(사용자관리 [자재 담당 등록]) |
| `materialCalendar` | 특이 자재 달력 (상품 `special` → 시공일 달력·발송 체크 `specialShip`) | api/materials.js `specialMaterials` | components/SpecialMaterialCalendar.jsx, MaterialPage.jsx, MasterSettings.jsx(상품) |
| `stockShortage` | 계약 대비 재고 부족 (재고 품목 `productIds` × 앞으로 시공할 계약 수량) | services.js `stocks.shortage`·`saveItem` | pages/StockPage.jsx |
| `scheduleMemoNote` | 일정 메모 = 기사전달사항 (`engineerNote` 한 칸) | contracts.js `setScheduleMemo`, schedule.js `schedules.list` | components/ScheduleManagement.jsx `HouseholdInfo` |
| `toolEmbed` | 사내 도구 화면 안에서 열기 (바로가기 `embed`·HTML 파일 `htmlPath`) | services.js `companies.saveQuickLinks`·`toolUpload`·`toolHtml` | pages/settings/QuickLinksPage.jsx `ToolViewer` |
| `signTogether` | 조명·목공·전선 한 장으로 서명 | constants.js `signTogetherOf`, api/contracts.js `signBundle` | — |
| `unpaidFilter` | 잔금 남은 계약만 보기 (화면만) | — | pages/ContractPage.jsx `unpaid`·`rememberUnpaidOnly` |
| `todayBoard`·`dayBefore` | 오늘 할 일 화면 · 시공 전날 안내 (계약 `dayBefore`, 업체 `dayBeforeText`) | api/todayBoard.js | pages/TodayPage.jsx, components/DayBeforeNotice.jsx |
| `materialStockView` | 자재요청에서 남은 자재 창 | api/materials.js `stockBoard`·`canSeeStock`·`stockNeeds` | components/StockLeftModal.jsx, pages/MaterialPage.jsx |
| `todayAs` | 오늘 할 일에 안 끝난 AS | api/todayBoard.js `openAs` | pages/TodayPage.jsx |
| `scheduleNotice` | 기사님께 새·바뀐·빠진 일정 표시, [확인했어요] (계약 `engSeen`) | api/schedule.js `scheduleNoticesOf`·`engineerApp.scheduleNotices`·`ackSchedules` | components/ScheduleNotices.jsx, utils/engSeen.js, ContractDetail `EngSeen` |
| `estimate` | 견적서 (화면만, 등록 화면은 저장 전 내용으로) | — | components/EstimateModal.jsx |
| `stockOrder` | 부족한 자재 주문서 · 주문함 표시 (재고 품목 `ordered`, 입고하면 줄어듦) | services.js `stocks.setOrdered`·`arrived` | components/StockOrderModal.jsx, utils/stockOrder.js |
| `vendorContact` | 자재 거래처 연락 (업체 `vendors`, 재고 품목 `vendorId` → 주문서에서 거래처별 문자·전화, 자동 발송 아님) | services.js `stocks.vendors`·`saveVendors` | components/StockVendorsModal.jsx, StockOrderModal.jsx, pages/StockPage.jsx |
| `asWarranty` | AS 보증기간 무상·유상 표시 (업체 `warranty`: 구분·상품별 개월, 마지막 시공일부터, 접수일 기준) | utils/warranty.js, services.js `companies.saveWarranty`, schedule.js `asWarranty` | pages/settings/WarrantyPage.jsx, components/WarrantyChip.jsx (AsModal·ContractTable·ContractDetail·EngineerApp) |
| `workConfirm` | 시공 확인 서명 (계약 `workConfirm`, 그림은 사진 표 kind `workConfirm`) | api/workConfirm.js, `engineerApp.confirmWork`·`customerApp.confirmWork`·`contracts.workConfirmSign`·`clearWorkConfirm` | components/WorkConfirm.jsx, SignPad.jsx |

스위치 목록 원본: `constants.js` 의 `FEATURES` (세부 기능은 `parent: '큰 기능'` — `hasFeature` 가 큰 기능이 꺼지면 false, 세부 기본은 켜짐) / 운영자 켜고 끄기 화면: `pages/AccountManagement.jsx` 의 `FeatureSwitches`

## 3. 새 기능 체크리스트 (고칠 곳이 정해져 있음)
1. `constants.js` `FEATURES` 에 한 줄 — **켜진 상태로 넣기**: 모든 업체용 `on: true`, 아르떼용 `on: false, onFor: ['arte']` (아르떼만 자동으로 켜짐). 큰 기능이 꺼져 있으면 세부 기능도 꺼지니, 꼭 보여야 하면 꺼진 큰 기능 밑에 넣지 않기. 큰 기능 안의 작은 기능이면 `parent: '<큰 기능 키>', on: true` 로 세부 스위치 (운영자 화면에 큰 기능 아래 들여 보임)
2. 업무 로직 `api/<영역>.js` — 함수 첫 줄에 `authorize('<권한>')` + `requireFeature(db, user, '<키>')`, 끝에 `saveDb(db)`
3. 새 권한이면 `auth/permissions.js` `PERMISSIONS` 에 한 줄
4. `server/handler.js`
   - 새 서비스(새 묶음 이름)면 `SERVICES` + `api/remote.js` `SERVICE_NAMES` (기존 묶음에 함수만 늘리면 둘 다 필요 없음)
   - 읽기만 하면 `READ_ONLY`
   - 업체 표·일부 표만 필요하면 `LIGHT_TABLES` (`[]` = 업체 표만)
   - 사진·그림을 읽거나 지우면 `RECEIPT_CALLS`(첫 인자 = 계약 번호) 또는 `scope.receiptsFor` 줄 추가
   - 계약 하나만 다루면 `FOCUS_CALLS`
5. 화면: `currentHasFeature('<키>')` 로 숨김. 메뉴는 `App.jsx` 의 메뉴 목록(`/stats/…`·`/settings/…` 줄)에 `feature: '<키>'`
   - **새 첫 주소 단어**(예: `/materials`)를 만들면 `routePages.js` 의 `PAGES` 에 꼭 추가 — 빠지면 그 단어를 업체 코드로 읽음 (시험이 메뉴 주소를 검사함)
6. 계약에 새 칸: `contracts.js` `normalizeContractInput` · 목록에서 빼려면 `views.js` `LIST_DROP` · 수정로그 제외는 `audit.js` `SKIP` · 모양이 바뀌면 `seed.js` `migrate()`·`SCHEMA_VERSION`
7. 시험: `tests/server.test.js` 끝쪽에 `test('<기능 이름> (<키>): …')` — 꺼짐 403 → 켜고 동작 → `finally` 에서 `features: {}` 로 되돌림
8. 이 지도 2번 표·`CLAUDE.md` 파일 지도·`docs/ARTE.md` 에 한 줄

## 4. 자주 고치는 자리
- **계약 상세 화면** `pages/ContractDetail.jsx`: 탭(`tab === '시공관리'`·`'계약정보'`·`'계약자'`·`'상담내역'`)과 칸 변수 `basicInfo`·`drawingSection`·`materialSection`·`stepPhotoSection`·`workInfo`·`amountSection`·`progressSection` — 변수 이름으로 grep
  - 시공 도면은 **계약정보 탭** 아래 (미리보기 스크립트에서 탭을 먼저 눌러야 보임)
- **계약 등록·수정** `pages/ContractEditor.jsx`: `initialForm`, 칸은 `name="필드"` 로 grep
- **설정 메뉴** `App.jsx` `/settings/…` 목록 · **기초코드 표**(기사·팀·상품·아파트) `pages/settings/MasterSettings.jsx` 의 `MasterPage` (`columns`·`fields`·`extraActions`)
- **기사모바일 탭** `pages/EngineerApp.jsx` `TAB_OF` (`/m/off`·`/m/materials`·`/m/settle`)
- **사진·그림 저장**: 모두 `paymentReceipts` 표에 `kind` 로 구분 — `stepPhoto`·`drawing`·`productPhoto`(contractId 0)·`aptPlan`(contractId = -아파트번호)·`contractPaper`·`asPhoto`. 서버는 `scope.receiptsFor` 의 계약 번호 것만 읽음
- **운영자 화면** `pages/AccountManagement.jsx` (업체 수정 창·`FeatureSwitches`)
- **주소 해석** `router.js`(업체 코드 붙이기)·`routePages.js`(화면 이름 목록 — 서버 `server/page.js`·업체 코드 금지 목록도 같이 씀) · 업체 코드 없이 친 주소는 `App.jsx` `MoveToCompany` 가 마지막으로 쓴 업체 주소로 옮김
- **예시 글('예: …')·기본값의 조명/줄눈 구분**: `constants.js` `EXAMPLES`·`exampleText(key)`·`isLightingCompany`(업체 시공 구분에 '조명'이 있으면) — 자재 기본 목록 `scheduleSettingsOf`, 직책 `positionsFor`, 가져오기 양식 `utils/importTemplates.js` (`npm run templates --prefix frontend` 로 `{kind}-lighting.xlsx` 도 만듦)
- **CSS**: `App.css` 한 파일 — 클래스 이름으로 grep 후 그 근처에 추가

## 5. 확인 방법
- 시험: `pg_ctlcluster 16 main start` 후 `TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/uffice_test npm test` (시험 계정: 운영자 `super`/`super-test-1234`, 업체 `admin`/`admin1234`, 기사 `gong`/`gong1234`)
- 빌드: `cd frontend && npx vite build`
- 미리보기(데모, 브라우저 저장): `cd frontend && setsid npx vite preview --port 4173` → `http://localhost:4173/thegood`
  - 데모 계정: `admin`/`admin1234`, 운영자 `super`/`super1234`
  - 데모에서 기능 켜기: localStorage `uffice.db.v1` 의 `companies[].features` 를 고친 뒤 새로고침
  - Playwright: `/opt/node22/lib/node_modules/playwright/index.mjs`, 누를 칸은 화면 안으로 스크롤 먼저
