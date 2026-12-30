// 화면 공통 글자 모양 (금액·전화번호·주소)
// 금액 쉼표 (1,234,000)
export const won = (n) => (Number(n) || 0).toLocaleString('ko-KR');

// 숫자만 남겨 010-0000-0000 형태로 정리
export function formatPhone(value = '') {
  const d = String(value).replace(/\D/g, '').slice(0, 11);
  if (d.length < 4) return d;
  if (d.length < 8) return `${d.slice(0, 3)}-${d.slice(3)}`;
  if (d.length === 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
}

// 회사 전화까지 (02-345-6789 · 1588-1234 · 0505-1234-5678), 휴대폰은 formatPhone 과 같음
export function formatTel(value = '') {
  const d = String(value).replace(/\D/g, '');
  if (/^1\d{7}$/.test(d)) return `${d.slice(0, 4)}-${d.slice(4)}`;
  const head = d.startsWith('02') ? 2 : d.length === 12 ? 4 : 3;
  if (d.length < head + 7) return d;
  return `${d.slice(0, head)}-${d.slice(head, -4)}-${d.slice(-4)}`;
}

// 숫자만
export const digitsOnly = (v = '') => String(v).replace(/\D/g, '');

// 휴대폰 번호인지 (01로 시작 10~11자리)
export const isValidPhone = (v) => /^01\d{8,9}$/.test(digitsOnly(v));

// 현장 주소 한 줄 (아파트 동-호 타입)
export function formatAddress({ aptName = '', dong = '', ho = '', aptType = '' } = {}) {
  let s = aptName.trim();
  if (dong || ho) s += ` ${[dong, ho].filter(Boolean).join('-')}`;
  if (aptType) s += `(${aptType})`;
  return s;
}
