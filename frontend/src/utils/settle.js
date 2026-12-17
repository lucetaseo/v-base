// 기사 정산 기간: 보름 단위 (전반 1~15일 / 후반 16일~말일)
import { today } from './date.js';

// 두 자리 숫자
const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(y, m, 0).getDate(); // m: 1~12

// 날짜(YYYY-MM-DD)가 속한 보름
export function halfOf(dateKey = today()) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return makeHalf(y, m, d <= 15 ? 1 : 2);
}

// 보름(1~15일 / 16~말일) 기간 만들기
function makeHalf(y, m, h) {
  const from = `${y}-${pad(m)}-${h === 1 ? '01' : '16'}`;
  const to = `${y}-${pad(m)}-${h === 1 ? '15' : pad(lastDay(y, m))}`;
  return { y, m, h, from, to, label: `${y}년 ${m}월 ${h === 1 ? '전반 (1~15일)' : `후반 (16~${lastDay(y, m)}일)`}` };
}

// 이전(-1)·다음(+1) 보름
export function shiftHalf(p, step) {
  let { y, m, h } = p;
  h += step;
  while (h > 2) {
    h -= 2;
    m += 1;
  }
  while (h < 1) {
    h += 2;
    m -= 1;
  }
  if (m > 12) {
    y += 1;
    m = 1;
  }
  if (m < 1) {
    y -= 1;
    m = 12;
  }
  return makeHalf(y, m, h);
}

// 품목 한 줄 글 (수량 2개 이상이면 ×수량)
export const lineText = (l) => `${l.name}${l.qty > 1 ? ` ×${l.qty}` : ''}`;
