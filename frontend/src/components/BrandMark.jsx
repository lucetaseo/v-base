import { useId } from 'react';

// VerityBase 로고: 체크(V, 확인) + 받침대(Base). 앱 아이콘·명함과 같은 모양
export default function BrandMark({ className = '' }) {
  const clip = `vb-left-${useId().replace(/:/g, '')}`;
  const check = 'M5 8.5 L13.6 21 L27 4';
  return (
    <span className={`logo-box ${className}`.trim()} aria-label="VerityBase">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <defs><clipPath id={clip}><rect x="0" y="0" width="13.6" height="32" /></clipPath></defs>
        <path d={check} fill="none" stroke="#2f7cf6" strokeWidth="4.6" strokeLinejoin="miter" />
        <path d={check} fill="none" stroke="#8fbaff" strokeWidth="4.6" strokeLinejoin="miter" clipPath={`url(#${clip})`} />
        <rect x="5" y="25.6" width="22" height="3.4" fill="#fff" />
      </svg>
    </span>
  );
}
