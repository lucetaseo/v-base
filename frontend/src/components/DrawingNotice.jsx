// 도면 보임 안내 (기능 drawingNotice) — 계약 상세 시공 도면 위
//   이 도면이 고객 페이지·기사모바일에 지금 보이는지, 안 보이면 까닭과 할 일을 한 줄씩
//   조건은 서버와 같음: 고객 = customerDrawings + (drawingConfirm 이면 확정된 것만), 기사 = drawingField + 배정된 기사
import React from 'react';
import { currentHasFeature } from '../constants.js';

const ASK = '운영자가 업체/계정관리 › 기능 켜기/끄기에서 켤 수 있습니다';

// 고객 페이지에 보이는지 { ok, text }
function customerState(drawings) {
  if (!currentHasFeature('customerDrawings')) return { ok: false, text: `안 보임 — '고객 도면 보기' 기능이 꺼져 있습니다. ${ASK}` };
  const hidden = currentHasFeature('drawingConfirm') ? drawings.filter((d) => !d.confirmedAt) : [];
  if (!hidden.length) return { ok: true, text: `보임 (${drawings.length}장)` };
  const names = hidden.map((d) => d.name).join(', ');
  const todo = '도면을 고른 뒤 [✔ 확정 (고객 공개)]를 누르면 보입니다';
  return { ok: false, text: hidden.length === drawings.length ? `안 보임 — 아직 공개하지 않았습니다. ${todo}` : `${drawings.length}장 중 ${drawings.length - hidden.length}장만 보임 — 안 보이는 도면: ${names}. ${todo}` };
}

// 기사모바일에 보이는지 { ok, text }
function engineerState(schedules) {
  if (!currentHasFeature('drawingField')) return { ok: false, text: `안 보임 — '기사모바일 도면 보기' 기능이 꺼져 있습니다. ${ASK}` };
  const names = [...new Set((schedules || []).map((s) => s.assigneeName).filter(Boolean))];
  if (!names.length) return { ok: false, text: '안 보임 — 이 계약에 배정된 기사가 없습니다. 시공 일정에서 기사를 정하면 보입니다' };
  return { ok: true, text: `보임 (${names.join(', ')})` };
}

export default function DrawingNotice({ drawings, schedules }) {
  if (!drawings?.length) return null;
  return (
    <ul className="dwg-notice">
      {[['고객 페이지', customerState(drawings)], ['기사모바일', engineerState(schedules)]].map(([who, s]) => (
        <li key={who} className={s.ok ? 'ok' : 'no'}>
          <b>{s.ok ? '👁' : '🚫'} {who}</b> {s.text}
        </li>
      ))}
    </ul>
  );
}
