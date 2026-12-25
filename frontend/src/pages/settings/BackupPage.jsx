// 설정 > 전체 자료 내려받기 화면
import React, { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { strToU8, zipSync } from 'fflate';
import { backup } from '../../api/index.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import { formatAddress } from '../../utils/format.js';
import { calcAmounts } from '../../utils/contract.js';
import { today } from '../../utils/date.js';
import { extOf, imageBytes } from '../../utils/image.js';

// 전체 자료 내려받기 (설정, 기능 dataExport — 업체 관리자)
//   서버에서 표마다 나눠 받아 → ZIP 한 개: 엑셀(계약·입금·일정·고객·직원·기사·상품·상담내역·매입·재고) + 전체 자료(JSON)
//   엑셀은 보기·검색용, JSON 은 모든 칸을 그대로 담은 원본 보관용 (다시 들여올 때 사용)
const TABLE_LABEL = {
  company: '업체 정보',
  contracts: '계약',
  customers: '고객',
  users: '직원',
  engineers: '기사',
  teams: '팀',
  products: '상품',
  apartments: '아파트',
  callLogs: '상담내역',
  purchases: '매입',
  stocks: '재고',
  engineerOffs: '휴무',
};

// 엑셀 한 칸에 넣기 좋게: 글자·숫자·참거짓만, 목록·묶음은 글자로
const cell = (v) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : v);
// 한 줄의 모든 칸을 엑셀에 넣기 좋게
const flat = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, cell(v)]));

// 계약 자료 → 엑셀 시트 3개 (계약 · 입금 · 시공 회차), 기사·직원은 번호 대신 이름으로
function contractSheets(contracts, engineers, users) {
  const engName = new Map(engineers.map((e) => [e.id, e.name]));
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const main = [];
  const pays = [];
  const steps = [];
  for (const c of contracts) {
    const a = calcAmounts(c);
    main.push({
      번호: c.no ?? '',
      계약일: c.contractDate || '',
      브랜드: c.brand || '',
      구분: c.category || '',
      시공종류: c.workType || '',
      접수: c.receptionType || '',
      상태: c.deletedAt ? '휴지통' : c.status || '',
      고객명: c.customerName || '',
      연락처: c.customerPhone || '',
      연락처2: c.customerPhone2 || '',
      현장: formatAddress(c),
      평형: c.aptType || '',
      입주일: c.moveInDate || '',
      시공내역: (c.lineItems || []).map((l) => `${l.name}${l.qty > 1 ? ` x${l.qty}` : ''}`).join(', ') || c.items || '',
      총금액: a.total,
      할인: a.discount + a.voucher,
      실계약금액: a.actual,
      입금합계: a.paid - a.refund,
      잔액: a.balance,
      담당: userName.get(c.ownerId) || '',
      전자서명: c.esign?.status || '',
      완료일: c.completedDate || '',
      취소일: c.canceledDate || '',
      취소사유: c.cancelReason || '',
      메모: c.memo || '',
      등록: (c.createdAt || '').slice(0, 10),
      수정: (c.updatedAt || '').slice(0, 10),
    });
    for (const p of c.payments || []) {
      pays.push({ 계약번호: c.no ?? '', 고객명: c.customerName || '', 입금일: p.date || '', 종류: p.kind || '', 방법: p.method || '', 금액: p.amount || 0, 입금자: p.payerName || '', 은행카드: p.bankOrCard || '', 승인번호: p.approvalNo || '', 확인자: p.byName || '', 메모: p.memo || '' });
    }
    (c.schedules || []).forEach((s, i) => {
      if (!s.date && !s.engineerId && !s.teamId) return;
      steps.push({ 계약번호: c.no ?? '', 고객명: c.customerName || '', 현장: formatAddress(c), 회차: `${i + 1}차`, 시공일: s.date || '', 시간: [s.ampm, s.time].filter(Boolean).join(' '), 기사: engName.get(s.engineerId) || '', 진행: s.mobileStatus || '' });
    });
  }
  return { main, pays, steps };
}

// 내려받기 화면: [전체 자료 내려받기] → ZIP 한 개
export default function BackupPage() {
  const { handleError } = useAuth();
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState('');
  const [photos, setPhotos] = useState([]); // 설명용 사진 목록 (기능 dataExportPhotos)
  const [withPhotos, setWithPhotos] = useState(true);

  // 처음 열 때: 업체 이름과 표마다 몇 건인지(나눠 받을 크기) 미리 받아 둠
  useEffect(() => {
    backup.info().then((r) => {
      setInfo(r);
      if (r.photos) backup.photoList().then(setPhotos).catch(() => {});
    }, handleError);
  }, [handleError]);

  // 표마다 차례로 받아서 엑셀·JSON 을 만들고 ZIP 으로 묶어 저장
  const run = async () => {
    try {
      setDone('');
      const data = {};
      const totalParts = info.tables.reduce((n, t) => n + Math.max(1, Math.ceil(t.count / t.partSize)), 0);
      let step = 0;
      for (const t of info.tables) {
        data[t.table] = [];
        let offset = 0;
        do {
          step += 1;
          setBusy(`${TABLE_LABEL[t.table] || t.table} 받는 중... (${step}/${totalParts})`);
          const r = await backup.part(t.table, offset);
          data[t.table].push(...r.rows);
          offset += r.rows.length;
          if (!r.rows.length) break;
        } while (offset < t.count);
      }
      // 설명용 사진 (기능 dataExportPhotos): 몇 장씩 받아 '설명용 사진' 폴더에 — 못 받은 사진이 있으면 끝에 알려 줌
      const photoFiles = {};
      let missed = 0;
      if (withPhotos && photos.length) {
        const byId = new Map(photos.map((p) => [p.id, p]));
        const left = photos.map((p) => p.id);
        while (left.length) {
          setBusy(`설명용 사진 받는 중... (${photos.length - left.length + 1}/${photos.length})`);
          const got = await backup.photos(left.slice(0, 20));
          if (!got.length) {
            missed += left.splice(0, 20).length;
            continue;
          }
          for (const g of got) {
            left.splice(left.indexOf(g.id), 1);
            const p = byId.get(g.id);
            try {
              const bytes = await imageBytes(g.image);
              photoFiles[`설명용 사진/${p.folder}/${p.name.replace(/[\\/:*?"<>|]+/g, ' ')}.${extOf(g.image, bytes)}`] = [bytes, { level: 0 }]; // 사진은 이미 압축돼 있음
            } catch {
              missed += 1;
            }
          }
        }
      }
      const photoCount = Object.keys(photoFiles).length;
      setBusy('파일 만드는 중...');
      const wb = XLSX.utils.book_new();
      const add = (name, rows) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ 안내: '자료 없음' }]), name);
      const { main, pays, steps } = contractSheets(data.contracts, data.engineers, data.users);
      add('계약', main);
      add('입금', pays);
      add('일정', steps);
      for (const t of ['customers', 'users', 'engineers', 'teams', 'products', 'callLogs', 'purchases', 'stocks', 'engineerOffs', 'apartments']) add(TABLE_LABEL[t], (data[t] || []).map(flat));
      const xlsx = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
      const date = today();
      const json = strToU8(JSON.stringify({ exportedAt: new Date().toISOString(), company: info.companyName, tables: data }, null, 1));
      const readme = strToU8(
        [
          `${info.companyName} 전체 자료 (${date})`,
          '',
          '- 전체자료.xlsx : 엑셀로 보기·검색 (계약·입금·일정·고객·직원·기사·상품·상담내역·매입·재고)',
          '- 전체자료.json : 모든 칸을 그대로 담은 원본 (다시 들여올 때 사용 — 지우지 말고 보관)',
          ...(photoCount ? [`- 설명용 사진 : 상품 사진·도면 아이콘 예시·상담 문구 그림·아파트 타입 기본 도면 ${photoCount}장`] : []),
          ...(missed ? [`- 받지 못한 설명용 사진 ${missed}장이 있습니다. 다시 내려받아 주세요.`] : []),
          '- 시공 사진·영수증 사진은 들어 있지 않습니다. 시공 사진은 설정 > 시공 사진 정리에서 따로 내려받으세요.',
          '- 비밀번호·서명 그림·고객 링크 값은 보안상 빠져 있습니다.',
          '',
          '개인정보가 들어 있으니 안전한 곳(외장하드·회사 클라우드)에 보관해 주세요.',
        ].join('\n'),
      );
      const zip = zipSync({ '전체자료.xlsx': xlsx, '전체자료.json': json, '읽어주세요.txt': readme, ...photoFiles });
      const url = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `전체자료_${(info.companyName || '업체').replace(/[\\/:*?"<>|]/g, '_')}_${date}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setDone(`내려받기 완료 — 계약 ${data.contracts.length}건, 고객 ${data.customers.length}명${photoCount ? `, 설명용 사진 ${photoCount}장` : ''}${missed ? ` (사진 ${missed}장은 받지 못함 — 다시 내려받아 주세요)` : ''} (${zip.length >= 1024 * 1024 ? `${(zip.length / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(zip.length / 1024))}KB`})`);
    } catch (e) {
      handleError(e);
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="page-card backup-page">
      <h2>전체 자료 내려받기</h2>
      <ul className="notice-list">
        <li>우리 업체의 <b>계약·입금·일정·고객·직원·기사·상품·상담내역·매입·재고</b>를 파일 하나(ZIP)로 내려받습니다.</li>
        <li>ZIP 안에는 <b>엑셀</b>(보기·검색용)과 <b>전체 자료 파일</b>(모든 칸을 그대로 담은 원본)이 들어 있습니다.</li>
        <li>시공 사진·영수증 사진은 들어 있지 않습니다 — 시공 사진은 <b>설정 › 시공 사진 정리</b>에서 따로 내려받으세요. 비밀번호·서명 그림·고객 링크 값은 보안상 빠집니다.</li>
        <li>한 달에 한 번 정도 내려받아 <b>외장하드·회사 클라우드</b>에 보관하시길 권합니다. 개인정보가 들어 있으니 아무에게나 보내지 마세요.</li>
      </ul>
      {!info ? (
        <p className="sub-text">불러오는 중...</p>
      ) : (
        <>
          <div className="backup-counts">
            {info.tables
              .filter((t) => t.table !== 'company')
              .map((t) => (
                <span key={t.table} className="backup-count">
                  {TABLE_LABEL[t.table] || t.table} <b>{t.count}</b>
                </span>
              ))}
          </div>
          {photos.length > 0 && (
            <label className="backup-photos">
              <input type="checkbox" checked={withPhotos} onChange={(e) => setWithPhotos(e.target.checked)} disabled={!!busy} /> 설명용 사진도 함께 받기 <b>{photos.length}장</b>
              <span className="sub-text"> 상품 사진 · 도면 아이콘 예시 · 상담 문구 그림 · 아파트 타입 기본 도면</span>
            </label>
          )}
          <div className="inline-fields">
            <button type="button" className="btn-dark-lg" onClick={run} disabled={!!busy}>
              📦 전체 자료 내려받기
            </button>
            {busy && <span className="sub-text">⏳ {busy}</span>}
            {done && <span className="text-done">✅ {done}</span>}
          </div>
        </>
      )}
    </div>
  );
}
