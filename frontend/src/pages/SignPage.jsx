// 고객 전자서명 화면
import React, { useEffect, useRef, useState } from 'react';
import { usePageTitle } from '../utils/title.js';
import { esign } from '../api/index.js';
import ContractDocument from '../components/ContractDocument.jsx';
import ContractDrawings from '../components/ContractDrawings.jsx';
import SignPad from '../components/SignPad.jsx';
import { setViewerSymbols } from '../utils/drawingSymbols.js';

// 고객용 전자서명 페이지 (/sign/:token). 로그인 없이 링크로만 접근합니다.
//   계약 등록 직후 그 자리에서 서명받을 때(OnSiteSign)도 같은 화면을 씀 — onDone: 서명 완료 뒤 부를 함수
export default function SignPage({ token, onDone }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [signerName, setSignerName] = useState('');
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const pad = useRef(null); // 서명 칸 (SignPad)
  usePageTitle(`전자계약서 서명${data?.company?.name ? ` · ${data.company.name}` : ''}`, '전자계약서');

  // 링크(token)로 서명할 계약서를 불러옴 — 만료·이미 서명이면 안내
  useEffect(() => {
    esign
      .getByToken(token)
      .then((d) => {
        setViewerSymbols(d.company?.drawingSymbols); // 도면 아이콘 그림 (기능 drawingSymbols)
        setData(d);
        setSignerName(d.contract.customerName);
        if (d.contract.esign?.status === '서명완료') setDone(true);
      })
      .catch((e) => setError(e.message));
  }, [token]);

  // [서명 완료]: 서명을 그림으로 만들어 서버에 보냄
  const submit = async () => {
    const signature = pad.current?.image();
    if (!signature) {
      alert('서명란에 서명해 주세요.');
      return;
    }
    setSubmitting(true);
    try {
      await esign.sign(token, { signerName, signature, agreed });
      // 방금 한 서명과 '서명완료' 상태를 계약서에 바로 보여줌
      const signedAt = new Date().toISOString();
      const mark = (c) => ({ ...c, esign: { ...c.esign, status: '서명완료', signerName: signerName.trim(), signature, signedAt } });
      setData((d) => ({ ...d, contract: mark(d.contract), contracts: (d.contracts || [d.contract]).map(mark) }));
      setDone(true);
      onDone?.();
    } catch (e) {
      alert(e.message);
      setSubmitting(false);
    }
  };

  if (error)
    return (
      <div className="sign-page">
        <div className="sign-card">
          <h2>계약서 링크 오류</h2>
          <p>{error}</p>
          <p className="sub-text">카카오 알림톡의 버튼을 다시 눌러 주시거나, 업체에 새 링크를 요청해 주세요.</p>
        </div>
      </div>
    );
  if (!data) return <div className="page-loading">불러오는 중...</div>;

  return (
    <div className="sign-page">
      <div className="sign-card printable">
        {/* 서명한 계약서를 고객이 PDF 로 보관 (인쇄 창에서 'PDF로 저장') */}
        <div className="sign-print no-print">
          <button type="button" className="btn-confirm outline" onClick={() => window.print()}>📄 인쇄 / PDF 저장</button>
        </div>
        <ContractDocument contract={data.contract} contracts={data.contracts} company={data.company} showStatus />
        {data.contracts.some((c) => c.drawings?.length) && <ContractDrawings load={() => esign.drawings(token)} />}

        {done ? (
          <div className="sign-done no-print">✅ 서명이 완료되었습니다. 감사합니다.</div>
        ) : (
          <div className="sign-form no-print">
            <label className="agree">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> 위 계약 내용을 확인하였으며 이에 동의합니다.
            </label>
            <div className="inline-fields">
              서명자 성함 <input className="input-text" value={signerName} onChange={(e) => setSignerName(e.target.value)} />
            </div>
            <SignPad ref={pad} />
            <button type="button" className="btn-confirm big" disabled={!agreed || submitting} onClick={submit}>
              {submitting ? '제출 중...' : '서명 완료'}
            </button>
            {!agreed && <p className="sign-hint">위 ‘동의합니다’에 체크하면 [서명 완료]를 누를 수 있습니다.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
