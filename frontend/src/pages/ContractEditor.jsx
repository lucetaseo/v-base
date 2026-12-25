// 계약 등록·수정 화면 (계약서 작성)
// 고객·현장 → 시공 구분·품목·금액 → 입금 → 시공 일정(기사 배정) → 저장 (+ 도면·실물 계약서 사진·현장 서명)
// [+ 시공 추가]로 같은 현장에 다른 구분 시공을 함께 등록 (ExtraWork)
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  contracts as contractApi,
  customers as customerApi,
  engineerOffs as offApi,
  products as productApi,
  teams as teamApi,
  users as userApi,
} from '../api/index.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { navigateForward, setLeaveGuard } from '../router.js';
import MoneyInput from '../components/MoneyInput.jsx';
import PaymentPhotos from '../components/PaymentPhotos.jsx';
import PaperPhotos from '../components/PaperPhotos.jsx';
import EstimateModal from '../components/EstimateModal.jsx';
import ContractScan from '../components/ContractScan.jsx';
import DrawingEditor from '../components/DrawingEditor.jsx';
import { createDrawingDraft } from '../utils/drawingDraft.js';
import EngineerPicker from '../components/EngineerPicker.jsx';
import AptSearchInput, { useAptTypes } from '../components/AptSearchInput.jsx';
import PhoneInput from '../components/PhoneInput.jsx';
import { ROLES } from '../auth/permissions.js';
import {
  ISSUE_STATUS,
  ASSIGN_TYPES,
  BRANDS,
  currentCategories,
  currentHasFeature,
  MAX_SCHEDULE_STEPS,
  MOLD_PRICE,
  MOLD_ROOMS,
  PAINT_PLACES,
  PAINT_STYLE_CATEGORIES,
  REVIEW_PAYBACK,
  isMoldLine,
  moldLineName,
  OFF_LABEL,
  PAYMENT_KINDS,
  PAYMENT_METHODS,
  RECEPTION_TYPES,
  WORK_STATUS,
  WORK_TYPES,
  exampleText,
  scheduleSettingsOf,
} from '../constants.js';
import {
  calcAmounts,
  copyPrefill,
  groupPrefill,
  offBlocks,
  slotOf,
  teamOffStatus,
  timeFieldsOf,
  timeOptions,
  timeValueOf,
} from '../utils/contract.js';
import { today } from '../utils/date.js';
import { openPostcode } from '../utils/postcode.js';
import { won } from '../utils/format.js';
import ContractViewModal from '../components/ContractViewModal.jsx';
import OnSiteSign from '../components/OnSiteSign.jsx';
import WorkRecord from '../components/WorkRecord.jsx';
import HelpButton from '../components/HelpButton.jsx';
import { confirmOverlap } from '../utils/overlap.js';

const CIRCLED = ['①', '②', '③', '④'];

// 새 계약의 입금 줄 (계약 등록 때 입금은 필수 — 처음부터 한 줄 있음, 영수증 사진은 선택)
const firstPayment = () => ({ date: today(), kind: '계약금', method: PAYMENT_METHODS[0], amount: '', memo: '' });
const hasPaid = (payments) => (payments || []).some((p) => Number(p.amount) > 0);
// 신화탄성 탄성·페인트 계약서 칸 (기능 paintContract 가 켜진 업체의 탄성·페인트 시공)
const paintOn = (category) => PAINT_STYLE_CATEGORIES.includes(category) && currentHasFeature('paintContract');

// 실계약금 (시공총액 − 할인 − 상품권, 상품내역이 있으면 그 합계) — 0원 이하면 입금 없이 저장 가능 (정회원 무상 시공 등)
const actualOf = (w) => {
  const lineTotal = (w.lineItems || []).reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0);
  return calcAmounts({ ...w, totalAmount: (w.lineItems || []).length ? lineTotal : w.totalAmount }).actual;
};

// 빈 시공 회차 한 줄
const emptySchedule = () => ({ date: '', time: '', ampm: '', assignType: ASSIGN_TYPES.ENGINEER, engineerId: '', teamId: '', memo: '' });

// 기사의 담당시공에 이 구분이 들어 있는지 (예전 데이터는 category 글자로 판단)
const doesCategory = (en, category) => (Array.isArray(en.categories) && en.categories.length ? en.categories.includes(category) : String(en.category || '').includes(category));

// 업체 구분 목록 + 이 계약의 원래 구분 (운영자가 목록에서 뺐어도 예전 계약은 그대로 보이게)
const catsWith = (current) => (current && !currentCategories().includes(current) ? [...currentCategories(), current] : currentCategories());

// 처음 양식 값: 수정이면 저장된 계약으로, 새 계약이면 업체 기본값으로 채움
function initialForm(contract, company, user) {
  if (contract) {
    const steps = contract.schedules.map((s) => ({
      ...s,
      engineerId: s.engineerId ? String(s.engineerId) : '',
      teamId: s.teamId ? String(s.teamId) : '',
    }));
    while (steps.length < MAX_SCHEDULE_STEPS) steps.push(emptySchedule());
    return {
      ...contract,
      ownerId: String(contract.ownerId || ''),
      schedules: steps,
      lineItems: (contract.lineItems || []).map((l) => ({ ...l })),
      payments: (contract.payments || []).map((p) => ({ ...p })),
    };
  }
  return {
    brand: company?.brands?.[0] || BRANDS[0],
    customerName: '',
    customerPhone: '',
    customerPhone2: '',
    ownerId: String(user.id),
    aptName: '',
    dong: '',
    ho: '',
    aptType: '',
    area: '',
    contractDate: today(),
    moveInDate: '',
    taxInvoice: '',
    cashReceipt: '',
    engineerNote: '',
    memo: '',
    category: currentCategories()[0],
    workType: WORK_TYPES[0],
    receptionType: RECEPTION_TYPES[0],
    schedules: Array.from({ length: MAX_SCHEDULE_STEPS }, emptySchedule),
    status: '미정',
    completedDate: '',
    canceledDate: '',
    cancelReason: '',
    lineItems: [],
    items: '',
    totalAmount: '',
    discount: '',
    voucher: '',
    discountReason: '',
    payments: [firstPayment()],
    happyCallMemo: '',
    customerNote: '',
  };
}

// 계약서 작성/수정 화면. contractId 가 없으면 신규.
// prefillFrom: 이 계약과 같은 계약자·현장으로 새 시공을 추가할 때 원본 계약 id
// prefillCategory: 계약 상세의 [+ 청소] 등으로 들어오면 그 구분으로 시작
// prefillCopy: 계약 복사 (기능 contractCopy) — 이 계약의 품목·금액·메모까지 같은 내용으로 새 계약
//   autoQuote: 계약 상세의 [📋 도면으로 견적 만들기]에서 왔을 때 — 도면 칸의 견적 만들기 창을 바로 엶 (기능 drawingQuote)
export default function ContractEditor({ contractId, prefillFrom, prefillCategory, prefillCopy, engineers, onClose, autoQuote = false }) {
  const { user, company, can, handleError } = useAuth();
  const isEdit = !!contractId;
  const showAmount = can('contract.amount');
  const settings = scheduleSettingsOf(company);
  const brands = company?.brands?.length ? company.brands : BRANDS;

  const [contract, setContract] = useState(null);
  const [form, setForm] = useState(() => (isEdit || prefillFrom || prefillCopy ? null : initialForm(null, company, user)));
  const aptTypes = useAptTypes(form?.aptName, currentHasFeature('aptTypePlans')); // 아파트관리에 등록한 타입 추천
  const [saving, setSaving] = useState(false);
  const [productList, setProductList] = useState([]);
  const [allProducts, setAllProducts] = useState(false);
  const [crewTeams, setCrewTeams] = useState([]);
  const [staff, setStaff] = useState([]);
  const [offs, setOffs] = useState([]);
  const [customerResults, setCustomerResults] = useState(null);
  const [viewOpen, setViewOpen] = useState(false);
  const [estimateOpen, setEstimateOpen] = useState(false); // 견적서 창 (기능 estimate)
  const [paper, setPaper] = useState({ saved: null, add: [], remove: [] }); // 실물 계약서 사진 (저장 뒤 올림)
  // 시공 도면 (기능 drawings): 화면에서 그려 두고 계약 [저장] 때 함께 저장
  const drawingDraft = useMemo(() => createDrawingDraft(contractId || null), [contractId]);
  const drawingRef = useRef(null);
  // 새 계약에서 [+ 시공 추가]로 함께 등록할 다른 시공들 (같은 고객·현장, 시공마다 계약이 따로 만들어짐)
  const [extras, setExtras] = useState([]);
  const [schedOpen, setSchedOpen] = useState(false); // 시공정보 펼침 (휴대폰·태블릿에서만 접힘)
  const [signFlow, setSignFlow] = useState(null); // 등록 직후 현장 서명 { ids, saved }

  // 작성 중에 뒤로가기·메뉴 등으로 실수로 나가지 않게: 처음 불러온 내용과 달라졌으면 나가기 전에 물어봄
  //   (저장·취소 버튼으로 나갈 때는 묻지 않음)
  const baseline = useRef(null);
  const latest = useRef({ form, paper, extras });
  latest.current = { form, paper, extras };
  if (form && baseline.current === null) baseline.current = JSON.stringify(form);
  const releaseGuard = useRef(() => {});
  useEffect(() => {
    releaseGuard.current = setLeaveGuard(() => {
      const { form: f, paper: p, extras: ex } = latest.current;
      const changed = (f && baseline.current !== null && JSON.stringify(f) !== baseline.current) || p.add.length > 0 || p.remove.length > 0 || ex.length > 0;
      return changed ? `작성 중인 ${isEdit ? '수정' : '계약'} 내용이 저장되지 않았습니다.\n이 화면에서 나가면 입력한 내용이 사라집니다. 나가시겠습니까?` : null;
    });
    return () => releaseGuard.current();
  }, [isEdit]);
  // 저장·취소로 나갈 때: 나가기 확인을 풀고 닫기
  const close = (...args) => {
    releaseGuard.current();
    onClose(...args);
  };

  useEffect(() => {
    // 처음 열 때: 복사·같은 현장 추가·수정 여부에 맞춰 양식 채우기
    if (!isEdit && prefillCopy) {
      contractApi
        .get(prefillCopy)
        .then((src) => setForm({ ...initialForm(null, company, user), ...copyPrefill(src) }))
        .catch(() => setForm(initialForm(null, company, user)));
    }
    if (!isEdit && !prefillCopy && prefillFrom) {
      contractApi
        .get(prefillFrom)
        .then((src) => setForm({ ...initialForm(null, company, user), ...groupPrefill(src), ...(currentCategories().includes(prefillCategory) ? { category: prefillCategory } : {}) }))
        .catch(() => setForm(initialForm(null, company, user)));
    }
    if (isEdit) {
      contractApi
        .get(contractId)
        .then((c) => {
          if (c.readOnly) {
            alert('다른 사람이 담당한 계약은 보기만 가능합니다. (수정은 담당자나 관리자가 합니다)');
            return onClose();
          }
          setContract(c);
          setForm(initialForm(c, company, user));
        })
        .catch((e) => {
          handleError(e);
          onClose();
        });
    }
    // 숨긴(노출 N) 상품까지 받아 둠 — 고르는 칸에는 안 나오지만, 예전 계약 상품 줄의 종류(패키지/추가시공품목)를 알아내는 데 씀
    productApi.list({ includeInactive: true }).then(setProductList).catch(() => {});
    teamApi.list().then((t) => setCrewTeams(t.filter((x) => x.kind === '시공팀'))).catch(() => {});
    if (user.role === ROLES.ADMIN) userApi.staffOptions().then(setStaff).catch(() => {});
  }, [contractId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 입력된 시공일의 기사 휴무 조회 → 기사 선택 목록에 표시/비활성화
  //   [+ 시공 추가]의 일정 날짜도 함께
  const scheduleDates = [...(form?.schedules || []), ...extras.flatMap((w) => w.schedules || [])].map((s) => s.date).filter(Boolean).sort();
  const datesKey = scheduleDates.join(',');
  useEffect(() => {
    // 입력한 시공일들의 기사 휴무 불러오기 (휴무인 기사 표시용)
    if (!scheduleDates.length) {
      setOffs([]);
      return;
    }
    offApi
      .list({ from: scheduleDates[0], to: scheduleDates[scheduleDates.length - 1] })
      .then(setOffs)
      .catch(() => setOffs([]));
  }, [datesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const amounts = useMemo(() => {
    if (!form) return calcAmounts({});
    const lineTotal = form.lineItems.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0);
    return calcAmounts({ ...form, totalAmount: form.lineItems.length ? lineTotal : form.totalAmount });
  }, [form]);

  if (!form) return <div className="page-card page-loading">불러오는 중...</div>;

  // 양식 칸 하나 바꾸기
  const set = (name, value) => setForm((prev) => ({ ...prev, [name]: value }));
  // 계약서 스캔(AI) 결과 넣기 — 읽은(빈 값이 아닌) 칸만, 품목이 있으면 품목 줄로 (총 금액은 품목 합계), 메모는 뒤에 붙임
  const applyScan = (v, image) => {
    setForm((prev) => {
      const next = { ...prev };
      ['customerName', 'customerPhone', 'customerPhone2', 'aptName', 'dong', 'ho', 'contractDate', 'moveInDate'].forEach((k) => {
        if (String(v[k] || '').trim()) next[k] = String(v[k]).trim();
      });
      if (v.lineItems?.length) next.lineItems = v.lineItems.map((l) => ({ productId: null, name: l.name, detail: '', qty: l.qty, unitPrice: l.unitPrice }));
      else if (v.totalAmount) next.totalAmount = String(v.totalAmount);
      if (v.discount) next.discount = String(v.discount);
      if (String(v.memo || '').trim()) next.memo = [prev.memo, `[계약서 스캔] ${v.memo.trim()}`].filter(Boolean).join('\n');
      return next;
    });
    const imgs = [].concat(image || []).filter(Boolean); // 계약서 사진 (여러 장이면 모두)
    if (imgs.length) setPaper((p) => ({ ...p, add: [...p.add, ...imgs] }));
  };
  // 입력칸 이름(name) 그대로 저장
  const onField = (e) => set(e.target.name, e.target.value);
  // 시공 회차 i 고치기
  const setStep = (i, patch) =>
    setForm((prev) => ({ ...prev, schedules: prev.schedules.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  // 입금 줄 i 고치기
  const setPay = (i, patch) =>
    setForm((prev) => ({ ...prev, payments: prev.payments.map((p, j) => (j === i ? { ...p, ...patch } : p)) }));

  // 기존 계약자 찾아 이름·연락처 채우기
  const searchCustomer = async () => {
    const q = form.customerName || form.customerPhone;
    if (!q.trim()) {
      alert('고객명 또는 연락처를 입력한 후 검색해 주세요.');
      return;
    }
    try {
      setCustomerResults(await customerApi.list(q));
    } catch (e) {
      handleError(e);
    }
  };

  // 저장: 검사 → 계약 저장 → 실물 계약서 사진·도면 저장 → (새 계약이면) 현장 서명
  const handleSave = async (e) => {
    e.preventDefault();
    // 상품명 없는 줄은 서버가 받지 않음 → 금액이 사라지지 않게 저장 전에 알려 줌
    const noName = [form.lineItems, ...extras.map((w) => w.lineItems)].some((lines) => lines.some((l) => !String(l.name || '').trim()));
    if (noName) {
      alert('상품명이 비어 있는 줄이 있습니다. 상품명을 입력하거나 그 줄을 삭제해 주세요.');
      return;
    }
    // 새 계약은 입금(계약금) 필수 — 본 시공과 [+ 시공 추가]로 늘린 시공 모두
    //   단, 실계약금이 0원인 시공(정회원 혜택 무상 시공 등)은 입금 없이 저장
    if (!isEdit && showAmount) {
      if (amounts.actual > 0 && !hasPaid(form.payments)) {
        alert(`입금 내역을 입력해 주세요. (${form.category} 계약금 등 입금액)\n영수증 사진은 없어도 됩니다.`);
        return;
      }
      const k = extras.findIndex((w) => actualOf(w) > 0 && !hasPaid(w.payments));
      if (k >= 0) {
        alert(`추가 시공 ${k + 1} (${extras[k].category})의 입금 내역을 입력해 주세요.\n영수증 사진은 없어도 됩니다.`);
        return;
      }
    }
    if (showAmount && amounts.balance < 0 && !window.confirm(`입금액이 실계약금보다 ${won(-amounts.balance)}원 많습니다. 그대로 저장하시겠습니까?`)) return;
    // 비어 있는 뒤쪽 회차는 저장하지 않음 (①은 항상 유지)
    const keepSteps = (list) => list.filter((s, i) => i === 0 || s.date || s.engineerId || s.teamId || s.time || s.ampm || s.mobileStatus);
    const schedules = keepSteps(form.schedules);
    // 같은 기사·팀이 비슷한 시간에 다른 현장이 있으면 물어봄 (기능 overlapWarn, [+ 시공 추가]로 넣은 시공도)
    if (form.status !== '취소') {
      const steps = [...schedules, ...(isEdit ? [] : extras.flatMap((w) => w.schedules || []))];
      setSaving(true); // 확인하는 동안 두 번 눌리지 않게
      const ok = await confirmOverlap({ contractId: isEdit ? contractId : undefined, customerPhone: form.customerPhone, aptName: form.aptName, dong: form.dong, ho: form.ho, schedules: steps });
      setSaving(false);
      if (!ok) return;
    }
    // 시공 도면: 고친 게 있으면 함께 저장할지 물어봄 (취소하면 계약만 저장, 도면은 화면에 그대로)
    let saveDrawings = false;
    if (currentHasFeature('drawings')) {
      await drawingRef.current?.flush();
      if (drawingDraft.hasChanges()) saveDrawings = window.confirm('도면도 저장하시겠습니까?\n[취소]를 누르면 계약만 저장되고, 도면은 저장되지 않습니다.');
    }
    setSaving(true);
    try {
      // 입금 줄의 사진(_add/_remove/_saved)은 계약 저장 뒤 입금별로 따로 올림 (한 번에 보내면 용량 한도 초과 위험)
      const strip = (p) => Object.fromEntries(Object.entries(p).filter(([k]) => !k.startsWith('_')));
      const payload = { ...form, schedules, payments: form.payments.map(strip) };
      let saved = isEdit ? await contractApi.update(contractId, payload) : await contractApi.create(payload);
      const kept = form.payments.filter((p) => Number(p.amount)); // 서버도 금액 0인 줄은 저장하지 않음 → 순서가 같음
      let photoError = '';
      for (let i = 0; i < kept.length; i++) {
        const row = kept[i];
        const target = saved.payments?.[i];
        if (!target || (!(row._add || []).length && !(row._remove || []).length)) continue;
        try {
          saved = await contractApi.paymentPhotos(saved.id, target.id, { add: row._add || [], remove: (row._remove || []).filter((id) => id != null) });
        } catch (err) {
          photoError = err.message;
        }
      }
      // 실물 계약서 사진: 지울 것 먼저, 새 사진은 한 장씩 (요청 용량 한도 때문)
      try {
        const removeIds = paper.remove.filter((id) => id != null);
        if (removeIds.length) saved = await contractApi.setPaperPhotos(saved.id, { remove: removeIds });
        for (const img of paper.add) saved = await contractApi.setPaperPhotos(saved.id, { add: [img] });
      } catch (err) {
        photoError = `${photoError ? `${photoError}\n` : ''}실물 계약서 사진: ${err.message}`;
      }
      if (saveDrawings) {
        const errs = await drawingDraft.commit(saved.id);
        if (errs.length) photoError = `${photoError ? `${photoError}\n` : ''}시공 도면: ${errs.join(', ')}`;
      }
      // 아파트 타입 기본 도면 자동 넣기 (기능 aptTypeAuto): 이 계약에 도면이 하나도 없고, 아파트·타입이 아파트관리에 등록한 타입과 맞으면
      //   그 타입의 기본 도면(아이콘 포함)을 바로 넣음 — 새 계약, 또는 수정에서 아파트·타입을 바꿨을 때만 (일부러 지운 도면을 다시 넣지 않게)
      let autoNote = '';
      const typeChanged = !isEdit || (contract && (contract.aptType !== form.aptType || contract.aptName !== form.aptName));
      if (currentHasFeature('aptTypeAuto') && String(form.aptType || '').trim() && typeChanged && !saveDrawings && !(contract?.drawings || []).length) {
        try {
          const t = await contractApi.typePlans(saved.id);
          const m = (t.types || []).find((x) => x.id === t.matchTypeId);
          if (m && m.plans.length) {
            await contractApi.copyTypePlans(saved.id, t.apartmentId, m.id, { icons: true });
            autoNote = `🏢 ${t.aptName} ${m.name}타입 기본 도면 ${m.plans.length}장을 시공 도면에 넣었습니다.`;
          }
        } catch (err) {
          photoError = `${photoError ? `${photoError}\n` : ''}타입 기본 도면: ${err.message}`;
        }
      }
      // [+ 시공 추가]로 넣은 시공: 같은 고객·현장 정보로 시공마다 계약을 하나씩 더 만듦 (일정·입금도 그 계약에)
      const nos = [saved.no];
      const newIds = [saved.id];
      const failed = [];
      if (!isEdit) {
        const SHARED = ['brand', 'customerName', 'customerPhone', 'customerPhone2', 'ownerId', 'aptName', 'dong', 'ho', 'aptType', 'area', 'contractDate', 'moveInDate', 'taxInvoice', 'cashReceipt', 'customerNote'];
        const base = Object.fromEntries(SHARED.map((k) => [k, form[k]]));
        for (const w of extras) {
          try {
            const pays = w.payments || [];
            let made = await contractApi.create({ ...base, ...w, schedules: keepSteps(w.schedules || [emptySchedule()]), payments: pays.map(strip), status: '미정' });
            nos.push(made.no);
            newIds.push(made.id);
            // 추가 시공의 영수증 사진도 그 계약의 입금별로 올림 (금액 0인 줄은 저장되지 않아 순서가 같음)
            const keptPays = pays.filter((p) => Number(p.amount));
            for (let i = 0; i < keptPays.length; i++) {
              const add = keptPays[i]._add || [];
              const target = made.payments?.[i];
              if (!target || !add.length) continue;
              try {
                made = await contractApi.paymentPhotos(made.id, target.id, { add, remove: [] });
              } catch (err) {
                photoError = `${photoError ? `${photoError}\n` : ''}No.${made.no} 영수증 사진: ${err.message}`;
              }
            }
          } catch (err) {
            failed.push(`${w.category}: ${err.message}`);
          }
        }
      }
      if (failed.length) alert(`계약 No.${nos.join(', No.')} 은 등록되었지만 추가 시공 일부를 등록하지 못했습니다.\n${failed.join('\n')}\n계약 상세의 [시공등록]으로 다시 추가해 주세요.`);
      else if (photoError) alert(`계약은 저장되었지만 사진·도면 일부를 올리지 못했습니다.\n${photoError}\n계약 수정에서 다시 첨부해 주세요.`);
      else if (isEdit) alert(`저장되었습니다.${autoNote ? `\n${autoNote}` : ''}`);
      // 새 계약: 저장이 끝난 뒤 그 자리에서 고객 서명을 받을지 물어봄 (서명 → 계약완료 알림톡)
      if (!isEdit && window.confirm(`계약이 등록되었습니다. (No.${nos.join(', No.')})${autoNote ? `\n${autoNote}` : ''}\n\n지금 이 기기에서 고객 서명을 받으시겠습니까?\n[취소]를 누르면 나중에 계약서 보기에서 서명 링크를 보낼 수 있습니다.`)) {
        releaseGuard.current();
        setSignFlow({ ids: newIds, saved });
        return;
      }
      close(saved, isEdit);
    } catch (err) {
      handleError(err);
      setSaving(false);
    }
  };

  // 라디오 버튼 묶음 만들기
  const radios = (name, list, value = form[name], onChange = (v) => set(name, v)) =>
    list.map((v) => (
      <label key={v} className="radio-item">
        <input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} /> {v}
      </label>
    ));

  // ---- 새 계약: [구분]을 여러 개 체크하면 체크한 구분마다 시공(계약)이 하나씩 (첫 번째는 본 시공, 나머지는 추가 시공)
  const newExtra = (category) => ({ category, workType: WORK_TYPES[0], receptionType: form.receptionType, lineItems: [], items: '', totalAmount: '', discount: '', voucher: '', payments: [firstPayment()], schedules: [emptySchedule()] });
  const usedCategories = [form.category, ...extras.map((x) => x.category)];
  // 그 시공에 입력한 내용이 있는지 (빼기 전에 물어보려고)
  const hasWork = (w) =>
    (w.lineItems || []).length > 0 ||
    (w.payments || []).some((p) => Number(p.amount)) ||
    !!String(w.items || '').trim() ||
    !!Number(w.totalAmount) ||
    (w.schedules || []).some((x) => x.date || x.engineerId || x.teamId);
  // 시공 구분 켜기·끄기 (내용이 있으면 빼기 전에 물어봄)
  const toggleCategory = (c, on) => {
    if (on) {
      setExtras((prev) => [...prev, newExtra(c)]);
      return;
    }
    const ask = (w) => !hasWork(w) || window.confirm(`${c} 시공에 입력한 시공내역·금액·입금·일정이 함께 빠집니다. 빼시겠습니까?`);
    if (c === form.category) {
      if (!extras.length) {
        alert('시공 구분은 하나 이상 체크해야 합니다. 다른 구분을 먼저 체크한 뒤 빼 주세요.');
        return;
      }
      if (!ask(form)) return;
      // 본 시공을 빼면 첫 번째 추가 시공이 본 시공 자리로 올라옴
      const [first, ...rest] = extras;
      const steps = [...(first.schedules || [])];
      while (steps.length < MAX_SCHEDULE_STEPS) steps.push(emptySchedule());
      setForm((prev) => ({ ...prev, ...first, schedules: steps }));
      setExtras(rest);
      return;
    }
    const k = extras.map((x) => x.category).lastIndexOf(c);
    if (k < 0 || !ask(extras[k])) return;
    setExtras((prev) => prev.filter((_, j) => j !== k));
  };

  const timeOpts = timeOptions(settings);
  // 시공일자·기사배정은 schedule.edit 권한(관리자는 항상)이 있어야 입력 — 없으면 보기만 (서버도 바꾸지 않음)
  const canSchedule = can('schedule.edit') || !currentHasFeature('scheduleLock'); // 업체 기능 스위치를 끄면 예전처럼 누구나
  const stepCtx = { settings, timeOpts, engineers, crewTeams, offs, readOnly: !canSchedule };

  return (
    <div className="page-card contract-editor">
      <div className="page-title-row">
        <h2>계약관리</h2>
        <button type="button" className="btn-outline-action" style={{ marginLeft: 'auto' }} onClick={() => close()}>
          ← 뒤로
        </button>
      </div>

      <form onSubmit={handleSave}>
        {/* ---------------- 1. 계약정보 ---------------- */}
        <h3 className="form-section-title">&gt; 계약정보 {isEdit ? `수정 (No.${contract.no})` : '등록'}</h3>
        {!isEdit && currentHasFeature('contractScan') && <ContractScan onApply={applyScan} onError={handleError} />}
        {isEdit && contract.esign?.status === '서명완료' && (
          <p className="warn-box">ⓘ 서명이 완료된 계약입니다. 고쳐도 다시 서명받지 않으며, 고객이 받은 계약서 링크에는 고친 내용이 보입니다.</p>
        )}
        <table className="form-grid-table">
          <tbody>
            <tr>
              <td className="label-col">브랜드<span className="star">*</span></td>
              <td className="input-col">
                {radios('brand', brands)}
                <PaperPhotos contractId={contractId} savedCount={contract?.paperPhotoCount || 0} value={paper} onChange={setPaper} />
                <span className="info-guide">ⓘ 타업체 수주 또는 내부 구분이 필요할 때 브랜드로 구분합니다. 종이에 쓴 계약서는 사진으로 올려 두세요.</span>
              </td>
            </tr>
            <tr>
              <td className="label-col">고객명<span className="star">*</span></td>
              <td className="input-col">
                {isEdit ? (
                  <strong>{form.customerName}</strong>
                ) : (
                  <div className="inline-fields">
                    <input className="input-text" name="customerName" value={form.customerName} onChange={onField} placeholder="고객명" required />
                    {can('customer.view') && (
                      <button type="button" className="btn-dark-sm" onClick={searchCustomer}>고객명검색</button>
                    )}
                  </div>
                )}
                <span className="info-guide">ⓘ 계약자명은 등록 후 수정이 불가합니다.</span>
                {customerResults && (
                  <div className="inline-search-result">
                    {customerResults.length === 0 ? (
                      <p className="sub-text" style={{ padding: 8 }}>일치하는 계약자가 없습니다. 저장 시 새 계약자로 자동 등록됩니다.</p>
                    ) : (
                      customerResults.slice(0, 8).map((c) => (
                        <div key={c.id} className="search-result-row">
                          <span>
                            <strong>{c.name}</strong> {c.phone1} {c.phone2 && `/ ${c.phone2}`} <span className="sub-text">(계약 {c.contractCount}건)</span>
                          </span>
                          <button
                            type="button"
                            className="btn-dark-sm"
                            onClick={() => {
                              setForm((prev) => ({ ...prev, customerName: c.name, customerPhone: c.phone1, customerPhone2: c.phone2 || '' }));
                              setCustomerResults(null);
                            }}
                          >
                            선택
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </td>
            </tr>
            <tr>
              <td className="label-col">고객 연락처 ①<span className="star">*</span></td>
              <td className="input-col">
                <PhoneInput value={form.customerPhone} onChange={(v) => set('customerPhone', v)} required />
              </td>
            </tr>
            <tr>
              <td className="label-col">고객 연락처 ②</td>
              <td className="input-col">
                <PhoneInput value={form.customerPhone2} onChange={(v) => set('customerPhone2', v)} />
                {/* 주 연락처: ①(기본) 또는 ② — 계약 상세에 ★ 로 표시 */}
                <div className="inline-fields primary-phone">
                  <span className="sub-text">주 연락처</span>
                  <label className="radio-item">
                    <input type="radio" name="primaryPhone" checked={Number(form.primaryPhone || 1) !== 2} onChange={() => set('primaryPhone', 1)} /> ①
                  </label>
                  <label className="radio-item">
                    <input type="radio" name="primaryPhone" checked={Number(form.primaryPhone) === 2} disabled={!form.customerPhone2} onChange={() => set('primaryPhone', 2)} /> ②
                  </label>
                </div>
              </td>
            </tr>
            <tr>
              <td className="label-col">계약담당<span className="star">*</span></td>
              <td className="input-col">
                {user.role === ROLES.ADMIN ? (
                  <select className="input-text" value={form.ownerId} onChange={(e) => set('ownerId', e.target.value)}>
                    {staff.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                ) : (
                  <span>{isEdit ? contract.ownerName : user.name}</span>
                )}
              </td>
            </tr>
            <tr>
              <td className="label-col">현장<span className="star">*</span></td>
              <td className="input-col inline-fields">
                <AptSearchInput value={form.aptName} onChange={(v) => set('aptName', v)} required />
                {currentHasFeature('addressMap') && (
                  // 아파트 목록에 없는 주택·빌라·상가: 우편번호(도로명 주소) 검색으로 현장 이름 채우기
                  <button
                    type="button"
                    className="btn-postcode"
                    title="아파트 목록에 없는 주택·빌라·상가는 주소로 검색"
                    onClick={() => openPostcode(({ address }) => set('aptName', address)).catch((e) => alert(e.message))}
                  >
                    주소 검색
                  </button>
                )}
                {/* 이름표와 칸을 한 묶음으로 (줄이 바뀌어도 '호 타입'처럼 붙어 보이지 않게) */}
                <span className="field-pair">
                  <input className="input-text" name="dong" value={form.dong} onChange={onField} style={{ width: 70 }} /> 동
                </span>
                <span className="field-pair">
                  <input className="input-text" name="ho" value={form.ho} onChange={onField} style={{ width: 70 }} /> 호
                </span>
                <span className="field-pair labeled">
                  타입 <input className="input-text" name="aptType" value={form.aptType} onChange={onField} style={{ width: 80 }} list={aptTypes.length ? 'apt-type-list' : undefined} />
                  {/* 타입 기본 도면 자동 (기능 aptTypeAuto): 등록된 타입이면 저장할 때 도면에 들어간다고 미리 알림 */}
                  {currentHasFeature('aptTypeAuto') &&
                    !(contract?.drawings || []).length &&
                    (() => {
                      const k = (v) => String(v || '').replace(/\s/g, '').replace(/타입$/, '').toUpperCase();
                      const m = aptTypes.find((t) => k(t.name) === k(form.aptType) && t.plans > 0);
                      return m ? <span className="sub-text apt-type-hint">🏢 기본 도면 {m.plans}장 — 저장하면 시공 도면에 자동으로 들어갑니다</span> : null;
                    })()}
                  {aptTypes.length > 0 && (
                    <datalist id="apt-type-list">
                      {aptTypes.map((t) => (
                        <option key={t.name} value={t.name}>{t.area}</option>
                      ))}
                    </datalist>
                  )}
                </span>
                <span className="field-pair labeled">
                  평 <input className="input-text" name="area" value={form.area} onChange={onField} style={{ width: 60 }} />
                </span>
              </td>
            </tr>
            <tr>
              <td className="label-col">계약일<span className="star">*</span></td>
              <td className="input-col inline-fields">
                <input type="date" className="input-text" name="contractDate" value={form.contractDate} onChange={onField} required />
                <button type="button" className="btn-dark-sm" onClick={() => set('contractDate', '')}>초기화</button>
              </td>
            </tr>
            <tr>
              <td className="label-col">입주예정일</td>
              <td className="input-col">
                <input type="date" className="input-text" name="moveInDate" value={form.moveInDate} onChange={onField} />
              </td>
            </tr>
            <tr>
              <td className="label-col">세금계산서 / 현금영수증</td>
              <td className="input-col inline-fields">
                <label className="inline-label">
                  세금계산서
                  <select className="input-text" value={form.taxInvoice || ''} onChange={(e) => set('taxInvoice', e.target.value)}>
                    {ISSUE_STATUS.map((v) => <option key={v} value={v}>{v || '선택'}</option>)}
                  </select>
                </label>
                <label className="inline-label">
                  현금영수증
                  <select className="input-text" value={form.cashReceipt || ''} onChange={(e) => set('cashReceipt', e.target.value)}>
                    {ISSUE_STATUS.map((v) => <option key={v} value={v}>{v || '선택'}</option>)}
                  </select>
                </label>
              </td>
            </tr>
            <tr>
              <td className="label-col">기사전달사항</td>
              <td className="input-col">
                <textarea className="input-text full" rows={3} name="engineerNote" value={form.engineerNote || ''} onChange={onField} placeholder="본사·기사가 함께 보는 내부 메모 (고객에게 표시되지 않음) 예: 현관 비밀번호, 주차 안내, 고객 요청사항" />
              </td>
            </tr>
            {/* 예전 '기타사항'(memo)은 화면에 보이지 않게 — 수정해도 기록은 그대로 저장됨 */}
            <tr>
              <td className="label-col">고객 참고사항</td>
              <td className="input-col">
                <textarea className="input-text full customer-note-input" rows={3} name="customerNote" value={form.customerNote || ''} onChange={onField} maxLength={1000} placeholder="고객에게 보이는 안내 (계약서·서명 화면에 표시) 예: 시공 당일 현관 비밀번호를 알려주세요. 시공 후 24시간 물 사용을 피해 주세요." />
                <div className="sub-text text-blue">ⓘ 이 칸은 <b>고객에게 보입니다</b> (계약서·전자서명 화면). 내부 메모는 위 [기사전달사항]에 적어 주세요.</div>
              </td>
            </tr>
            {currentHasFeature('householdLinks') && (
              <tr>
                <td className="label-col">세대 참고 링크</td>
                <td className="input-col">
                  <LinksEditor links={form.links || []} onChange={(links) => set('links', links)} />
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {currentHasFeature('drawings') && (
          <>
            <h3 className="form-section-title">&gt; 시공 도면 <HelpButton topic="drawing" /></h3>
            <DrawingEditor ref={drawingRef} deferred api={drawingDraft.api} lines={form.lineItems} onLines={(lines) => set('lineItems', lines)} autoQuote={autoQuote} canEdit onError={handleError} helper={currentHasFeature('drawingTools')} />
          </>
        )}

        {/* ---------------- 2. 시공 구분 (먼저 골라야 아래 상품 목록이 그 구분 것으로 나옴) ---------------- */}
        <h3 className="form-section-title">&gt; 시공 구분</h3>
        <table className="form-grid-table">
          <tbody>
            <tr>
              <td className="label-col">구분</td>
              <td className="input-col">
                {isEdit ? (
                  radios('category', catsWith(form.category))
                ) : (
                  <>
                    {currentCategories().map((c) => (
                      <label key={c} className="radio-item">
                        <input type="checkbox" checked={usedCategories.includes(c)} onChange={(e) => toggleCategory(c, e.target.checked)} /> {c}
                      </label>
                    ))}
                    <div className="sub-text">ⓘ 여러 개 체크하면 체크한 시공마다 아래에 입력 칸이 생기고, 계약도 시공마다 따로 만들어집니다.</div>
                  </>
                )}
              </td>
            </tr>
            <tr>
              <td className="label-col">시공종류</td>
              <td className="input-col">{radios('workType', WORK_TYPES)}</td>
            </tr>
            <tr>
              <td className="label-col">접수형태</td>
              <td className="input-col">{radios('receptionType', RECEPTION_TYPES)}</td>
            </tr>
          </tbody>
        </table>

        {/* ---------------- 3. 시공내역 · 금액 ---------------- */}
        <h3 className="form-section-title">&gt; 시공내역 · 금액{extras.length > 0 && ` — ${form.category}`}</h3>
        <table className="form-grid-table">
          <tbody>
            <tr>
              <td className="label-col">시공선택</td>
              <td className="input-col">
                {/* 시공선택은 누구나, 가격은 '금액·입금 정보 보기' 권한이 있을 때만 보임 (없으면 상품관리 가격으로 자동) */}
                <ProductLines
                  products={productList}
                  category={form.category}
                  all={allProducts}
                  onAll={setAllProducts}
                  lines={form.lineItems}
                  onLines={(lines) => set('lineItems', lines)}
                  showPrice={showAmount}
                  paint={paintOn(form.category)}
                />
              </td>
            </tr>
            {paintOn(form.category) && (
              <tr>
                <td className="label-col">곰팡이방지 · AS</td>
                <td className="input-col">
                  <div className="inline-fields">
                    <span>곰팡이방지 살균시공</span>
                    {MOLD_ROOMS.map((room) => {
                      const on = form.lineItems.some((l) => l.name === moldLineName(room));
                      const toggle = () =>
                        set('lineItems', on ? form.lineItems.filter((l) => l.name !== moldLineName(room)) : [...form.lineItems, { productId: null, name: moldLineName(room), detail: '', qty: 1, unitPrice: MOLD_PRICE }]);
                      return (
                        <label key={room} className="radio-item">
                          <input type="checkbox" checked={on} onChange={toggle} /> {room}
                          {showAmount && ` ${won(MOLD_PRICE / 10000)}만원`}
                        </label>
                      );
                    })}
                    <span className="sub-text">(시공선택 목록에 함께 들어갑니다)</span>
                  </div>
                  <div className="inline-fields" style={{ marginTop: 6 }}>
                    <label className="radio-item">
                      <input type="checkbox" checked={!!form.asCoverage} onChange={(e) => set('asCoverage', e.target.checked)} /> AS 보장범위: 곰팡이, 들뜸 AS보장
                    </label>
                    <label className="radio-item">
                      <input type="checkbox" checked={!!form.reviewPayback} onChange={(e) => set('reviewPayback', e.target.checked)} /> 시공후기 페이백 (후기이벤트 참여 {won(REVIEW_PAYBACK / 10000)}만원)
                    </label>
                  </div>
                </td>
              </tr>
            )}
            <tr>
              <td className="label-col">추가 시공내용</td>
              <td className="input-col">
                <textarea className="input-text full" rows={2} name="items" value={form.items} onChange={onField} placeholder={`상품 외 추가 내용 (예: ${exampleText('extraItem')})`} />
              </td>
            </tr>
            {showAmount && (
              <>
                <tr>
                  <td className="label-col">금액</td>
                  <td className="input-col">
                    <div className="amount-fields">
                    <label className="inline-label">
                      시공총액
                      {form.lineItems.length ? (
                        <strong>{won(amounts.total)}원</strong>
                      ) : (
                        <MoneyInput value={form.totalAmount} onChange={(v) => set('totalAmount', v)} />
                      )}
                    </label>
                    <label className="inline-label">
                      할인 <MoneyInput value={form.discount} onChange={(v) => set('discount', v)} placeholder="예: 10000" />
                    </label>
                    <label className="inline-label">
                      상품권 <MoneyInput value={form.voucher} onChange={(v) => set('voucher', v)} />
                    </label>
                    <span className="calc-result">
                      실계약금 <strong>{won(amounts.actual)}</strong>원
                    </span>
                    {form.lineItems.length > 0 && <span className="sub-text">(상품내역이 있으면 시공총액은 자동 합계)</span>}
                    <input className="input-text discount-reason-input" name="discountReason" value={form.discountReason || ''} onChange={onField} placeholder="할인 사유 (예: 박람회 현장 할인)" maxLength={100} />
                    </div>
                  </td>
                </tr>
                <tr>
                  <td className="label-col">입금 내역{!isEdit && <span className="star">*</span>}</td>
                  <td className="input-col">
                    {form.payments.map((p, i) => (
                      <div key={i} className="inline-fields schedule-row">
                        <input type="date" className="input-text" value={p.date} onChange={(e) => setPay(i, { date: e.target.value })} />
                        <select className="input-text" value={p.kind} onChange={(e) => setPay(i, { kind: e.target.value })}>
                          {PAYMENT_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                        </select>
                        <select className="input-text" value={p.method} onChange={(e) => setPay(i, { method: e.target.value })}>
                          {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                        </select>
                        <MoneyInput value={p.amount} onChange={(v) => setPay(i, { amount: v })} placeholder="금액" />
                        <input className="input-text" value={p.memo || ''} onChange={(e) => setPay(i, { memo: e.target.value })} placeholder="메모 (입금자명 등)" />
                        <PaymentPhotos contractId={contractId} payment={p} onChange={(patch) => setPay(i, patch)} />
                        <button type="button" className="btn-text-danger pay-row-delete" onClick={() => set('payments', form.payments.filter((_, j) => j !== i))}>삭제</button>
                      </div>
                    ))}
                    <div className="inline-fields">
                      <button
                        type="button"
                        className="btn-dark-sm"
                        onClick={() =>
                          set('payments', [
                            ...form.payments,
                            { date: today(), kind: form.payments.length ? '잔금' : '계약금', method: PAYMENT_METHODS[0], amount: '', memo: '' },
                          ])
                        }
                      >
                        + 입금 추가
                      </button>
                      <span className="calc-result">
                        입금 <strong>{won(amounts.paid)}</strong>원 / 잔액 <strong className={amounts.balance > 0 ? 'text-red' : ''}>{won(amounts.balance)}</strong>원
                      </span>
                    </div>
                  </td>
                </tr>
              </>
            )}
          </tbody>
        </table>

        {/* ---------------- 3-1. 추가 시공 (새 계약만) — 같은 고객·현장에 다른 시공을 함께 등록 ---------------- */}
        {!isEdit &&
          extras.map((w, k) => (
            <ExtraWork
              key={k}
              no={k + 1}
              work={w}
              products={productList}
              showAmount={showAmount}
              stepCtx={stepCtx}
              onChange={(patch) => setExtras((prev) => prev.map((x, j) => (j === k ? { ...x, ...patch } : x)))}
              onRemove={() => setExtras((prev) => prev.filter((_, j) => j !== k))}
            />
          ))}
        {!isEdit && (
          <div className="add-work-row">
            <button
              type="button"
              className="btn-dark-lg sm"
              onClick={() => {
                const category = currentCategories().find((c) => c !== '기타' && !usedCategories.includes(c)) || currentCategories()[0];
                setExtras((prev) => [...prev, newExtra(category)]);
              }}
            >
              + 시공 추가
            </button>
            <span className="sub-text">같은 고객·현장에 다른 시공(예: {exampleText('otherWork')})을 함께 등록합니다. 위 [구분]에서 여러 개 체크해도 됩니다. 시공마다 계약이 하나씩 만들어지고 일정(기사 배정)·입금도 시공별로 들어갑니다.</span>
          </div>
        )}

        {/* ---------------- 4. 시공정보 (일정·담당) ---------------- */}
        {/* 휴대폰·태블릿에서는 기본으로 접어 두고 제목을 누르면 펼침 (PC는 항상 펼침) */}
        <h3 className={`form-section-title fold-mobile-title ${schedOpen ? 'open' : ''}`}>
          <button type="button" className="fold-mobile-btn" onClick={() => setSchedOpen((v) => !v)} aria-expanded={schedOpen}>
            &gt; 시공정보 <span className="fold-mobile-hint">{schedOpen ? '▲ 접기' : '▼ 눌러서 펼치기'}</span>
          </button>
        </h3>
        <table className={`form-grid-table fold-mobile ${schedOpen ? 'open' : ''}`}>
          <tbody>
            {/* 시공일자·기사배정 권한이 없으면 회차 칸은 아예 안 보임 (시공상태만) */}
            {canSchedule && form.schedules.map((s, i) => {
              return (
                <tr key={i} className="schedule-step-row">
                  <ScheduleStep i={i} s={s} name={`assign-${i}`} category={form.category} onPatch={(patch) => setStep(i, patch)} {...stepCtx} />
                  <td className="label-col">모바일웹 {CIRCLED[i]}</td>
                  <td className="input-col mobile-cell">
                    {s.mobileStatus ? (
                      <>
                        <span className="status-chip st-blue">{s.mobileStatus}</span>
                        <div className="sub-text">
                          {s.reportedBy} · {s.reportedAt && new Date(s.reportedAt).toLocaleString('ko-KR')}
                        </div>
                        {s.mobileMemo && <div className="sub-text">“{s.mobileMemo}”</div>}
                        <WorkRecord record={s.workRecord} onMore={() => navigateForward(`/contracts/${contractId}?tab=${encodeURIComponent('시공관리')}&focus=progress`)} />
                      </>
                    ) : (
                      <span className="sub-text">
                        ⓘ 시공기사가 모바일웹에서 보고한 '시공상태'가 표시됩니다. 표시값이 없을 경우 <span className="text-blue">'입력 전'</span>입니다.
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}

            <tr>
              <td className="label-col">시공상태(최종)</td>
              <td className="input-col" colSpan={5}>
                <p className="orange-guide">
                  ⓘ 기사가 보고한 '모바일웹' 상태값을 확인하신 후 아래 최종 시공상태 값을 선택해 주세요.
                  <br />ⓘ 아래 설정하신 상태값이 '고객 모바일웹(계약서 링크)'에 표시됩니다.
                </p>
                <div className="inline-fields">
                  {WORK_STATUS.map((v) => (
                    <React.Fragment key={v}>
                      <label className="radio-item">
                        <input type="radio" name="status" checked={form.status === v} onChange={() => set('status', v)} /> {v}
                      </label>
                      {v === '시공완료' && (
                        <input type="date" className="input-text" value={form.completedDate || ''} disabled={form.status !== '시공완료'} onChange={(e) => set('completedDate', e.target.value)} title="시공완료일" />
                      )}
                      {v === '취소' && (
                        <>
                          <input className="input-text" placeholder="취소사유" value={form.cancelReason || ''} disabled={form.status !== '취소'} onChange={(e) => set('cancelReason', e.target.value)} style={{ width: 220 }} />
                          <input type="date" className="input-text" value={form.canceledDate || ''} disabled={form.status !== '취소'} onChange={(e) => set('canceledDate', e.target.value)} title="취소일" />
                        </>
                      )}
                    </React.Fragment>
                  ))}
                </div>
              </td>
            </tr>
          </tbody>
        </table>

        {/* ---------------- 4. 해피콜 ---------------- */}
        <h3 className="form-section-title">&gt; 해피콜 / 고객 응대 메모</h3>
        <textarea className="input-text full" rows={3} name="happyCallMemo" value={form.happyCallMemo} onChange={onField} placeholder="해피콜 통화 내용, 고객 요청사항 등 (내부용)" />

        <div className="form-bottom-btns">
          <button type="submit" className="btn-dark-lg" disabled={saving}>{saving ? '저장 중...' : '확인'}</button>
          <button type="button" className="btn-dark-lg cancel" onClick={() => close()}>취소</button>
          {showAmount && currentHasFeature('estimate') && (
            <button type="button" className="btn-outline-action" onClick={() => setEstimateOpen(true)} title="저장하기 전에도 지금 적은 내용으로 만듭니다">📄 견적서</button>
          )}
          {isEdit && (
            <button type="button" className="btn-outline-action" onClick={() => setViewOpen(true)}>계약서 보기 / 서명요청</button>
          )}
        </div>
      </form>

      {/* ---------------- 5. 변경이력 ---------------- */}
      {isEdit && contract.history?.length > 0 && (
        <>
          <h3 className="form-section-title">&gt; 변경이력</h3>
          <div className="table-responsive">
            <table className="customer-table history-table">
              <thead>
                <tr>
                  <th>일시</th>
                  <th>변경자</th>
                  <th>내용</th>
                  <th>변경사항</th>
                </tr>
              </thead>
              <tbody>
                {[...contract.history].reverse().map((h, i) => (
                  <tr key={i}>
                    <td className="nowrap">{new Date(h.at).toLocaleString('ko-KR')}</td>
                    <td>{h.byName}</td>
                    <td>{h.action}</td>
                    <td className="text-left">
                      {h.changes?.map((c, j) => (
                        <div key={j}>
                          <strong>{c.label}</strong>: {c.from} → {c.to}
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

      {estimateOpen && <EstimateModal contracts={[form, ...(isEdit ? [] : extras)]} company={company} onClose={() => setEstimateOpen(false)} />}
      {viewOpen && <ContractViewModal contractId={contractId} onClose={() => setViewOpen(false)} />}
      {signFlow && <OnSiteSign ids={signFlow.ids} onClose={() => close(signFlow.saved, false)} />}
    </div>
  );
}

// [+ 시공 추가]로 늘어나는 시공 하나: 시공 구분 + 시공내역·금액 + 입금 + 일정(기사 배정) — 저장하면 그 계약에 들어감
function ExtraWork({ no, work, products, showAmount, stepCtx, onChange, onRemove }) {
  const [all, setAll] = useState(false);
  const lineTotal = work.lineItems.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0);
  const payments = work.payments || [];
  const amounts = calcAmounts({ ...work, payments, totalAmount: work.lineItems.length ? lineTotal : work.totalAmount });
  // 이 시공의 입금 줄 고치기
  const setPay = (i, patch) => onChange({ payments: payments.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const steps = work.schedules?.length ? work.schedules : [emptySchedule()];
  const [schedOpen, setSchedOpen] = useState(false); // 일정 칸 펼침 (휴대폰·태블릿에서만 접힘)
  // 이 시공의 일정 회차 고치기
  const setStep = (i, patch) => onChange({ schedules: steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  // 라디오 버튼 묶음
  const radios = (field, values) =>
    values.map((v) => (
      <label key={v} className="radio-item">
        <input type="radio" name={`extra${no}-${field}`} checked={work[field] === v} onChange={() => onChange({ [field]: v })} /> {v}
      </label>
    ));

  return (
    <>
      <h3 className="form-section-title extra-work-title">
        &gt; 추가 시공 {no} — {work.category}
        <button type="button" className="btn-text-danger" onClick={onRemove}>
          이 시공 빼기
        </button>
      </h3>
      <table className="form-grid-table">
        <tbody>
          <tr>
            <td className="label-col">구분</td>
            <td className="input-col">{radios('category', catsWith(work.category))}</td>
          </tr>
          <tr>
            <td className="label-col">시공종류</td>
            <td className="input-col">{radios('workType', WORK_TYPES)}</td>
          </tr>
          <tr>
            <td className="label-col">접수형태</td>
            <td className="input-col">{radios('receptionType', RECEPTION_TYPES)}</td>
          </tr>
          <tr>
            <td className="label-col">시공선택</td>
            <td className="input-col">
              <ProductLines
                products={products}
                category={work.category}
                all={all}
                onAll={setAll}
                lines={work.lineItems}
                onLines={(lines) => onChange({ lineItems: lines })}
                showPrice={showAmount}
                paint={paintOn(work.category)}
              />
            </td>
          </tr>
          <tr>
            <td className="label-col">추가 시공내용</td>
            <td className="input-col">
              <textarea className="input-text full" rows={2} value={work.items} onChange={(e) => onChange({ items: e.target.value })} placeholder="상품 외 추가 내용" />
            </td>
          </tr>
          {showAmount && (
            <tr>
              <td className="label-col">금액</td>
              <td className="input-col">
                <div className="amount-fields">
                  <label className="inline-label">
                    시공총액
                    {work.lineItems.length ? <strong>{won(amounts.total)}원</strong> : <MoneyInput value={work.totalAmount} onChange={(v) => onChange({ totalAmount: v })} />}
                  </label>
                  <label className="inline-label">
                    할인 <MoneyInput value={work.discount} onChange={(v) => onChange({ discount: v })} placeholder="예: 10000" />
                  </label>
                  <label className="inline-label">
                    상품권 <MoneyInput value={work.voucher} onChange={(v) => onChange({ voucher: v })} />
                  </label>
                  <span className="calc-result">
                    실계약금 <strong>{won(amounts.actual)}</strong>원
                  </span>
                </div>
              </td>
            </tr>
          )}
          {showAmount && (
            <tr>
              <td className="label-col">
                입금 내역<span className="star">*</span>
              </td>
              <td className="input-col">
                {payments.map((p, i) => (
                  <div key={i} className="inline-fields schedule-row">
                    <input type="date" className="input-text" value={p.date} onChange={(e) => setPay(i, { date: e.target.value })} />
                    <select className="input-text" value={p.kind} onChange={(e) => setPay(i, { kind: e.target.value })}>
                      {PAYMENT_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                    <select className="input-text" value={p.method} onChange={(e) => setPay(i, { method: e.target.value })}>
                      {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                    <MoneyInput value={p.amount} onChange={(v) => setPay(i, { amount: v })} placeholder="금액" />
                    <input className="input-text" value={p.memo || ''} onChange={(e) => setPay(i, { memo: e.target.value })} placeholder="메모 (입금자명 등)" />
                    <PaymentPhotos contractId={null} payment={p} onChange={(patch) => setPay(i, patch)} />
                    <button type="button" className="btn-text-danger pay-row-delete" onClick={() => onChange({ payments: payments.filter((_, j) => j !== i) })}>삭제</button>
                  </div>
                ))}
                <div className="inline-fields">
                  <button
                    type="button"
                    className="btn-dark-sm"
                    onClick={() => onChange({ payments: [...payments, { date: today(), kind: payments.length ? '잔금' : '계약금', method: PAYMENT_METHODS[0], amount: '', memo: '' }] })}
                  >
                    + 입금 추가
                  </button>
                  <span className="calc-result">
                    입금 <strong>{won(amounts.paid)}</strong>원 / 잔액 <strong className={amounts.balance > 0 ? 'text-red' : ''}>{won(amounts.balance)}</strong>원
                  </span>
                </div>
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {/* 휴대폰·태블릿: 일정 칸은 접어 두고 누르면 펼침 (PC는 제목 없이 항상 펼침) — 시공일자 권한이 없으면 일정 칸 없음 */}
      {!stepCtx.readOnly && (
        <>
          <h4 className={`fold-mobile-title fold-touch-only ${schedOpen ? 'open' : ''}`}>
            <button type="button" className="fold-mobile-btn" onClick={() => setSchedOpen((v) => !v)} aria-expanded={schedOpen}>
              추가 시공 {no} 일정 ({work.category}) <span className="fold-mobile-hint">{schedOpen ? '▲ 접기' : '▼ 눌러서 펼치기'}</span>
            </button>
          </h4>
          <table className={`form-grid-table extra-work-schedule fold-mobile ${schedOpen ? 'open' : ''}`}>
            <tbody>
              {steps.map((s, i) => (
                <tr key={i} className="schedule-step-row">
                  <ScheduleStep i={i} s={s} name={`extra${no}-assign-${i}`} category={work.category} onPatch={(patch) => setStep(i, patch)} {...stepCtx} />
                </tr>
              ))}
              <tr>
                <td className="label-col">일정</td>
                <td className="input-col" colSpan={3}>
                  <div className="inline-fields">
                    {steps.length < MAX_SCHEDULE_STEPS && (
                      <button type="button" className="btn-dark-sm" onClick={() => onChange({ schedules: [...steps, emptySchedule()] })}>
                        + 회차 추가
                      </button>
                    )}
                    {steps.length > 1 && (
                      <button type="button" className="btn-text-danger" onClick={() => onChange({ schedules: steps.slice(0, -1) })}>
                        마지막 회차 빼기
                      </button>
                    )}
                    <span className="sub-text">이 시공({work.category})의 시공일·담당 기사입니다. 비워 두면 등록 뒤 그 계약에서 정해도 됩니다.</span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

// 시공 회차 하나의 칸들: 시공일·시간 + 시공담당(기사/팀 배정, 휴무 표시)
//   본 계약의 시공정보와 [+ 시공 추가]의 일정에서 같이 씀. 휴무(offs)는 부모가 입력된 날짜로 불러 줌
function ScheduleStep({ i, s, name, category, onPatch, settings, timeOpts, engineers, crewTeams, offs }) {
  // 그 기사의 그날 휴무
  const offOf = (engineerId, date) => offs.find((o) => String(o.engineerId) === String(engineerId) && o.date === date);
  const slot = slotOf(s, settings);
  const selectedOff = s.assignType === ASSIGN_TYPES.ENGINEER && s.engineerId && s.date ? offOf(s.engineerId, s.date) : null;
  const blocked = selectedOff && offBlocks(selectedOff.period, slot);
  const dayOffs = s.date ? offs.filter((o) => o.date === s.date) : [];
  return (
    <>
      <td className="label-col">시공 등록 {CIRCLED[i]}</td>
      <td className="input-col">
        <div className="inline-fields">
          <input type="date" className="input-text" value={s.date} onChange={(e) => onPatch({ date: e.target.value })} />
          <button type="button" className="btn-dark-sm" onClick={() => onPatch({ date: '', time: '', ampm: '' })}>초기화</button>
          <select className="input-text" value={timeValueOf(s)} onChange={(e) => onPatch(timeFieldsOf(e.target.value))}>
            <option value="">시간</option>
            <option value="ANY">무관</option>
            <option value="AM">오전(시간미정)</option>
            <option value="PM">오후(시간미정)</option>
            {timeOpts.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>
        {dayOffs.length > 0 && (
          <div className="sub-text off-hint">
            이날 휴무: {dayOffs.map((o) => `${o.engineerName}(${OFF_LABEL[o.period]})`).join(', ')}
          </div>
        )}
      </td>
      <td className="label-col">
        시공담당 {CIRCLED[i]}
        <div className="assign-type">
          {[
            [ASSIGN_TYPES.ENGINEER, '기사배정'],
            [ASSIGN_TYPES.TEAM, '팀배정'],
          ].map(([v, label]) => (
            <label key={v}>
              <input
                type="radio"
                name={name}
                checked={s.assignType === v}
                onChange={() => onPatch({ assignType: v, engineerId: '', teamId: '' })}
              />{' '}
              {label}
            </label>
          ))}
        </div>
      </td>
      <td className="input-col">
        <div className="inline-fields">
          {s.assignType === ASSIGN_TYPES.TEAM ? (
            <select className="input-text" value={s.teamId} onChange={(e) => onPatch({ teamId: e.target.value })}>
              <option value="">팀선택</option>
              {crewTeams.map((t) => {
                const st = s.date ? teamOffStatus(t.id, engineers, (id) => offOf(id, s.date), slot) : null;
                return (
                  <option key={t.id} value={t.id} disabled={st?.allOff && String(t.id) !== String(s.teamId)}>
                    {t.name}
                    {st?.total ? ` (${st.total}명${st.offCount ? `, 휴무 ${st.offCount}명` : ''})` : ''}
                    {st?.allOff ? ' — 전원 휴무' : ''}
                  </option>
                );
              })}
            </select>
          ) : (
            <EngineerPicker
              value={s.engineerId}
              engineers={engineers.filter((en) => doesCategory(en, category))}
              others={engineers.filter((en) => !doesCategory(en, category))}
              fallbackName={s.engineerName}
              placeholder={`${category} 기사 검색`}
              info={(en) => {
                const off = s.date ? offOf(en.id, s.date) : null;
                return { disabled: !!(off && offBlocks(off.period, slot)) && String(en.id) !== String(s.engineerId), note: off ? `${OFF_LABEL[off.period]}휴무` : '' };
              }}
              onChange={(id) => onPatch({ engineerId: id })}
            />
          )}
          <button type="button" className="btn-dark-sm" onClick={() => onPatch({ engineerId: '', teamId: '' })}>초기화</button>
        </div>
        {s.assignType === ASSIGN_TYPES.TEAM && s.teamId && s.date && teamOffStatus(s.teamId, engineers, (id) => offOf(id, s.date), slot).allOff && (
          <div className="text-red off-hint">
            선택한 팀은 이 시간대에 팀원 전원이 휴무입니다.{slot === null && ' 오전/오후 시간을 지정하면 배정할 수 있습니다.'}
          </div>
        )}
        {blocked && (
          <div className="text-red off-hint">
            {engineers.find((en) => String(en.id) === String(s.engineerId))?.name || s.engineerName || '선택한 기사'} 기사는 이날 {OFF_LABEL[selectedOff.period]} 휴무입니다.
            {selectedOff.period !== 'DAY' && slot === null && ` ${selectedOff.period === 'AM' ? '오후' : '오전'} 시간을 선택하면 배정할 수 있습니다.`}
          </div>
        )}
      </td>
    </>
  );
}

// 상품 고르기 + 고른 상품 목록: [패키지] [추가시공품목] 따로 — 각 선택 칸 바로 아래에 그 종류 상품만 쌓임
//   products: 업체 상품 전체, category: 고른 구분(줄눈·청소…), all: 전체 상품 보기
//   패키지·추가시공품목 모두 고른 구분(줄눈·청소·나노코팅…) 것만 — [전체 상품 보기]면 모든 구분 ([구분] 표시)
//   lines: 상품내역(lineItems), 줄마다 kind('패키지'|'추가시공품목') — 예전 줄은 상품의 구분으로 판단
const ADDON = '추가시공품목';
// 상세품목 칸 높이: 줄바꿈과 글자 수에 맞춰 (최대 6줄, 넘으면 스크롤)
const detailRows = (text) => Math.min(6, Math.max(1, String(text || '').split('\n').reduce((n, x) => n + Math.max(1, Math.ceil(x.length / 26)), 0)));
const kindOfProduct = (p) => (p && p.kind && p.kind !== '패키지' ? ADDON : '패키지');
// 상품 품목 줄 (패키지·추가 상품, 수량·단가)
function ProductLines({ products, category, all, onAll, lines, onLines, showPrice = true, paint = false }) {
  // 이름 가나다순, 숫자는 크기대로 (메디알레1 → 2 → … → 10), 이름이 같으면 등록 번호순
  const byName = (a, b) => String(a.name || '').trim().localeCompare(String(b.name || '').trim(), 'ko', { numeric: true }) || a.id - b.id;
  // 줄의 종류: 상품관리의 그 상품 구분이 기준 (상품 번호로, 없으면 같은 이름으로 찾음 — 예전 프로그램에서 가져온 계약은 이름만 있음)
  //   상품관리에 없는 줄(직접입력)은 넣은 칸의 종류(kind), 그것도 없으면 패키지
  const lineKind = (l) => {
    const p = products.find((x) => l.productId && x.id === Number(l.productId)) || products.find((x) => x.name.trim() === String(l.name || '').trim());
    return p ? kindOfProduct(p) : l.kind === ADDON ? ADDON : '패키지';
  };
  const pickable = products.filter((p) => p.visible !== false && p.active !== false); // 고르는 칸에는 노출 중인 상품만
  const groups = [
    { kind: '패키지', items: pickable.filter((p) => kindOfProduct(p) === '패키지' && (all || p.category === category)).sort(byName) },
    { kind: ADDON, items: pickable.filter((p) => kindOfProduct(p) === ADDON && (all || p.category === category)).sort(byName) },
  ];
  // 품목 줄 i 고치기
  const setLine = (i, patch) => onLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  // 상품을 골라 품목 줄 추가
  const add = (kind, id) => {
    const p = products.find((x) => x.id === Number(id));
    if (!p) return;
    const detail = [p.detail, p.freeDetail && `[무료시공] ${p.freeDetail}`].filter(Boolean).join('\n');
    onLines([...lines, { productId: p.id, kind, name: p.name, detail, qty: 1, unitPrice: p.price, ...(paint && p.warranty ? { warranty: p.warranty } : {}) }]);
  };
  // 신화탄성 양식: 줄마다 시공장소 체크
  const togglePlace = (i, place) => {
    const cur = lines[i].places || [];
    setLine(i, { places: cur.includes(place) ? cur.filter((x) => x !== place) : [...cur, place] });
  };
  // 상품 고르기 목록에 보일 이름 ([구분] 이름 — 가격)
  const label = (g, p) => `${all ? `[${p.category}] ` : ''}${p.name}${showPrice ? ` — ${won(p.price)}원` : ''}`;
  return (
    <div className="product-picker">
      {groups.map((g) => {
        const mine = lines.map((l, i) => ({ l, i })).filter(({ l }) => lineKind(l) === g.kind);
        return (
          <div key={g.kind} className="product-group">
            <div className="inline-fields product-pick-row">
              <span className="product-pick-label">{g.kind}</span>
              <select className="input-text product-select" value="" onChange={(e) => add(g.kind, e.target.value)}>
                <option value="">
                  + {g.kind} 선택 ({g.items.length}개)
                </option>
                {g.items.map((p) => (
                  <option key={p.id} value={p.id}>
                    {label(g, p)}
                  </option>
                ))}
              </select>
              <ProductSearch items={g.items} kind={g.kind} label={(p) => label(g, p)} onPick={(p) => add(g.kind, p.id)} />
              <button type="button" className="btn-dark-sm" onClick={() => onLines([...lines, { productId: null, kind: g.kind, name: '', detail: '', qty: 1, unitPrice: 0 }])}>
                + 직접입력
              </button>
              {!g.items.length && <span className="sub-text text-orange">'설정 &gt; 상품관리'에서 {all ? '' : `${category} `}{g.kind} 상품을 등록해 주세요.</span>}
            </div>
            {mine.length > 0 && (
              <table className="line-items">
                <thead>
                  <tr>
                    <th>상품명</th>
                    <th>{paint ? '시공장소 · 품질보증 · 구역' : '상세품목'}</th>
                    {showPrice && <th>금액</th>}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {mine.map(({ l, i }) => (
                    <tr key={i}>
                      <td data-label="상품명">
                        <input className={`input-text full ${!String(l.name || '').trim() ? 'input-missing' : ''}`} value={l.name} onChange={(e) => setLine(i, { name: e.target.value })} placeholder="상품명 (필수)" />
                      </td>
                      <td data-label={paint ? '시공장소 · 품질보증 · 구역' : '상세품목'}>
                        {paint && isMoldLine(l) ? (
                          <span className="sub-text">아래 '곰팡이방지 · AS' 체크로 관리</span>
                        ) : paint ? (
                          <div className="paint-line">
                            <div className="paint-places">
                              {PAINT_PLACES.map((pl) => (
                                <label key={pl} className="radio-item">
                                  <input type="checkbox" checked={(l.places || []).includes(pl)} onChange={() => togglePlace(i, pl)} /> {pl}
                                </label>
                              ))}
                            </div>
                            <div className="inline-fields">
                              <input className="input-text li-warranty" value={l.warranty || ''} onChange={(e) => setLine(i, { warranty: e.target.value })} placeholder="A/S 기간 (10년)" title="품질보증 A/S 기간 (예: 10년)" />
                              <input className="input-text li-zone" value={l.zone || ''} onChange={(e) => setLine(i, { zone: e.target.value })} placeholder="비고(구역)" />
                            </div>
                            {l.detail && <div className="sub-text pre-wrap paint-line-detail">{l.detail}</div>}
                          </div>
                        ) : (
                          <textarea className="input-text full line-detail" rows={detailRows(l.detail)} value={l.detail} onChange={(e) => setLine(i, { detail: e.target.value })} />
                        )}
                      </td>
                      {/* 수량 칸은 없앰 (한 줄 = 1개). 예전에 수량을 2 이상으로 넣은 줄만 수량을 함께 보여 줌 */}
                      {showPrice && (
                        <td data-label="금액" className="line-price">
                          <MoneyInput value={l.unitPrice} onChange={(v) => setLine(i, { unitPrice: v })} />
                          {Number(l.qty) > 1 && (
                            <div className="sub-text">
                              × {l.qty}개 = {won(Number(l.qty) * (Number(l.unitPrice) || 0))}원
                            </div>
                          )}
                        </td>
                      )}
                      <td className="line-delete">
                        <button type="button" className="btn-text-danger" onClick={() => onLines(lines.filter((_, j) => j !== i))}>삭제</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        );
      })}
      <label className="radio-item">
        <input type="checkbox" checked={all} onChange={(e) => onAll(e.target.checked)} /> 전체 상품 보기 (다른 시공 구분의 상품도 고르기)
      </label>
    </div>
  );
}

// 상품 이름으로 찾기: 글자를 치면 맞는 상품이 아래에 나오고, 누르면 추가 (목록에서 고르는 칸은 그대로)
function ProductSearch({ items, kind, label, onPick }) {
  const [q, setQ] = useState('');
  const key = q.trim().replace(/\s+/g, '').toLowerCase();
  const hits = key ? items.filter((p) => `${p.name}${p.detail || ''}`.replace(/\s+/g, '').toLowerCase().includes(key)).slice(0, 12) : [];
  return (
    <span className="product-search">
      <input className="input-text" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`🔍 ${kind} 검색`} />
      {key && (
        <span className="product-search-list">
          {hits.length === 0 && <span className="product-search-empty">찾는 상품이 없습니다</span>}
          {hits.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                onPick(p);
                setQ('');
              }}
            >
              {label(p)}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

// 세대 참고 링크 (기능 householdLinks): 제목 + 주소 줄 여러 개 (최대 30개, http(s) 주소만 저장됨)
function LinksEditor({ links, onChange }) {
  // 링크 줄 i 고치기
  const setRow = (i, patch) => onChange(links.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="links-editor">
      {links.map((l, i) => (
        <div key={i} className="inline-fields link-row">
          <input className="input-text" value={l.title || ''} onChange={(e) => setRow(i, { title: e.target.value })} placeholder="제목 (예: 도면 공유 폴더)" maxLength={50} />
          <input className="input-text link-url" value={l.url || ''} onChange={(e) => setRow(i, { url: e.target.value })} placeholder="https://..." maxLength={500} />
          <button type="button" className="btn-text-danger" onClick={() => onChange(links.filter((_, j) => j !== i))}>
            삭제
          </button>
        </div>
      ))}
      {links.length < 30 && (
        <button type="button" className="btn-dark-sm" onClick={() => onChange([...links, { title: '', url: '' }])}>
          + 링크 추가
        </button>
      )}
      <div className="sub-text">세대별 참고 링크 (도면·사진 공유 폴더, 제품 페이지 등). 사무실·기사만 봅니다.</div>
    </div>
  );
}
