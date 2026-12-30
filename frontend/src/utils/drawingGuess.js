// 상품 → 도면 아이콘 종류 짐작 (상품관리에서 '도면 아이콘'을 정하지 않은 상품)
//   기능 drawingIconSmart: 상품 분류(내용 칸 맨 앞 '실링팬 / 실링팬_코타라')를 먼저 보고, 없으면 이름으로 — 끄면 예전처럼 이름만
import { currentHasFeature } from '../constants.js';

// 예전 방식: 이름만
const OLD = [
  [/실링팬|팬/, 'ceilingfan'],
  [/다운라이트|다운/, 'downlight'],
  [/매입|우물/, 'recessed'],
  [/펜던트|식탁등/, 'pendant'],
  [/간접|라인조명|LED바|T5/i, 'indirect'],
  [/레일|트랙/, 'track'],
  [/벽등|브라켓/, 'wall'],
  [/스포트|스팟/, 'spot'],
  [/센서/, 'sensor'],
  [/스위치/, 'switch'],
  [/콘센트/, 'outlet'],
];
// 분류로 고르기 (위에서부터 먼저 맞는 것) — 도배·배선·출장비처럼 조명이 아닌 것은 '기타'
const BY_GROUP = [
  [/도배확장형|^도배( |$)|필름옵션|철거|LED시계|배선작업|출장비|장기작업|부속기구|이전작업|전동커튼/, 'etc'],
  [/실링팬/, 'ceilingfan'],
  [/엣지|평판/, 'panel'],
  [/간접센서|센서SET|\/ 센서$/, 'sensor'],
  [/커튼박스|커텐박스|주방간접|라인조명|조명추가|필립스휴/, 'indirect'],
  [/매입등|타공/, 'recessed'],
  [/식탁등|펜던트|팬던트/, 'pendant'],
  [/현관상부등|직부등|거실등|방등/, 'ceiling'],
  [/스위치|리모컨/, 'switch'],
  [/콘센트$/, 'outlet'],
  [/벽등|브라켓/, 'wall'],
  [/레일|트랙/, 'track'],
];
// 이름으로 고르기 — '팬던트'(펜던트)·'팬트리'는 실링팬이 아님
const BY_NAME = [
  [/조명센서/, 'sensor'],
  [/실링팬|루씨에어|코타라|아르펜|팬(?!던트|트리)/, 'ceilingfan'],
  [/다운라이트|다운/, 'downlight'],
  [/엣지|평판/, 'panel'],
  [/매입|우물/, 'recessed'],
  [/펜던트|팬던트|식탁등/, 'pendant'],
  [/간접|라인조명|LED바|T5|커튼박스|커텐박스/i, 'indirect'],
  [/레일|트랙/, 'track'],
  [/벽등|브라켓/, 'wall'],
  [/스포트|스팟/, 'spot'],
  [/센서/, 'sensor'],
  [/직부등|거실등|방등|현관등|욕실등/, 'ceiling'],
  [/스위치|텀블러|리모컨|리모콘/, 'switch'],
  [/콘센트/, 'outlet'],
];
const find = (rules, text) => rules.find(([re]) => re.test(text))?.[1];
// 내용 칸 맨 앞의 분류 ('대분류 / 소분류 · 가격 …'). 이 모양이 아니면 빈 글자
const groupOf = (detail) => {
  const head = String(detail || '').split(' · ')[0].trim();
  return head.includes(' / ') && String(detail).includes(' · ') ? head : '';
};

// 상품 이름·내용 → 아이콘 종류 (smart: 시험에서 켜고 끄기)
export function guessIcon(name, detail = '', smart = currentHasFeature('drawingIconSmart')) {
  const n = String(name || '');
  if (!smart) return find(OLD, n) || 'etc';
  const g = groupOf(detail);
  if (g && !g.startsWith('옵션상품')) {
    const t = find(BY_GROUP, g);
    // 식탁등 분류 안에 거실등·방등 설치가 섞여 있음
    if (t === 'pendant' && /거실등|방등/.test(n)) return 'ceiling';
    if (t) return t;
  }
  return find(BY_NAME, n) || 'etc';
}
// 기능 drawingIconSmart 를 켠 업체에서만 고를 수 있는 새 아이콘
export const NEW_ICONS = ['ceiling', 'panel'];
