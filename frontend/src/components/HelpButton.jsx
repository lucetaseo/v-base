// [사용법 ?] 버튼 (기능 helpGuide): 처음 쓰는 사람이 화면 순서를 모를 때 눌러서 3~4줄 안내를 펼침
// 안내 글은 아래 HELP 에 화면별로 모아 둠 — 화면이 바뀌면 여기만 고치면 됨
// 줄이 [기능 키, 글] 이면 그 기능이 켜진 업체에만 보임
import { useState } from 'react';
import { currentHasFeature } from '../constants.js';

export const HELP = {
  drawing: {
    title: '시공 도면 사용법',
    steps: [
      '[+ 도면 파일 올리기]로 평면도(그림·PDF·PPT)를 올립니다. 같은 아파트·타입 도면이 있으면 불러오기를 눌러도 됩니다.',
      '왼쪽 도구에서 조명 아이콘(계약 품목)을 골라 도면 위를 누르면 놓입니다. 놓은 아이콘을 누르면 옮기기·돌리기·지우기를 할 수 있습니다.',
      '선·글자·치수선으로 설명을 더하고, 잘못하면 [되돌리기]를 누르세요. 저장은 자동입니다.',
      '다 그렸으면 [✔ 확정 (고객 공개)]를 누르세요. 확정한 도면은 기사님 휴대폰과 고객 페이지에 보입니다.',
    ],
  },
  material: {
    title: '자재 요청 처리 순서',
    steps: [
      '기사님(기사모바일)이나 사무실(계약 상세)이 자재 요청을 남기면 이 목록에 [요청]으로 올라옵니다.',
      '자재를 챙기기 시작하면 [준비 중], 보내면 [발송 완료]를 누르세요. 기사님 화면에 바로 보입니다.',
      '날짜나 대체품은 답글로 알려 주세요. 기사님도 답글을 남길 수 있습니다.',
      ['materialShipping', '[발송 완료] 때 택배사·송장번호·도착 예정일을 넣으면 기사님 화면에 🚚 배송 중으로 보이고, 기사님이 [📦 도착 확인]을 누르면 ✅ 도착이 됩니다.'],
      ['materialStock', '재고 연결이 켜져 있으면 발송 완료 때 고른 재고가 빠지고, 상태를 되돌리면 다시 돌아옵니다.'],
    ],
  },
  materialEngineer: {
    title: '자재 요청 하는 법',
    steps: [
      '[+ 자재 요청]을 눌러 필요한 자재와 수량, 필요한 날을 적어 보내세요.',
      ['drawingMaterial', '도면이 있으면 [📐 도면 수량으로 채우기]로 도면에 놓인 조명 개수를 바로 채울 수 있습니다.'],
      '사무실이 [준비 중]·[발송 완료]로 바꾸면 여기에 보입니다. 궁금한 건 답글로 남기세요.',
      ['materialShipping', '🚚 배송 중이면 택배사·송장번호가 보입니다. 자재를 받으면 [📦 도착 확인]을 눌러 주세요.'],
    ],
  },
  settle: {
    title: '기사 정산 순서',
    steps: [
      '기사님이 품목마다 완료 사진을 올리면(또는 도면에서 설치 체크) 그 품목이 완료됩니다.',
      '계약의 모든 품목이 완료되면 [정산 대기]로 넘어옵니다. 사진을 보고 확인하세요.',
      '금액은 상품관리의 도급가 × 수량입니다. 도급가가 비어 있으면 0원이니 먼저 넣어 주세요.',
      '보름 단위로 묶어 [정산 완료]를 누르면 기사님 화면 [정산]에도 완료로 보입니다.',
    ],
  },
  settleContract: {
    title: '이 계약에서 기사 정산하기',
    steps: [
      '품목마다 [완료 기사]를 고르세요. 기사님이 사진을 올렸으면 저절로 채워져 있고, 사진이 없어도 여기서 고르면 완료입니다.',
      '도급가는 상품관리 값이 먼저 들어 있습니다. 이 계약만 다르면 칸에 금액을 고쳐 쓰세요 (지우면 상품관리 값으로).',
      '아래 기사 줄에서 금액을 확인하고, 필요하면 추가·차감 금액과 메모를 넣은 뒤 [정산 완료]를 누르세요.',
      '정산 완료한 기사의 품목은 잠깁니다. 고치려면 [정산 취소]를 먼저 누르세요.',
    ],
  },
  lineWork: {
    title: '품목 완료 사진 올리는 법',
    steps: [
      '시공을 끝낸 품목 옆 [📷 완료 사진]을 눌러 사진을 올리면 그 품목이 ✅ 완료가 됩니다.',
      ['installSettle', '도면 보기에서 그 품목 아이콘을 모두 설치 체크해도 완료가 됩니다.'],
      '모든 품목이 완료되면 사무실에서 정산을 확인합니다. 내 금액은 위 [정산] 메뉴에서 볼 수 있습니다.',
    ],
  },
};

export default function HelpButton({ topic }) {
  const [open, setOpen] = useState(false);
  const help = HELP[topic];
  if (!help || !currentHasFeature('helpGuide')) return null;
  return (
    <span className="help-guide">
      <button type="button" className="help-guide-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
        사용법 ?
      </button>
      {open && (
        <span className="help-guide-box" role="note">
          <b>{help.title}</b>
          <button type="button" className="help-guide-x" onClick={() => setOpen(false)} aria-label="닫기">
            ✕
          </button>
          <ol>
            {help.steps
              .filter((s) => !Array.isArray(s) || currentHasFeature(s[0]))
              .map((s) => (Array.isArray(s) ? s[1] : s))
              .map((s) => (
                <li key={s}>{s}</li>
              ))}
          </ol>
        </span>
      )}
    </span>
  );
}
