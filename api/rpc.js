// Vercel 서버 함수: POST /api/rpc  (실제 처리는 server/handler.js)
import { driveCallback, driveCron, handleRpc } from '../server/handler.js';
import { readState, signState } from '../server/drive.js';

const DRIVE_HOPS = 300; // 자동 이어하기 최대 횟수 (한 번 40초 — 약 3시간)

// 사진 드라이브 백업: 남은 작업이 있으면 다음 실행을 새로 불러 이어서 (서명한 표시로만 — 아무나 못 부르게)
async function chainDrive(req, hop) {
  if (hop >= DRIVE_HOPS) return;
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const base = process.env.PUBLIC_BASE_URL ? process.env.PUBLIC_BASE_URL.replace(/\/+$/, '') : `${proto}://${host}`;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 2500); // 시작만 확인하고 기다리지 않음
  await fetch(`${base}/api/rpc?drive=continue&sig=${encodeURIComponent(signState({ k: 'drive-continue', h: hop + 1 }))}`, { signal: ac.signal }).catch(() => {});
  clearTimeout(t);
}
// 자동 실행 한 번 + 남았으면 이어 부르기
async function runDrive(req, hop) {
  try {
    const done = await driveCron(40000);
    if (done.length) console.log(`[사진 드라이브 백업] ${done.map((d) => `업체${d.id}: 남은 ${d.left}`).join(', ')}`);
    if (done.some((d) => d.left > 0)) await chainDrive(req, hop);
  } catch (e) {
    console.error('[사진 드라이브 백업] 실패:', e.message);
  }
}
import { healthReport } from '../server/health.js';
import { compressIfUseful } from '../server/compress.js';

export default async function handler(req, res) {
  // 주소창에서 열면(GET) 서버 연결 점검 결과 표시
  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    // 사진 드라이브 백업: 구글·마이크로소프트 연결 후 돌아온 주소 (/api/drive-callback → vercel.json 에서 여기로)
    if (req.query?.drive === 'callback') {
      let to = '/';
      try {
        to = await driveCallback(req.query);
      } catch (e) {
        to = `/?drive=fail&msg=${encodeURIComponent(e.message)}`;
      }
      res.setHeader('Location', to);
      res.status(302).send('');
      return;
    }
    // 사진 드라이브 백업 이어하기 (위 chainDrive 가 서명해서 부름)
    if (req.query?.drive === 'continue') {
      const st = readState(req.query.sig);
      if (st?.k === 'drive-continue') await runDrive(req, Number(st.h) || DRIVE_HOPS);
      res.status(200).json({ ok: !!st });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const report = await healthReport();
    // 자동 깨우기(vercel.json crons, 매일 새벽 3시): Supabase 무료 요금제가 7일 동안 안 쓰면 일시정지되는 것 방지
    if (/vercel-cron/i.test(String(req.headers['user-agent'] || ''))) {
      console.log(`[자동 깨우기] DB연결: ${report.DB연결}`);
      // 사진 드라이브 백업 자동 실행 (CRON_SECRET 을 정해 두면 Vercel 이 보내는 값과 같을 때만)
      const cronSecret = process.env.CRON_SECRET;
      if (!cronSecret || req.headers.authorization === `Bearer ${cronSecret}`) {
        await runDrive(req, 0);
      }
    }
    res.status(200).send(JSON.stringify(report, null, 2));
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: { message: 'POST 요청만 허용됩니다.', code: 'METHOD' } });
    return;
  }
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
  const out = compressIfUseful(await handleRpc({ body, headers: req.headers }), req.headers['accept-encoding']);
  Object.entries(out.headers).forEach(([k, v]) => res.setHeader(k, v));
  res.status(out.status).send(out.body);
}
