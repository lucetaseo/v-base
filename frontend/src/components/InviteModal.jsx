// 초대 링크 창 (기능 easyLogin): 직원·기사에게 보낼 링크 + 카톡에 붙여 넣을 안내 글
//   invite: users.invite / engineers.invite 결과 { token, at, days, companyCode, app, name, loginId }
//   받은 사람이 링크를 열면 본인 비밀번호(아이디 없는 기사는 아이디도)를 정하고 바로 시작 — 7일 지나거나 한 번 쓰면 끝
import React, { useState } from 'react';
import { backdrop } from '../utils/backdrop.js';

const APP_NAME = { staff: '일반 화면', manager: '상담실장', engineer: '기사모바일', material: '자재 담당' };

// 초대 링크 주소
export const inviteUrl = (inv) => `${window.location.origin}/${inv.companyCode}/join/${inv.token}`;

export default function InviteModal({ invite, companyName = '', onClose }) {
  const [copied, setCopied] = useState('');
  const url = inviteUrl(invite);
  const until = new Date(Date.parse(invite.at) + invite.days * 86400000).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
  const message = [
    `[${companyName || 'VerityBase'}] ${invite.name}님, ${APP_NAME[invite.app] || ''} 계정이 준비되었습니다.`,
    '아래 링크를 눌러 비밀번호를 정하면 바로 시작할 수 있어요.',
    url,
    invite.loginId ? `아이디: ${invite.loginId}` : '아이디도 링크에서 정합니다.',
    `(링크는 ${until}까지, 한 번만 쓸 수 있습니다)`,
    `다음부터 로그인 주소: ${window.location.origin}/${invite.companyCode}`,
  ].join('\n');
  // 링크·안내 글 복사
  const copy = async (what) => {
    const text = what === 'msg' ? message : url;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      window.prompt('아래 내용을 복사해 주세요.', text);
    }
  };
  // 휴대폰이면 문자 앱으로 바로 (번호는 받는 사람을 고름)
  const sms = `sms:?&body=${encodeURIComponent(message)}`;
  return (
    <div className="modal-overlay" {...backdrop(onClose)}>
      <div className="customer-reg-modal invite-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-top-bar">
          <h3>&gt; 🔗 {invite.name}님 초대 링크</h3>
          <button type="button" className="modal-close-x" onClick={onClose}>
            &times;
          </button>
        </div>
        <ol className="invite-steps">
          <li>아래 <b>[안내 글 복사]</b>를 눌러 카톡·문자로 {invite.name}님께 보내 주세요.</li>
          <li>{invite.name}님이 링크를 열어 <b>비밀번호{invite.loginId ? '' : '와 아이디'}를 정하면</b> 바로 {APP_NAME[invite.app]} 화면이 열립니다.</li>
          <li>그 자리에서 휴대폰 홈 화면에 <b>앱 설치</b> 안내가 나옵니다.</li>
        </ol>
        <pre className="invite-msg">{message}</pre>
        <div className="form-bottom-btns">
          <button type="button" className="btn-dark-lg" onClick={() => copy('msg')}>
            {copied === 'msg' ? '복사됨 ✔' : '안내 글 복사'}
          </button>
          <button type="button" className="btn-dark-lg sm cancel" onClick={() => copy('url')}>
            {copied === 'url' ? '복사됨 ✔' : '링크만 복사'}
          </button>
          <a className="btn-dark-lg sm cancel invite-sms" href={sms}>
            문자로 보내기
          </a>
        </div>
        <p className="sub-text">링크는 {until}까지, 한 번만 쓸 수 있습니다. 새로 만들면 예전 링크는 못 씁니다.</p>
      </div>
    </div>
  );
}
