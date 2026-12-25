// 기사가 확인한 일정 (기능 scheduleNotice) — 계약의 engSeen: { [기사번호]: { [회차]: '날짜|시간' } }
import { timeLabel } from './contract.js';
import { today } from './date.js';

// 일정 한 회차를 비교용 글자로
export const seenSig = (s) => `${s.date}|${timeLabel(s) || ''}`;
// 비교용 글자 → { date, time }
export const seenText = (sig) => {
  const [date, time = ''] = String(sig || '').split('|');
  return { date, time };
};
// 사무실 화면: 그 회차를 기사님이 확인했는지 — 'ok' 확인 / 'wait' 아직 / '' 볼 필요 없음(지난 일정·미배정·끝난 회차)
export function engSeenState(c, i) {
  const s = c.schedules?.[i];
  const team = s?.assignType === 'team';
  if (!s?.date || s.date < today() || !(team ? s.teamId : s.engineerId) || s.mobileStatus === '시공완료' || c.status === '시공완료' || c.status === '취소' || c.deletedAt) return '';
  const sig = seenSig(s);
  const seen = c.engSeen || {};
  // 팀 배정은 팀원 중 한 명이라도 확인하면 확인
  return (team ? Object.values(seen).some((x) => x?.[i] === sig) : seen[s.engineerId]?.[i] === sig) ? 'ok' : 'wait';
}
