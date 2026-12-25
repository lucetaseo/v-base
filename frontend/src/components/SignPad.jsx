// 손글씨 서명 칸 (손가락·펜·마우스) — 계약서 서명(SignPage)·시공 확인 서명(WorkConfirm)이 함께 씀
//   ref 로 부르기: ref.current.image() → 서명 그림(png 글자), 아직 안 썼으면 ''
import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

const SignPad = forwardRef(function SignPad(_props, ref) {
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const [inked, setInked] = useState(false); // 서명했는지 (빈 칸 안내 글 숨기기)
  const hasInk = useRef(false);

  // 캔버스를 화면 크기에 맞춰 선명하게
  useEffect(() => {
    const canvas = canvasRef.current;
    const ratio = window.devicePixelRatio || 1;
    const { width, height } = canvas.getBoundingClientRect();
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#111';
  }, []);

  useImperativeHandle(ref, () => ({ image: () => (hasInk.current ? canvasRef.current.toDataURL('image/png') : '') }), []);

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
  // [지우기]
  const clear = () => {
    const c = canvasRef.current;
    c.getContext('2d').clearRect(0, 0, c.width, c.height);
    hasInk.current = false;
    setInked(false);
  };

  return (
    <div className="sign-pad-wrap">
      <canvas ref={canvasRef} className="sign-pad" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp} />
      {!inked && <span className="sign-pad-hint">✍ 여기에 서명해 주세요</span>}
      <button type="button" className="btn-link" onClick={clear}>지우기</button>
    </div>
  );
});

export default SignPad;
