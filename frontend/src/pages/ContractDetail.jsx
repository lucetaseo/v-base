// 계약 상세 화면 — 탭: 계약정보(기본정보·도면) / 계약자(같은 계약자의 다른 현장) / 시공관리(시공 목록·입금·AS·사진) / 상담내역
// 자재 요청·실물 계약서 사진·알림톡·계약서 보기도 여기서
import React, { useCallback, useEffect, useState, useRef } from 'react';
import PhotoPickButton from '../components/CameraButton.jsx';
import { apartments, contracts as contractApi, materials as materialsApi } from '../api/index.js';
import { ContractMaterials } from '../components/MaterialRequests.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { BRANDS, currentHasFeature, currentWorkCategories } from '../constants.js';

const TALK_BRAND_ORDER = ['더좋은집', '더스타트']; // 상세시공 알림톡 버튼: 더좋은집이 위 (PC·태블릿·모바일 공통)
import { calcAmounts, isRefund, kindBreakdown, sumAmounts, timeLabel } from '../utils/contract.js';
import { formatAddress, won } from '../utils/format.js';
import WarrantyChip from '../components/WarrantyChip.jsx';
import AsModal, { sendAs } from '../components/AsModal.jsx';
import KakaoModal from '../components/KakaoModal.jsx';
import PaymentModal from '../components/PaymentModal.jsx';
import DiscountModal from '../components/DiscountModal.jsx';
import { backdrop } from '../utils/backdrop.js';
import ContractViewModal from '../components/ContractViewModal.jsx';
import StatementModal from '../components/StatementModal.jsx';
import EstimateModal from '../components/EstimateModal.jsx';
import { WorkConfirmOffice } from '../components/WorkConfirm.jsx';
import { engSeenState } from '../utils/engSeen.js';
import CustomerDocsPanel from '../components/CustomerDocsPanel.jsx';
import { PLAN_ACCEPT } from '../utils/planFile.js';
import { PAPER_MAX } from '../components/PaperPhotos.jsx';
import PhotoViewer from '../components/PhotoViewer.jsx';
import StepPhotos from '../components/StepPhotos.jsx';
import DrawingEditor from '../components/DrawingEditor.jsx';
import DrawingNotice from '../components/DrawingNotice.jsx';
import LineItems from '../components/LineItems.jsx';
import MapLink from '../components/MapLink.jsx';
import WorkRecord from '../components/WorkRecord.jsx';
import { compressImage } from '../utils/image.js';
import { CustomerLinkBox, TaxRequestLine } from '../components/CustomerLinkBox.jsx';
import HelpButton from '../components/HelpButton.jsx';
import ContractSettle from '../components/ContractSettle.jsx';

const CIRCLED = ['①', '②', '③', '④'];
// 날짜나 기사가 들어간 차수만 보여 줌 (빈 ②③④ 줄 숨김). 하나도 없으면 ① 한 줄만.
const usedRounds = (schedules = []) => {
  const used = [0, 1, 2, 3].filter((i) => schedules[i]?.date || schedules[i]?.assigneeName);
  return used.length ? used : [0];
};
// 기사님이 이 일정을 확인했는지 (기능 scheduleNotice) — 오늘 이후 배정된 회차만
function EngSeen({ c, i }) {
  const state = currentHasFeature('scheduleNotice') ? engSeenState(c, i) : '';
  if (!state) return null;
  return <span className={`eng-seen ${state}`}>{state === 'ok' ? '✓ 기사 확인' : '확인 전'}</span>;
}
// 상세 화면의 탭 이름
const TABS = ['계약정보', '계약자', '시공관리', '상담내역'];

// 현장 주소 한 줄 (아파트 동·호)
const siteText = (c) =>
  [c.aptName, c.dong && `${c.dong}동`, c.ho && `${c.ho}호`, c.aptType && `타입 : ${c.aptType}`, c.area && `평 : ${c.area}`]
    .filter(Boolean)
    .join(' ');

// AS 회차 이력 (예전 asInfo 하나만 있던 계약도 1회로)
const asLogsOf = (c) => c.asLogs || (c.asInfo ? [c.asInfo] : []);

// 일정 한 줄: 날짜(시간)
const scheduleLine = (s) => (s?.date ? `${s.date}(${timeLabel(s) || '무관'})` : '');

// 계약 상세: 같은 계약자·같은 현장의 시공들을 한 화면에서 관리
//   onEdit(contract)          시공 수정 (계약서 작성 화면)
//   onNewWork(contract)       같은 현장에 시공 추가
//   onOpenGroup(contractId)   다른 현장 계약으로 이동 (계약자 탭)
//   initialTab                처음 열 탭 (상담홈의 [상담내역] → '상담내역')
//   focus                     'progress' 면 진행상황(기사 시공 기록)으로 바로 스크롤 (시공 기록 [자세히 보기])
export default function ContractDetail({ contractId, initialTab, focus, onBack, onEdit, onNewWork, onCopy, onOpenGroup, engineers = [] }) {
  const { company, can, handleError } = useAuth();
  // 다른 사람 계약('본인 계약만' 실장): 보기만 — 서버가 readOnly 로 알려 줌
  const canDo = (perm, c = selected) => can(perm) && !c?.readOnly;
  const brands = company?.brands?.length ? company.brands : BRANDS;
  // 알림톡 버튼: 왼쪽 계약완료 / 오른쪽 기사배정, 위 더스타트 / 아래 더좋은집 (신화홈케어 등 다른 브랜드는 제외)
  const talkBrands = TALK_BRAND_ORDER.filter((b) => brands.includes(b)).length ? TALK_BRAND_ORDER.filter((b) => brands.includes(b)) : brands;
  const [tab, setTab] = useState(TABS.includes(initialTab) ? initialTab : '시공관리');
  const [data, setData] = useState(null);
  const [asTarget, setAsTarget] = useState(null); // AS 접수 창을 띄운 시공
  const [selectedId, setSelectedId] = useState(contractId);
  const [payTargetId, setPayTargetId] = useState(null);
  const [paymentModal, setPaymentModal] = useState(null); // { contract, payment? }
  const [discountTarget, setDiscountTarget] = useState(null);
  const [receiptView, setReceiptView] = useState(null); // { images: [{id, image}], title }
  const [kakao, setKakao] = useState(null); // { contract, template, brand }
  const [viewId, setViewId] = useState(null);
  const [statementOf, setStatementOf] = useState(null); // 거래명세서 (기능 statement)
  // 탭 줄 [도면 추가]: 고른 파일을 [계약정보] 탭의 도면 편집에 넘김
  const drawingRef = useRef(null);
  const [pendingDrawing, setPendingDrawing] = useState(null);
  const [dwgList, setDwgList] = useState(null); // 도면 편집이 마지막으로 불러온 목록 { id: 계약, list } (확정 수)
  const pickDrawingFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setTab('계약정보');
    setPendingDrawing(file);
  };
  useEffect(() => {
    // 넘겨받은 도면 파일이 있으면 [계약정보] 탭의 도면 편집에 넣고 그 자리로 스크롤
    if (!pendingDrawing || tab !== '계약정보' || !drawingRef.current) return;
    drawingRef.current.addFile(pendingDrawing);
    setTimeout(() => document.querySelector('.dwg')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); // 도면 칸으로 내려감
    setPendingDrawing(null);
  }, [pendingDrawing, tab]);
  const [estimateOf, setEstimateOf] = useState(null); // 견적서를 볼 계약 (기능 estimate)
  const [asPhotos, setAsPhotos] = useState(null); // AS 사진 크게 보기 { images, title }
  // AS 회차 사진 불러와 크게 보기
  const openAsPhotos = async (id, index) => {
    try {
      const list = await contractApi.asPhotos(id, index);
      if (!list.length) return alert('저장된 AS 사진이 없습니다.');
      setAsPhotos({ images: list.map((r) => r.image), title: `AS ${index + 1}회 사진` });
    } catch (e) {
      handleError(e);
    }
  };
  const [noteText, setNoteText] = useState('');
  const [noteTarget, setNoteTarget] = useState(contractId);
  // 시공 기록 [자세히 보기]로 들어오면 불러온 뒤 진행상황 위치로 이동 (한 번만)
  const focused = useRef(false);
  useEffect(() => {
    if (focus !== 'progress' || !data || focused.current) return;
    focused.current = true;
    requestAnimationFrame(() => document.getElementById('work-progress')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, [focus, data]);

  const load = useCallback(async () => {
    try {
      const d = await contractApi.group(contractId);
      setData(d);
      setSelectedId((prev) => (d.contracts.some((c) => c.id === prev) ? prev : d.selectedId));
      setPayTargetId((prev) => (d.contracts.some((c) => c.id === prev) ? prev : d.selectedId));
    } catch (e) {
      handleError(e);
      onBack();
    }
  }, [contractId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // 처음 열 때 계약 불러오기
    load();
  }, [load]);

  if (!data) return <div className="page-card page-loading">불러오는 중...</div>;

  const list = data.contracts;
  const selected = list.find((c) => c.id === selectedId) || list[0];
  const showAmount = can('contract.amount') && !selected?.readOnly; // 다른 사람 계약은 금액 가림
  const head = selected;
  const a = calcAmounts(selected);

  // 작업 하나 실행 → 성공하면 알림 + 다시 불러오기, 실패하면 오류 안내 (여러 버튼 공통)
  const run = async (fn, okMsg) => {
    try {
      await fn();
      if (okMsg) alert(okMsg);
      await load();
    } catch (e) {
      handleError(e);
    }
  };

  // 시공 하나를 휴지통으로 (마지막 하나면 목록으로)
  const removeWork = (c) => {
    if (!window.confirm(`[${c.category}] 시공(No.${c.no})을 휴지통으로 이동하시겠습니까?`)) return;
    run(async () => {
      await contractApi.moveToTrash([c.id]);
      if (list.length === 1) onBack();
    });
  };

  // AS 접수(접수 창 — 처음이면 AS관리로 옮기고, 이미 AS관리면 다음 회차) / AS 완료(AS관리에 그대로)
  const finishAs = (c) => {
    if (!window.confirm(`[${c.category}] 시공(No.${c.no})의 AS를 완료 처리하시겠습니까?`)) return;
    run(() => contractApi.setAs([c.id], false), 'AS 완료로 표시했습니다.');
  };

  // 입금 등록/수정 저장
  const savePayment = async (form) => {
    const { contract, payment } = paymentModal;
    try {
      if (payment) await contractApi.updatePayment(contract.id, payment.id, form);
      else await contractApi.addPayment(contract.id, form);
      setPaymentModal(null);
      await load();
    } catch (e) {
      handleError(e);
    }
  };

  // 할인 적용: 오류는 창 안에 표시되도록 그대로 던짐
  const saveDiscount = async (form) => {
    await contractApi.setDiscount(discountTarget.id, form);
    setDiscountTarget(null);
    await load();
  };

  // 입금 영수증 사진 크게 보기
  const openReceipt = async (contract, p) => {
    try {
      const r = await contractApi.receipt(contract.id, p.id);
      setReceiptView({ images: r.images || [{ id: 0, image: r.image }], title: `${p.date} ${contract.category} ${p.kind} ${won(p.amount)}원 (${p.method})` });
    } catch (e) {
      handleError(e);
    }
  };

  // 입금 한 건 삭제
  const removePayment = (contract, p) => {
    if (!window.confirm(`${p.date} ${p.kind} ${won(p.amount)}원 입금 내역을 삭제하시겠습니까?`)) return;
    run(() => contractApi.removePayment(contract.id, p.id));
  };

  const payments = list
    .flatMap((c) => (c.payments || []).map((p) => ({ ...p, contract: c })))
    .sort((x, y) => y.date.localeCompare(x.date) || (y.createdAt || '').localeCompare(x.createdAt || ''));

  const progress = list.flatMap((c) =>
    c.schedules
      .map((s, i) => ({ c, s, i }))
      .filter(({ s }) => s.mobileStatus || (c.status === '시공완료' && s.date)),
  );

  // ---------------- 탭별 화면 ----------------
  const toggleReview = async (done) => {
    if (!done && !window.confirm('점검 완료를 취소할까요?')) return;
    try {
      await contractApi.setReview(selected.id, done);
      await load();
    } catch (e) {
      handleError(e);
    }
  };

  // [계약정보] 탭: 계약 기본 정보 · 시공 도면 · 실물 계약서 사진
  const basicInfo = (
    <>
      <h3 className="form-section-title">&gt; 계약정보</h3>
      <table className="info-grid">
        <tbody>
          <tr>
            <th>고객명</th>
            <td>{head.customerName}</td>
            <th>전화번호</th>
            <td>
              {head.customerPhone}
              {head.customerPhone2 && Number(head.primaryPhone) !== 2 && <span className="primary-star" title="주 연락처"> ★</span>}
              {head.customerPhone2 && (
                <div className="sub-text">
                  {head.customerPhone2}
                  {Number(head.primaryPhone) === 2 && <span className="primary-star" title="주 연락처"> ★</span>}
                </div>
              )}
            </td>
            <th>브랜드</th>
            <td>{head.brand}</td>
          </tr>
          <tr>
            <th>계약일</th>
            <td>{head.contractDate}</td>
            <th>계약담당</th>
            <td>{head.ownerName}</td>
            <th>현장</th>
            <td>
              {siteText(head)} <MapLink name={head.aptName} />
            </td>
          </tr>
          <tr>
            <th>입주예정일</th>
            <td>{head.moveInDate}</td>
            <th>세금계산서</th>
            <td>{head.taxInvoice}</td>
            <th>현금영수증</th>
            <td>{head.cashReceipt}</td>
          </tr>
          {/* 예전 프로그램의 '기타사항'(계약메모·서비스)은 화면에 보이지 않게 — 기록(memo)은 그대로 보관 */}
          <tr>
            <th>고객 참고사항</th>
            <td colSpan={5} className="pre-wrap">
              {selected.customerNote}
              {selected.customerNote && <span className="sub-text"> (계약서에 고객에게 표시됨)</span>}
            </td>
          </tr>
          {(selected.links || []).length > 0 && (
            <tr>
              <th>참고 링크</th>
              <td colSpan={5}>
                {selected.links.map((l, i) => (
                  <a key={i} className="household-link" href={l.url} target="_blank" rel="noreferrer noopener">
                    🔗 {l.title}
                  </a>
                ))}
              </td>
            </tr>
          )}
          {currentHasFeature('taxRequest') && selected.taxRequest && (
            <tr>
              <th>고객 요청</th>
              <td colSpan={5}>
                <TaxRequestLine contract={selected} canEdit={canDo('contract.edit') && !selected.deletedAt} onChanged={load} onError={handleError} />
              </td>
            </tr>
          )}
          {currentHasFeature('customer') && !selected.deletedAt && (
            <tr>
              <th>고객 링크</th>
              <td colSpan={5}>
                <CustomerLinkBox key={selected.id} contractId={selected.id} canRenew={canDo('contract.edit')} onError={handleError} visits={selected.customerVisits} />
              </td>
            </tr>
          )}
          {currentHasFeature('contractReview') && (
            <tr>
              <th>검수</th>
              <td colSpan={5}>
                {selected.review ? (
                  <span className="review-done">
                    ✔ 점검 완료 — {selected.review.byName} · {new Date(selected.review.at).toLocaleString('ko-KR')}
                  </span>
                ) : (
                  <span className="text-orange">점검 전 (실물 계약서와 입력값을 대조한 뒤 [점검 완료]를 눌러 주세요)</span>
                )}{' '}
                {canDo('contract.edit') && !selected.deletedAt && (
                  <button type="button" className={selected.review ? 'btn-link' : 'btn-dark-sm'} onClick={() => toggleReview(!selected.review)}>
                    {selected.review ? '점검 완료 취소' : '점검 완료'}
                  </button>
                )}
              </td>
            </tr>
          )}
          <tr>
            <th>실물 계약서</th>
            <td colSpan={5}>
              <PaperPanel key={`${selected.id}:${selected.paperPhotoCount || 0}`} contract={selected} canEdit={canDo('contract.edit') && !selected.deletedAt} onChanged={load} />
            </td>
          </tr>
        </tbody>
      </table>
    </>
  );

  // 시공 사진 (기능 stepPhotos): 고른 시공의 회차마다 — 날짜가 있거나 사진이 있는 회차 (①은 항상)
  const stepPhotoApi = selected && {
    list: (i) => contractApi.stepPhotos(selected.id, i),
    add: (i, photos) => contractApi.addStepPhotos(selected.id, i, photos),
    remove: (photoId) => contractApi.removeStepPhoto(selected.id, photoId),
    update: (photoId, note) => contractApi.updateStepPhoto(selected.id, photoId, note),
  };
  // 시공 도면 (기능 drawings): 고른 시공의 층별 도면 + 조명 아이콘
  const drawingSection = selected && currentHasFeature('drawings') && (
    <>
      <h3 className="form-section-title">
        &gt; 시공 도면 — {selected.category}
        <HelpButton topic="drawing" />
        {/* 기사 설치 체크 (기능 drawingField): 도면 아이콘 중 설치 완료 수 */}
        {currentHasFeature('drawingField') &&
          dwgList?.id === selected.id &&
          (() => {
            const n = (dwgList.list || []).reduce(
              (a, d) => {
                const ids = new Set((d.icons || []).map((ic) => ic.id));
                return { done: a.done + Object.keys(d.installed || {}).filter((id) => ids.has(id)).length, total: a.total + ids.size };
              },
              { done: 0, total: 0 },
            );
            return n.total > 0 && <span className="dwg-install-sum">✓ 기사 설치 {n.done}/{n.total}</span>;
          })()}
      </h3>
      {/* 고객·기사에게 보이는지 안내 (기능 drawingNotice) */}
      {currentHasFeature('drawingNotice') && dwgList?.id === selected.id && <DrawingNotice drawings={dwgList.list} schedules={selected.schedules} />}
      <DrawingEditor
        ref={drawingRef}
        key={selected.id}
        api={{
          list: () => contractApi.drawings(selected.id),
          save: (d) => contractApi.saveDrawing(selected.id, d),
          remove: (drawingId) => contractApi.removeDrawing(selected.id, drawingId),
          confirm: (drawingId, on) => contractApi.confirmDrawing(selected.id, drawingId, on),
          ...(currentHasFeature('drawingCopy')
            ? {
                sources: (q) => contractApi.drawingSources(selected.id, { q }),
                copy: (fromId, opts) => contractApi.copyDrawings(selected.id, fromId, opts),
                preview: (fromId) => contractApi.drawings(fromId),
              }
            : {}),
          ...(currentHasFeature('aptTypePlans')
            ? {
                typePlans: () => contractApi.typePlans(selected.id),
                typeImages: (aptId, typeId) => apartments.planImages(aptId, typeId),
                copyType: (aptId, typeId, opts) => contractApi.copyTypePlans(selected.id, aptId, typeId, opts),
                saveAsType: (drawingId, opts) => contractApi.saveAsTypePlan(selected.id, drawingId, opts),
              }
            : {}),
        }}
        quoteLink={() => onEdit(selected, { quote: true })}
        helper={currentHasFeature('drawingTools')}
        confirmable={currentHasFeature('drawingConfirm')}
        onListChange={(l) => setDwgList({ id: selected.id, list: l })}
        lines={selected.lineItems || []}
        canEdit={canDo('contract.edit', selected) && !selected.deletedAt}
        onError={handleError}
      />
    </>
  );

  // 자재 요청 (기능 materialRequest): 이 계약의 요청 · 사무실도 요청 · 처리 권한이면 상태 바꾸기
  const materialApi = selected && {
    list: () => materialsApi.list({ state: '', contractId: selected.id }),
    create: (input) => materialsApi.create(selected.id, input),
    update: (r, patch) => materialsApi.update(selected.id, r.id, patch),
    // 도면 수량으로 채우기 (기능 drawingMaterial)
    ...(currentHasFeature('drawings') && currentHasFeature('drawingMaterial') ? { drawingItems: () => materialsApi.drawingItems(selected.id) } : {}),
  };
  // 계약 안에서 기사 정산 (기능 settleInContract, 권한 settle.manage)
  const settleSection = selected && !selected.deletedAt && !selected.readOnly && can('settle.manage') && currentHasFeature('engineerSettle') && currentHasFeature('settleInContract') && (
    <ContractSettle key={`settle${selected.id}`} contractId={selected.id} onError={handleError} />
  );
  const materialSection = selected && currentHasFeature('materialRequest') && !selected.deletedAt && (
    <ContractMaterials key={selected.id} api={materialApi} schedules={selected.schedules || []} side="office" canStatus={can('material.manage')} onError={handleError} />
  );

  // 시공 확인 서명 (기능 workConfirm)
  const confirmSection = selected && currentHasFeature('workConfirm') && !selected.deletedAt && selected.status !== '취소' && (
    <WorkConfirmOffice key={`wc${selected.id}`} contract={selected} canEdit={canDo('contract.edit', selected)} onChanged={load} onError={handleError} />
  );

  const stepPhotoSection = selected && currentHasFeature('stepPhotos') && (
    <>
      <h3 className="form-section-title">&gt; 시공 사진 — {selected.category}</h3>
      {(selected.schedules || [])
        .map((s, i) => ({ s, i }))
        .filter(({ s, i }) => i === 0 || s.date || s.photoCount || s.photosArchived)
        .map(({ s, i }) => (
          <StepPhotos
            key={`${selected.id}-${i}`}
            api={stepPhotoApi}
            stepIndex={i}
            label={`${CIRCLED[i]} ${i + 1}차${s.date ? ` (${s.date})` : ''}`}
            count={s.photoCount || 0}
            archived={s.photosArchived || null}
            canUpload={canDo('contract.edit', selected)}
            canDelete={() => canDo('contract.edit', selected)}
            onError={handleError}
          />
        ))}
    </>
  );

  // 시공정보 칸 (일정·담당·금액)
  const workInfo = (
    <>
      <h3 className="form-section-title">&gt; 시공정보 — No.{selected.no ?? '-'} {selected.category}</h3>
      <table className="info-grid">
        <tbody>
          <tr>
            <th>구분</th>
            <td>
              {selected.category}({selected.receptionType})
            </td>
            <th>시공종류</th>
            <td>{selected.workType}</td>
            <th>시공상태</th>
            <td>
              {selected.status}
              {selected.status === '시공완료' && selected.completedDate && ` (${selected.completedDate})`}
              {selected.status === '취소' && ` (${selected.canceledDate} ${selected.cancelReason})`}
              {currentHasFeature('as') && selected.status === '시공완료' && <div><WarrantyChip contract={selected} prefix="AS" /></div>}
            </td>
          </tr>
          <tr>
            <th>시공 등록</th>
            <td colSpan={2}>
              {usedRounds(selected.schedules).map((i) => (
                <div key={i}>
                  {CIRCLED[i]} : {scheduleLine(selected.schedules[i]) || '미정'}
                </div>
              ))}
            </td>
            <th>시공담당</th>
            <td colSpan={2}>
              {usedRounds(selected.schedules).map((i) => (
                <div key={i}>
                  {CIRCLED[i]} : {selected.schedules[i]?.assigneeName || '미배정'} <EngSeen c={selected} i={i} />
                  {selected.schedules[i]?.mobileStatus && <span className="mobile-chip">{selected.schedules[i].mobileStatus}</span>}
                </div>
              ))}
            </td>
          </tr>
          <tr>
            <th>패키지</th>
            <td colSpan={3}>
              <LineItems lines={(selected.lineItems || [])} kind="패키지" showTotal={showAmount && currentHasFeature('lineAmounts')} />
            </td>
            <th>추가시공품목</th>
            <td>
              <LineItems lines={(selected.lineItems || [])} kind="추가시공품목" extra={selected.items} showTotal={showAmount && currentHasFeature('lineAmounts')} />
            </td>
          </tr>
          {showAmount && (
            <tr>
              <th>계약금액</th>
              <td colSpan={5}>
                <div className="amount-line">
                  <span>실계약금 <b>{won(a.actual - a.canceled)}원</b></span>
                  <span>입금 <b>{won(a.paid - a.refund)}원</b>{kindBreakdown(a.byKind, won) && <small> ({kindBreakdown(a.byKind, won)})</small>}</span>
                  <span className={a.balance > 0 ? 'text-red' : 'text-done'}>남은 잔금 <b>{won(a.balance)}원</b></span>
                </div>
                <div className="sub-text">
                  시공금액 {won(a.total)}원 · 할인 {won(a.discount)}원 · 상품권 {won(a.voucher)}원
                  {selected.discountReason && ` (할인사유: ${selected.discountReason})`}
                  {a.canceled > 0 && ` · 매출취소 ${won(a.canceled)}원`}
                  {a.refund > 0 && ` · 환불 ${won(a.refund)}원`}
                </div>
              </td>
            </tr>
          )}
          <tr>
            <th>기사전달사항</th>
            <td colSpan={5} className="pre-wrap">{selected.engineerNote}</td>
          </tr>
          <tr>
            <th>상담내역</th>
            <td colSpan={5}>
              {data.notes.slice(0, 3).map((n) => (
                <div key={`${n.contractId}-${n.id}`}>
                  <span className="sub-text">{new Date(n.at).toLocaleDateString('ko-KR')} {n.byName}</span> {n.text}
                </div>
              ))}
            </td>
          </tr>
          <tr>
            <th>고객상담</th>
            <td colSpan={5} className="pre-wrap">{selected.happyCallMemo}</td>
          </tr>
        </tbody>
      </table>
    </>
  );

  // [시공관리] 탭: 같은 현장의 시공들 — 회차별 일정·입금·AS·사진
  const workList = (
    <>
      <h3 className="form-section-title">&gt; 상세시공</h3>
      <div className="table-responsive">
        <table className="detail-table">
          <thead>
            <tr>
              <th>번호</th>
              <th>구분</th>
              <th>패키지</th>
              <th>추가시공품목</th>
              <th>시공 등록</th>
              <th>시공기사</th>
              {currentHasFeature('alimtalk') && <th>알림톡</th>}
              <th>관리</th>
            </tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <tr
                key={c.id}
                className={`selectable-row ${c.id === selected.id ? 'selected-row' : ''}`}
                onClick={() => setSelectedId(c.id)}
                title="누르면 아래 시공정보에 표시됩니다"
              >
                <td>{c.no ?? '-'}</td>
                <td className="nowrap">
                  {c.category} - {c.workType}
                  {c.status === '취소' && <div className="text-red sub-text">취소</div>}
                  {c.asAt && <div className="as-chip">{asLogsOf(c).some((l) => !l.doneAt) ? 'AS 처리중' : 'AS 완료'}</div>}
                  {asLogsOf(c).map((l, i) => (
                    <div key={i} className={`sub-text as-request ${l.doneAt ? 'done' : ''}`}>
                      AS {i + 1}회 {l.date} · {l.request}
                      {l.doneAt && ` (완료 ${l.doneAt})`}
                      {l.engineerName && ` · 담당 ${l.engineerName}`}
                      {!l.doneAt && l.engineerName && (l.visitDate ? ` · 방문 ${l.visitDate}${l.visitTime ? ` ${l.visitTime}` : ''}` : ' · 방문일 미정')}
                      {l.mobileStatus && ` · 기사 보고: ${l.mobileStatus}${l.mobileMemo ? ` (${l.mobileMemo})` : ''}`}
                      {!l.doneAt && <div><WarrantyChip short contract={c} date={l.date} prefix="접수일 기준" /></div>}
                      {l.photoCount > 0 && (
                        <button
                          type="button"
                          className="btn-receipt as-photo-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            openAsPhotos(c.id, i);
                          }}
                        >
                          📷 사진 {l.photoCount}장
                        </button>
                      )}
                    </div>
                  ))}
                </td>
                <td className="text-left">
                  <LineItems lines={c.lineItems} kind="패키지" withDetail={false} />
                </td>
                <td className="text-left items-cell">
                  <LineItems lines={c.lineItems} kind="추가시공품목" withDetail={false} extra={c.items} />
                </td>
                <td className="text-left nowrap">
                  {usedRounds(c.schedules).map((i) => (
                    <div key={i}>
                      {CIRCLED[i]} {scheduleLine(c.schedules[i]) || '미정'}
                    </div>
                  ))}
                </td>
                <td className="text-left nowrap">
                  {usedRounds(c.schedules).map((i) => (
                    <div key={i}>
                      {CIRCLED[i]} : {c.schedules[i]?.assigneeName || '미배정'} <EngSeen c={c} i={i} />
                    </div>
                  ))}
                </td>
                {currentHasFeature('alimtalk') && (
                  <td onClick={(e) => e.stopPropagation()}>
                    <div className="talk-btn-grid">
                      {talkBrands.map((b) =>
                        ['계약완료', '기사배정'].map((t) => (
                          <button key={t + b} type="button" className={`btn-talk-sm ${b === '더스타트' ? 'brand-start' : ''}`} onClick={() => setKakao({ contract: c, template: t, brand: b })}>
                            💬 {t}({b})
                          </button>
                        )),
                      )}
                    </div>
                  </td>
                )}
                <td onClick={(e) => e.stopPropagation()}>
                  <div className="row-actions">
                    {canDo('contract.edit', c) && (
                      <button type="button" className="btn-dark-action" onClick={() => onEdit(c)}>수정</button>
                    )}
                    {canDo('contract.edit', c) && currentHasFeature('as') && (
                      <button type="button" className="btn-outline-action" onClick={() => setAsTarget(c)}>
                        {c.asAt ? 'AS 추가 접수' : 'AS 접수'}
                      </button>
                    )}
                    {canDo('contract.edit', c) && currentHasFeature('as') && c.asAt && asLogsOf(c).some((l) => !l.doneAt) && (
                      <button type="button" className="btn-outline-action" onClick={() => finishAs(c)}>
                        AS 완료
                      </button>
                    )}
                    {canDo('contract.delete', c) && (
                      <button type="button" className="btn-dark-action" onClick={() => removeWork(c)}>삭제</button>
                    )}
                    <button type="button" className="btn-outline-action" onClick={() => setViewId(c.id)}>계약서</button>
                    {currentHasFeature('estimate') && can('contract.amount') && !c.readOnly && (
                      <button type="button" className="btn-outline-action" onClick={() => setEstimateOf(c)}>견적서</button>
                    )}
                    {currentHasFeature('statement') && can('contract.amount') && !c.readOnly && (
                      <button type="button" className="btn-outline-action" onClick={() => setStatementOf(c)}>거래명세서</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {can('contract.create') && (
        <div className="section-actions">
          <span className="add-work-label">같은 고객에 시공 추가</span>
          {currentWorkCategories().map((cat) => (
            <button key={cat} type="button" className="btn-dark-lg sm add-work-btn" onClick={() => onNewWork(head, cat)}>
              + {cat}
            </button>
          ))}
          {onCopy && currentHasFeature('contractCopy') && (
            <button type="button" className="btn-outline-action" onClick={() => onCopy(selected)} title={`No.${selected.no} ${selected.category} 계약을 품목·금액·메모까지 같은 내용으로 새로 작성 (입금·일정·서명·사진은 빼고)`}>
              📄 계약 복사
            </button>
          )}
        </div>
      )}
    </>
  );

  const sum = sumAmounts(list);
  const amountSection = showAmount && (
    <>
      <h3 className="form-section-title">&gt; 시공내역 · 금액</h3>
      <div className="amount-cards">
        <div className="amount-card">
          <span>총 계약금액</span>
          <b>{won(sum.actual - sum.canceled)}원</b>
          <small>{list.length}개 시공{sum.discount + sum.voucher > 0 ? ` · 할인 ${won(sum.discount + sum.voucher)}원` : ''}</small>
        </div>
        <div className="amount-card">
          <span>입금</span>
          <b>{won(sum.paid - sum.refund)}원</b>
          <small>{kindBreakdown(sum.byKind, won) || '입금 없음'}{sum.refund > 0 ? ` · 환불 ${won(sum.refund)}` : ''}</small>
        </div>
        <div className={`amount-card ${sum.balance > 0 ? 'due' : 'done'}`}>
          <span>남은 잔금</span>
          <b>{won(sum.balance)}원</b>
          <small>{sum.balance > 0 ? '시공 전·후 받을 금액' : '완납'}</small>
        </div>
      </div>
      <div className="table-responsive">
        <table className="detail-table amount-table">
          <thead>
            <tr>
              <th>선택</th>
              <th>구분</th>
              <th>실계약금액</th>
              <th>계약금</th>
              <th>중도금</th>
              <th>잔금</th>
              <th>입금 합계</th>
              <th>남은 잔금</th>
            </tr>
          </thead>
          <tbody>
            {list.map((c) => {
              const x = calcAmounts(c);
              return (
                <tr key={c.id} className={`selectable-row ${payTargetId === c.id ? 'selected' : ''}`} onClick={() => setPayTargetId(c.id)}>
                  <td>
                    <input type="radio" name="payTarget" checked={payTargetId === c.id} onChange={() => setPayTargetId(c.id)} />
                  </td>
                  <td>
                    <b>{c.category}</b>
                    {c.status === '취소' && <div className="text-red sub-text">취소</div>}
                  </td>
                  <td className="text-right">
                    <b>{won(x.actual - x.canceled)}원</b>
                    {(x.discount > 0 || x.voucher > 0 || x.canceled > 0) && (
                      <div className="sub-text">
                        시공금액 {won(x.total)}
                        {x.discount > 0 && ` · 할인 ${won(x.discount)}`}
                        {x.voucher > 0 && ` · 상품권 ${won(x.voucher)}`}
                        {x.canceled > 0 && ` · 취소 ${won(x.canceled)}`}
                      </div>
                    )}
                    {c.discountReason && <div className="sub-text discount-reason">할인사유: {c.discountReason}</div>}
                  </td>
                  <td className="text-right">{x.byKind['계약금'] ? `${won(x.byKind['계약금'])}원` : '-'}</td>
                  <td className="text-right">{x.byKind['중도금'] ? `${won(x.byKind['중도금'])}원` : '-'}</td>
                  <td className="text-right">{x.byKind['잔금'] || x.byKind['추가금'] ? `${won((x.byKind['잔금'] || 0) + (x.byKind['추가금'] || 0))}원` : '-'}</td>
                  <td className="text-right">
                    {won(x.paid - x.refund)}원{x.refund > 0 && <div className="sub-text">환불 {won(x.refund)}</div>}
                  </td>
                  <td className={`text-right ${x.balance > 0 ? 'text-red' : 'text-done'}`}>
                    <b>{x.balance > 0 ? `${won(x.balance)}원` : x.balance < 0 ? `초과 ${won(-x.balance)}원` : '완납'}</b>
                  </td>
                </tr>
              );
            })}
            {list.length > 1 && (
              <tr className="sum-row">
                <td />
                <td><b>합계</b></td>
                <td className="text-right"><b>{won(sum.actual - sum.canceled)}원</b></td>
                <td className="text-right">{won(sum.byKind['계약금'] || 0)}원</td>
                <td className="text-right">{won(sum.byKind['중도금'] || 0)}원</td>
                <td className="text-right">{won((sum.byKind['잔금'] || 0) + (sum.byKind['추가금'] || 0))}원</td>
                <td className="text-right">{won(sum.paid - sum.refund)}원</td>
                <td className={`text-right ${sum.balance > 0 ? 'text-red' : 'text-done'}`}><b>{won(sum.balance)}원</b></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {canDo('contract.edit') && (
        <div className="section-actions">
          <button
            type="button"
            className="btn-dark-lg sm"
            onClick={() => setPaymentModal({ contract: list.find((c) => c.id === payTargetId) || selected })}
          >
            + 입금등록
          </button>
          <button type="button" className="btn-dark-lg sm discount-btn" onClick={() => setDiscountTarget(list.find((c) => c.id === payTargetId) || selected)}>
            할인 적용
          </button>
          <span className="sub-text" style={{ marginLeft: 8 }}>위 표에서 입금·할인할 시공을 선택하세요.</span>
        </div>
      )}

      <h3 className="form-section-title">&gt; 입금</h3>
      <div className="table-responsive">
        <table className="detail-table payment-table">
          <thead>
            <tr>
              <th>입금일</th>
              <th>구분</th>
              <th>항목</th>
              <th>카드/계좌이체/현금</th>
              <th>입금액</th>
              <th>입금자명</th>
              <th>승인번호</th>
              <th>카드명/은행명</th>
              <th>카드번호</th>
              <th>영수증</th>
              <th>비고</th>
              {canDo('contract.edit') && <th>관리</th>}
            </tr>
          </thead>
          <tbody>
            {payments.length === 0 && (
              <tr>
                <td colSpan={12} className="no-data">등록된 입금 내역이 없습니다.</td>
              </tr>
            )}
            {payments.map((p) => (
              <tr key={`${p.contract.id}-${p.id}`}>
                <td>{p.date}</td>
                <td>{p.contract.category}</td>
                <td className={isRefund(p) ? 'text-red' : ''}>{p.kind}</td>
                <td>{p.method}</td>
                <td className={isRefund(p) ? 'text-red' : ''}>
                  {isRefund(p) ? '-' : ''}
                  {won(p.amount)}원
                </td>
                <td>{p.payerName}</td>
                <td>{p.approvalNo}</td>
                <td>{p.bankOrCard}</td>
                <td>{p.cardLast4 ? `****-${p.cardLast4}` : ''}</td>
                <td>
                  {p.receipt === '미발행' ? '' : p.receipt}
                  {p.hasReceipt && (
                    <button type="button" className="btn-receipt" title="영수증 사진 보기" onClick={() => openReceipt(p.contract, p)}>
                      📎 사진{p.receiptCount > 1 ? ` ${p.receiptCount}장` : ''} 크게 보기
                    </button>
                  )}
                </td>
                <td className="sub-text">
                  {p.memo}
                  {p.byName && <div>확인: {p.byName}</div>}
                  {p.createdAt && <div>{new Date(p.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>}
                </td>
                {canDo('contract.edit') && (
                  <td>
                    <div className="table-action-btns">
                      <button type="button" className="btn-edit-icon" title="수정" onClick={() => setPaymentModal({ contract: p.contract, payment: p })}>✏️</button>
                      <button type="button" className="btn-delete-icon" title="삭제" onClick={() => removePayment(p.contract, p)}>🗑️</button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );

  // 진행상황: 기사 현장 보고·시공 기록
  const progressSection = (
    <>
      <h3 className="form-section-title" id="work-progress">&gt; 진행상황</h3>
      <div className="table-responsive">
        <table className="detail-table">
          <thead>
            <tr>
              <th>번호</th>
              <th>등록일</th>
              <th>구분</th>
              <th>계약자</th>
              <th>아파트명</th>
              <th>시공완료일</th>
              <th>작성자</th>
              <th>시공담당</th>
              <th>기사메모</th>
            </tr>
          </thead>
          <tbody>
            {progress.length === 0 && (
              <tr>
                <td colSpan={9} className="no-data">등록된 데이터가 없습니다.</td>
              </tr>
            )}
            {progress.map(({ c, s, i }) => (
              <tr key={`${c.id}-${i}`}>
                <td>{c.no ?? '-'}</td>
                <td>{s.reportedAt ? new Date(s.reportedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-'}</td>
                <td>
                  {c.category} {i + 1}차{s.mobileStatus && <div className="sub-text">{s.mobileStatus}</div>}
                </td>
                <td>{c.customerName}</td>
                <td>{formatAddress(c)}</td>
                <td>{c.completedDate}</td>
                <td>{s.reportedBy || '-'}</td>
                <td>{s.assigneeName}</td>
                <td className="text-left">
                  {s.mobileMemo}
                  <WorkRecord record={s.workRecord} full />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );

  // 상담내역 한 줄 추가
  const addNote = async () => {
    if (!noteText.trim()) return;
    await run(() => contractApi.addNote(noteTarget, noteText));
    setNoteText('');
  };

  return (
    <div className="page-card contract-detail">
      <div className="page-title-row">
        <h2>계약관리</h2>
        <button type="button" className="btn-outline-action" style={{ marginLeft: 'auto' }} onClick={onBack}>
          ← 목록으로
        </button>
      </div>

      <div className="detail-tabs">
        {TABS.map((t) => (
          <button key={t} type="button" className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
        {/* 탭 옆 [수정]: 지금 보고 있는 시공(시공정보의 계약)을 바로 수정 */}
        {canDo('contract.edit') && !selected.deletedAt && (
          <button type="button" className="detail-edit-btn" onClick={() => onEdit(selected)} title={`No.${selected.no} ${selected.category} 수정`}>
            ✏️ 수정
          </button>
        )}
        {/* 탭 옆 [도면 추가]: 수정에 들어가지 않고 바로 도면 파일을 골라 추가 → [계약정보] 탭의 도면으로 */}
        {currentHasFeature('drawings') && canDo('contract.edit', selected) && !selected.deletedAt && (
          <label className="detail-edit-btn detail-dwg-btn" title={`No.${selected.no} ${selected.category}에 도면 추가 (그림·PDF·PPT)`}>
            🗺 도면 추가
            <input type="file" accept={PLAN_ACCEPT} hidden onChange={pickDrawingFile} />
          </label>
        )}
      </div>

      {tab === '시공관리' && (
        <>
          {/* 순서: 계약정보 → 시공내역·금액 → 상세시공(시공 목록) → 시공정보(고른 시공) */}
          {basicInfo}
          {amountSection}
          {workList}
          {workInfo}
          {stepPhotoSection}
          {confirmSection}
          {settleSection}
          {materialSection}
          {progressSection}
        </>
      )}

      {tab === '계약정보' && (
        <>
          {basicInfo}
          {canDo('contract.edit') && (
            <div className="section-actions">
              <button type="button" className="btn-dark-lg sm" onClick={() => onEdit(selected)}>계약정보 수정</button>
            </div>
          )}
          {drawingSection}
          {selected && currentHasFeature('customerDocs') && (
            <CustomerDocsPanel key={`docs-${selected.id}`} contract={selected} drawings={dwgList?.id === selected.id ? dwgList.list : selected.drawings || []} canEdit={canDo('contract.edit', selected) && !selected.deletedAt} onError={handleError} />
          )}
          <h3 className="form-section-title">&gt; 변경이력</h3>
          <div className="table-responsive">
            <table className="detail-table history-table">
              <thead>
                <tr>
                  <th>일시</th>
                  <th>구분</th>
                  <th>변경자</th>
                  <th>내용</th>
                  <th>변경사항</th>
                </tr>
              </thead>
              <tbody>
                {list
                  .flatMap((c) => (c.history || []).map((h) => ({ ...h, category: c.category })))
                  .sort((x, y) => y.at.localeCompare(x.at))
                  .slice(0, 100)
                  .map((h, i) => (
                    <tr key={i}>
                      <td className="nowrap">{new Date(h.at).toLocaleString('ko-KR')}</td>
                      <td>{h.category}</td>
                      <td>{h.byName}</td>
                      <td>{h.action}</td>
                      <td className="text-left">
                        {h.changes?.map((ch, j) => (
                          <div key={j}>
                            <strong>{ch.label}</strong>: {ch.from} → {ch.to}
                          </div>
                        ))}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === '계약자' && (
        <>
          <h3 className="form-section-title">&gt; 계약자 정보</h3>
          <table className="info-grid">
            <tbody>
              <tr>
                <th>이름</th>
                <td>{head.customerName}</td>
                <th>유형</th>
                <td>{data.customer?.userType || '-'}</td>
              </tr>
              <tr>
                <th>연락처 ①</th>
                <td>{head.customerPhone}</td>
                <th>연락처 ②</th>
                <td>{head.customerPhone2 || data.customer?.phone2 || '-'}</td>
              </tr>
              <tr>
                <th>이메일</th>
                <td>{data.customer?.email || '-'}</td>
                <th>주소</th>
                <td>{[data.customer?.address1, data.customer?.address2].filter(Boolean).join(' ') || '-'}</td>
              </tr>
            </tbody>
          </table>
          <h3 className="form-section-title">&gt; 이 계약자의 다른 현장 계약</h3>
          <div className="table-responsive">
            <table className="detail-table">
              <thead>
                <tr>
                  <th>번호</th>
                  <th>계약일</th>
                  <th>구분</th>
                  <th>현장</th>
                  <th>시공상태</th>
                </tr>
              </thead>
              <tbody>
                {data.otherContracts.length === 0 && (
                  <tr>
                    <td colSpan={5} className="no-data">다른 현장 계약이 없습니다.</td>
                  </tr>
                )}
                {data.otherContracts.map((c) => (
                  <tr key={c.id} className="selectable-row" onClick={() => onOpenGroup(c.id)}>
                    <td>{c.no}</td>
                    <td>{c.contractDate}</td>
                    <td>{c.category}</td>
                    <td>{formatAddress(c)}</td>
                    <td>{c.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === '상담내역' && (
        <>
          <h3 className="form-section-title">&gt; 상담내역</h3>
          <div className="inline-fields" style={{ marginBottom: 10 }}>
            <select className="input-text" value={noteTarget} onChange={(e) => setNoteTarget(Number(e.target.value))}>
              {list.map((c) => (
                <option key={c.id} value={c.id}>
                  No.{c.no} {c.category}
                </option>
              ))}
            </select>
            <input
              className="input-text full"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addNote()}
              placeholder="상담 내용 입력 (Enter 로 등록)"
            />
            <button type="button" className="btn-dark-lg sm" onClick={addNote}>등록</button>
          </div>
          {data.notes.length === 0 && <p className="no-data">등록된 상담내역이 없습니다.</p>}
          {data.notes.map((n) => (
            <div key={`${n.contractId}-${n.id}`} className="note-item">
              <div className="note-meta">
                {new Date(n.at).toLocaleString('ko-KR')} · {n.byName} · {n.category}
              </div>
              <div className="pre-wrap">{n.text}</div>
            </div>
          ))}
        </>
      )}

      {receiptView && (
        <div className="modal-overlay" {...backdrop(() => setReceiptView(null))}>
          <div className="customer-reg-modal receipt-modal" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-top-bar">
              <h3>&gt; 영수증 사진 — {receiptView.title}</h3>
              <button type="button" className="modal-close-x" onClick={() => setReceiptView(null)}>&times;</button>
            </div>
            <div className="receipt-full-list">
              {receiptView.images.map((r, i) => (
                <div key={r.id ?? i} className="receipt-full-item">
                  {receiptView.images.length > 1 && <div className="sub-text">{i + 1} / {receiptView.images.length}</div>}
                  <img className="receipt-full" src={r.image} alt={`영수증 사진 ${i + 1}`} />
                  <a className="btn-outline-action" href={r.image} download={`영수증_${i + 1}.jpg`}>내려받기</a>
                </div>
              ))}
            </div>
            <div className="form-bottom-btns">
              <button type="button" className="btn-dark-lg sm cancel" onClick={() => setReceiptView(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}
      {discountTarget && <DiscountModal contract={discountTarget} onSave={saveDiscount} onClose={() => setDiscountTarget(null)} />}
      {paymentModal && (
        <PaymentModal contract={paymentModal.contract} payment={paymentModal.payment} onSave={savePayment} onClose={() => setPaymentModal(null)} />
      )}
      {asTarget && (
        <AsModal
          title={`${asTarget.category} · ${asTarget.customerName} (No.${asTarget.no}) — ${asLogsOf(asTarget).length + 1}회차`}
          contract={asTarget}
          engineers={engineers}
          defaultEngineerId={asTarget.schedules?.[0]?.assignType !== 'team' ? asTarget.schedules?.[0]?.engineerId : undefined}
          onClose={() => setAsTarget(null)}
          onSave={async (info) => {
            await sendAs(contractApi, [asTarget.id], info);
            setAsTarget(null);
            alert(asTarget.asAt ? 'AS를 추가 접수했습니다.' : 'AS관리로 옮겼습니다. (계약관리 > AS관리)');
            await load();
          }}
        />
      )}
      {kakao && (
        <KakaoModal
          contract={kakao.contract}
          initialTemplate={kakao.template}
          initialBrand={kakao.brand}
          initialTarget={kakao.template === '기사배정' ? '기사' : '고객'}
          onClose={() => setKakao(null)}
        />
      )}
      {asPhotos && <PhotoViewer images={asPhotos.images} title={asPhotos.title} onClose={() => setAsPhotos(null)} />}
      {estimateOf && <EstimateModal contracts={[estimateOf]} company={company} onClose={() => setEstimateOf(null)} />}
      {statementOf && <StatementModal contract={statementOf} company={company} onClose={() => setStatementOf(null)} />}
      {viewId && <ContractViewModal contractId={viewId} onClose={() => setViewId(null)} onChanged={load} />}
    </div>
  );
}

// 계약 상세: 실물 계약서 사진 — 작성한 사람이 다시 확인하는 용도라 들어오자마자 작은 사진이 보이고, 여기서 바로 추가·삭제
function PaperPanel({ contract, canEdit, onChanged }) {
  const count = contract.paperPhotoCount || 0;
  const [photos, setPhotos] = useState(count ? null : []);
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);

  // 실물 계약서 사진 불러오기 (있을 때만)
  useEffect(() => {
    if (!count) return;
    contractApi
      .paperPhotos(contract.id)
      .then(setPhotos)
      .catch(() => setPhotos([]));
  }, [contract.id, count]);

  // 사진 추가 (최대 장수까지)
  const add = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    const room = PAPER_MAX - count;
    if (files.length > room) alert(`실물 계약서 사진은 계약 1건당 ${PAPER_MAX}장까지 올릴 수 있습니다. 앞의 ${Math.max(room, 0)}장만 올립니다.`);
    setBusy(true);
    try {
      for (const f of files.slice(0, Math.max(room, 0))) {
        const img = await compressImage(f, { maxSize: 1800, quality: 0.75, maxBytes: 500 * 1024 });
        await contractApi.setPaperPhotos(contract.id, { add: [img] }); // 용량 한도 때문에 한 장씩
      }
      onChanged();
    } catch (err) {
      alert(err.message);
      onChanged();
    } finally {
      setBusy(false);
    }
  };
  // 사진 삭제
  const remove = async (id) => {
    if (!window.confirm('이 사진을 지울까요?')) return;
    try {
      await contractApi.setPaperPhotos(contract.id, { remove: [id] });
      onChanged();
    } catch (err) {
      alert(err.message);
    }
  };

  return (
    <div className="paper-panel">
      {count === 0 && <span className="sub-text">올린 사진이 없습니다.</span>}
      {count > 0 && !photos && <span className="sub-text">사진 불러오는 중...</span>}
      {(photos || []).map((r, i) => (
        <span key={r.id} className="paper-thumb">
          <img src={r.image} alt={`실물 계약서 ${i + 1}`} onClick={() => setView(i)} />
          {canEdit && (
            <button type="button" title="사진 삭제" onClick={() => remove(r.id)}>
              ×
            </button>
          )}
        </span>
      ))}
      {canEdit && count < PAPER_MAX && (
        <PhotoPickButton className={`paper-add ${busy ? 'busy' : ''}`} onChange={add} disabled={busy}>
          {busy ? '올리는 중...' : '📷 사진 추가'}
        </PhotoPickButton>
      )}
      {view != null && photos && <PhotoViewer images={photos.map((r) => r.image)} start={view} title={`${contract.customerName} 실물 계약서`} onClose={() => setView(null)} />}
    </div>
  );
}
