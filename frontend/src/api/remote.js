// 서버 모드: 화면의 서비스 호출을 서버(/api/rpc)로 전달합니다.
// 서버는 같은 services.js 코드를 실행하므로 함수 이름/인자/결과가 데모 모드와 동일합니다.

import { ApiError } from './core.js';
import { currentHasFeature } from '../constants.js';
import { APP_HEADER, CO_HEADER, DEVICE_HEADER, isPcDevice, tabApp, tabCompany } from './sessionSlots.js';

// 서버가 '바쁨'(BUSY — 저장이 취소된 것이 확실함)으로 답하면 잠시 뒤 알아서 다시 보냄 (최대 2번)
//   업체 기능 스위치 autoRetry 로 끌 수 있음. 그 밖의 오류(연결 끊김·시간 초과)는 저장됐을 수도 있어 다시 보내지 않음
let RETRY_DELAYS = [1500, 3000];
export const setRetryDelays = (list) => {
  RETRY_DELAYS = list; // 시험용
};
// 잠깐 기다리기
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

// 서버 호출 — 서버가 바쁘면(BUSY) 조금 쉬었다 다시 (기능 autoRetry)
async function call(service, method, args) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await callOnce(service, method, args);
    } catch (e) {
      const retry = e?.code === 'BUSY' && attempt < RETRY_DELAYS.length && currentHasFeature('autoRetry');
      if (!retry) throw e;
      await wait(RETRY_DELAYS[attempt] * (1 + Math.random() * 0.5)); // 여러 사람이 같은 순간에 다시 보내지 않게 조금씩 다르게
    }
  }
}

// 서버 호출 한 번 (응답 없으면 70초에서 끊음)
async function callOnce(service, method, args) {
  let res;
  // 서버가 응답하지 않으면 '불러오는 중...'에 머물지 않도록 70초에서 끊고 안내 (서버 제한 60초 + 여유)
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl && setTimeout(() => ctrl.abort(), 70000);
  try {
    res = await fetch('/api/rpc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [APP_HEADER]: tabApp(), [CO_HEADER]: tabCompany(), [DEVICE_HEADER]: isPcDevice() ? 'pc' : 'mobile' }, // 이 탭의 로그인 칸 (일반 / 상담실장 / 기사) · PC 여부
      credentials: 'same-origin',
      body: JSON.stringify({ service, method, args }),
      signal: ctrl?.signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw new ApiError('서버 응답이 너무 늦습니다. 잠시 후 새로고침해 주세요.', 'NETWORK');
    throw new ApiError('서버에 연결할 수 없습니다. 인터넷 연결을 확인해 주세요.', 'NETWORK');
  } finally {
    if (timer) clearTimeout(timer);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok || !data) {
    throw new ApiError(data?.error?.message || `서버 오류가 발생했습니다. (${res.status})`, data?.error?.code || 'SERVER');
  }
  return data.result;
}

// contracts.list(...) 처럼 부르면 서버의 같은 이름 함수를 부르게 만드는 틀
const proxy = (service) =>
  new Proxy(
    {},
    {
      get: (_, method) => (typeof method === 'string' ? (...args) => call(service, method, args) : undefined),
    },
  );

export const SERVICE_NAMES = [
  'auth',
  'auditLogs',
  'companies',
  'users',
  'engineers',
  'teams',
  'products',
  'apartments',
  'customers',
  'contracts',
  'esign',
  'notifications',
  'reports',
  'schedules',
  'engineerOffs',
  'engineerApp',
  'scheduleSettings',
  'fairs',
  'imports',
  'customerApp',
  'companyFiles',
  'photoArchive',
  'photoDrive',
  'backup',
  'materials',
  'specialMaterials',
  'settlements',
  'canned',
  'drawingInfo',
  'todayBoard',
  'callLogs',
  'purchases',
  'stocks',
];

export const remoteServices = Object.fromEntries(SERVICE_NAMES.map((name) => [name, proxy(name)]));
