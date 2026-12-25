// 저장 전 시간 겹침 물어보기 (기능 overlapWarn) — 계약 등록·수정, 일정관리 공통
//   겹치는 현장이 있으면 알려 주고 그대로 할지 물어봄 → true: 저장 계속, false: 그만
//   확인에 실패하면(인터넷 등) 저장을 막지 않음
import { schedules as scheduleApi } from '../api/index.js';
import { currentHasFeature } from '../constants.js';

export async function confirmOverlap(input) {
  if (!currentHasFeature('overlapWarn')) return true;
  if (!(input.schedules || []).some((s) => s?.date && s.time && (s.engineerId || s.teamId))) return true;
  let list = [];
  try {
    list = await scheduleApi.overlaps(input);
  } catch {
    return true;
  }
  if (!list.length) return true;
  const lines = list.slice(0, 5).map((o) => `· ${o.date} ${o.time} ${o.who} — ${o.place}${o.category ? ` (${o.category})` : ''}`);
  if (list.length > 5) lines.push(`· 그 밖에 ${list.length - 5}건`);
  return window.confirm(`비슷한 시간에 이미 다른 현장이 있습니다.\n\n${lines.join('\n')}\n\n그대로 저장하시겠습니까?`);
}
