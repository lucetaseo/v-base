// 계약서 스캔 칸 (종이 계약서 사진 → AI 로 읽어 양식 채우기)
import React, { useEffect, useState } from 'react';
import PhotoPickButton from './CameraButton.jsx';
import { contracts as contractApi } from '../api/index.js';
import { compressImage } from '../utils/image.js';
import { won } from '../utils/format.js';
import { currentHasFeature } from '../constants.js';

// 계약서 스캔 (기능 contractScan) — 계약 등록 화면 맨 위
//   종이 계약서 사진 → AI 가 읽은 값을 보여 주고, 사람이 확인·고친 뒤 [양식에 넣기]
//   확실하지 않은 칸(uncertain)은 노란색 '확인 필요' — 저장은 평소처럼 [저장] 버튼
//   onApply(values, images): 넣을 값과 계약서 사진 목록(종이 계약서 사진으로 함께 올림)
const FIELDS = [
  ['customerName', '계약자'],
  ['customerPhone', '연락처'],
  ['customerPhone2', '연락처②'],
  ['aptName', '주소(아파트)'],
  ['dong', '동'],
  ['ho', '호'],
  ['contractDate', '계약일'],
  ['moveInDate', '입주일'],
  ['totalAmount', '총 금액'],
  ['discount', '할인'],
  ['memo', '메모'],
];

export default function ContractScan({ onApply, onError }) {
  const [status, setStatus] = useState(null); // null: 확인 중, { configured }
  const [busy, setBusy] = useState('');
  const [image, setImage] = useState([]); // 고른 계약서 사진들 (여러 장이면 쪽 순서)
  const [result, setResult] = useState(null);
  const [attach, setAttach] = useState(true);

  // 서버에 AI 키가 설정돼 있는지 확인 (없으면 안내만)
  useEffect(() => {
    contractApi.scanStatus().then(setStatus, () => setStatus({ configured: false }));
  }, []);

  // 사진 고르기 → 줄여서 서버로 보내 AI 가 읽은 값 받기
  const pick = async (e) => {
    // 여러 장 (기능 contractScanPages): 여러 쪽 계약서를 최대 3장 — 쪽 순서대로 골라 주세요
    const multi = currentHasFeature('contractScanPages');
    const files = [...(e.target.files || [])].slice(0, multi ? 3 : 1);
    const over = multi && (e.target.files?.length || 0) > 3;
    e.target.value = '';
    if (!files.length) return;
    try {
      if (over) window.alert('계약서 사진은 3장까지 한 번에 읽습니다. 앞의 3장만 읽을게요.');
      setBusy('사진 줄이는 중...');
      // 글씨가 보이게 크게 (긴 변 2000px, 1장이면 약 1.5MB — 여러 장이면 서버 한 번 요청 크기에 맞게 장당 약 1MB)
      const imgs = [];
      for (const f of files) imgs.push(await compressImage(f, { maxSize: 2000, quality: 0.85, maxBytes: (files.length > 1 ? 1000 : 1500) * 1024 }));
      setImage(imgs);
      setBusy(`AI 가 계약서${imgs.length > 1 ? ` ${imgs.length}장` : ''}을 읽는 중... (10~40초)`);
      setResult(await contractApi.scanPaper(imgs.length > 1 ? imgs : imgs[0]));
    } catch (err) {
      onError?.(err);
    } finally {
      setBusy('');
    }
  };

  // 읽은 값 고치기 (고치면 '확인 필요' 표시가 사라짐)
  const set = (k, v) => setResult((r) => ({ ...r, [k]: v, uncertain: r.uncertain.filter((x) => x !== k) }));
  // 읽은 품목 i번째 줄 고치기
  const setLine = (i, patch) => setResult((r) => ({ ...r, lineItems: r.lineItems.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));

  // [양식에 넣기]: 확인한 값을 계약 등록 양식에 넣음 (사진도 함께 올릴지 선택)
  const apply = () => {
    onApply(result, attach ? image : []);
    setResult(null);
    setImage([]);
  };

  if (status && !status.configured) {
    return <p className="info-guide">ⓘ 계약서 스캔: 아직 연결되지 않았습니다. (운영자가 서버에 AI 키를 넣으면 사용할 수 있습니다)</p>;
  }
  // AI 가 확실하지 않다고 한 칸인지
  const unsure = (k) => result?.uncertain?.includes(k);
  return (
    <div className="scan-box">
      <div className="inline-fields">
        <PhotoPickButton className="btn-outline-action" title="종이 계약서를 찍거나 사진을 고르세요" onChange={pick} disabled={!status || !!busy}>
          📷 종이 계약서 스캔으로 채우기{currentHasFeature('contractScanPages') ? ' (여러 장 가능)' : ''}
        </PhotoPickButton>
        {busy ? <span className="sub-text">⏳ {busy}</span> : <span className="sub-text">계약서 전체가 보이게 밝은 곳에서 찍어 주세요. AI 가 읽은 값은 꼭 확인 후 넣어 주세요.</span>}
      </div>
      {result && (
        <div className="scan-result">
          <div className="scan-cols">
            {image.map((src, i) => (
              <img key={i} className="scan-photo" src={src} alt={`계약서 사진 ${i + 1}`} />
            ))}
            <div className="scan-fields">
              {FIELDS.map(([k, label]) => (
                <label key={k} className={`scan-field ${unsure(k) ? 'unsure' : ''}`}>
                  <span>
                    {label}
                    {unsure(k) && <b className="scan-check"> 확인 필요</b>}
                  </span>
                  {k === 'memo' ? (
                    <textarea className="input-text" rows={2} value={result[k]} onChange={(e) => set(k, e.target.value)} />
                  ) : (
                    <input className="input-text" value={result[k]} onChange={(e) => set(k, k === 'totalAmount' || k === 'discount' ? Number(e.target.value.replace(/[^\d]/g, '')) || 0 : e.target.value)} />
                  )}
                </label>
              ))}
              <div className="scan-field">
                <span>품목 {unsure('lineItems') && <b className="scan-check"> 확인 필요</b>}</span>
                <div>
                  {result.lineItems.length === 0 && <span className="sub-text">읽은 품목 없음</span>}
                  {result.lineItems.map((l, i) => (
                    <div key={i} className="inline-fields">
                      <input className="input-text" value={l.name} onChange={(e) => setLine(i, { name: e.target.value })} />
                      <input className="input-text scan-num" value={l.qty} onChange={(e) => setLine(i, { qty: Number(e.target.value.replace(/[^\d]/g, '')) || 1 })} title="수량" />
                      <input className="input-text scan-num" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: Number(e.target.value.replace(/[^\d]/g, '')) || 0 })} title="단가" />
                      <span className="sub-text">{won(l.qty * l.unitPrice)}원</span>
                      <button type="button" className="btn-link" onClick={() => setResult((r) => ({ ...r, lineItems: r.lineItems.filter((_, j) => j !== i) }))}>빼기</button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
          <div className="inline-fields">
            <label className="sub-text">
              <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} /> 이 사진을 '종이 계약서 사진'으로 함께 올리기
            </label>
            <button type="button" className="btn-dark-sm" onClick={apply}>양식에 넣기</button>
            <button type="button" className="btn-link" onClick={() => setResult(null)}>취소</button>
          </div>
          <p className="sub-text">빈 칸은 넣지 않습니다. 넣은 뒤에도 아래 양식에서 다시 확인하고 [저장]해 주세요.</p>
        </div>
      )}
    </div>
  );
}
