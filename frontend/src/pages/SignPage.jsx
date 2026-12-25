// 고객 전자서명 화면
import React, { useEffect, useRef, useState } from 'react';
import { usePageTitle } from '../utils/title.js';
import { esign } from '../api/index.js';
import ContractDocument from '../components/ContractDocument.jsx';
import ContractDrawings from '../components/ContractDrawings.jsx';

// 고객용 전자서명 페이지 (/sign/:token). 로그인 없이 링크로만 접근합니다.
//   계약 등록 직후 그 자리에서 서명받을 때(OnSiteSign)도 같은 화면을 씀 — onDone: 서명 완료 뒤 부를 함수
export default function SignPage({ token, onDone }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [signerName, setSignerName] = useState('');
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const hasInk = useRef(false);
  const [inked, setInked] = useState(false); // 서명했는지 (빈 칸 안내 글 숨기기)
  usePageTitle(`전자계약서 서명${data?.company?.name ? ` · ${data.company.name}` : ''}`, '전자계약서');

  // 링크(token)로 서명할 계약서를 불러옴 — 만료·이미 서명이면 안내
  useEffect(() => {
    esign
      .getByToken(token)
      .then((d) => {
        setData(d);
        setSignerName(d.contract.customerName);
        if (d.contract.esign?.status === '서명완료') setDone(true);
      })
      .catch((e) => setError(e.message));
  }, [token]);

  // 캔버스를 화면 크기에 맞춰 선명하게
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    const { width, height } = canvas.getBoundingClientRect();
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#111';
  }, [data, done]);

  // 누른 자리를 서명 칸 안의 좌표로
  const point = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  };

  // 서명 칸에 펜(손가락·마우스)을 댐 → 선 시작
  const onDown = (e) => {
    e.preventDefault();
    canvasRef.current.setPointerCapture(e.pointerId);
    drawing.current = true;
    const ctx = canvasRef.current.getContext('2d');
    ctx.beginPath();
    ctx.moveTo(...point(e));
  };
  // 움직이는 대로 선 긋기
  const onMove = (e) => {
    if (!drawing.current) return;
    const ctx = canvasRef.current.getContext('2d');
    ctx.lineTo(...point(e));
    ctx.stroke();
    if (!hasInk.current) setInked(true);
    hasInk.current = true;
  };
  // 손을 뗌 → 선 끝
  const onUp = () => {
    drawing.current = false;
  };

  // [다시 쓰기]: 서명 칸 지우기
  const clear = () => {
    const c = canvasRef.current;
    c.getContext('2d').clearRect(0, 0, c.width, c.height);
    hasInk.current = false;
    setInked(false);
  };

  // [서명 완료]: 서명을 그림으로 만들어 서버에 보냄
  const submit = async () => {
    if (!hasInk.current) {
      alert('서명란에 서명해 주세요.');
      return;
    }
    setSubmitting(true);
    try {
      const signature = canvasRef.current.toDataURL('image/png');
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
            <div className="sign-pad-wrap">
              <canvas
                ref={canvasRef}
                className="sign-pad"
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerLeave={onUp}
              />
              {!inked && <span className="sign-pad-hint">✍ 여기에 서명해 주세요</span>}
              <button type="button" className="btn-link" onClick={clear}>지우기</button>
            </div>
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
