// ============================================================
// 한 번만 하는 기능 켜기 (사용자 요청): 예전에 '기본 꺼짐'으로 만든 기능을 아르떼에 켬
//   - 운영자 화면에서 저장한 '꺼짐' 값은 기본값을 바꿔도 남으므로, 업체 정보의 저장값을 한 번 고침
//   - 끝나면 meta 에 표시(바꾸기 전 값 포함) → 그 뒤 운영자가 끈 것은 다시 켜지 않음
//   - 뺀 것: easyLogin(로그인 방식이 바뀜) · customerLinkExpiry(고객 링크 30일 제한) · customerLinkOnly(고객 로그인 방식) · photoDriveClean(사진을 지우는 기능)
// ============================================================
import { FEATURES } from '../frontend/src/constants.js';

export const ONCE_KEY = 'features_on_arte_1';
const CODE = 'arte';
const LOCK_KEY = 20261002;
const PARENTS = [
  'statement', 'bankAccount', 'contractScan', 'customerAccessLog', 'customerScheduleText', 'taxRequest',
  'scheduleBoard', 'quickLinks', 'contractCopy', 'drawingPro', 'drawingUx', 'drawingPlus', 'drawingEasy', 'drawingTools', 'aptTypePlans',
  'engineerSettle', 'cannedMessages', 'materialRequest', 'photoDrive', 'photoHigh',
];
// 큰 기능과, 그 아래 '기본 켜짐' 세부 기능 (세부의 세부까지)
export const ONCE_FEATURES = (() => {
  const keys = new Set(PARENTS);
  for (let n = 0; n !== keys.size; ) {
    n = keys.size;
    FEATURES.forEach((f) => f.on && keys.has(f.parent) && keys.add(f.key));
  }
  return [...keys];
})();

// 아르떼가 있고 아직 안 켰으면 켬 → 켰으면 true
export async function turnOnOnce(client, log = () => {}) {
  const todo = await client.query(
    `SELECT 1 FROM companies WHERE data->>'code' = $1 AND NOT EXISTS (SELECT 1 FROM meta WHERE key = $2)`,
    [CODE, ONCE_KEY],
  );
  if (!todo.rows.length) return false;
  await client.query('BEGIN');
  try {
    await client.query(`SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '10s'`);
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY]);
    const done = await client.query('SELECT 1 FROM meta WHERE key = $1', [ONCE_KEY]);
    const { rows } = await client.query(`SELECT id, data->'features' AS features FROM companies WHERE data->>'code' = $1 FOR UPDATE`, [CODE]);
    if (done.rows.length || !rows.length) {
      await client.query('ROLLBACK');
      return false;
    }
    const before = rows[0].features || {};
    const features = { ...before, ...Object.fromEntries(ONCE_FEATURES.map((k) => [k, true])) };
    await client.query(`UPDATE companies SET data = jsonb_set(data, '{features}', $2::jsonb), updated_at = now() WHERE id = $1`, [rows[0].id, JSON.stringify(features)]);
    await client.query('INSERT INTO meta (key, value) VALUES ($1, $2)', [ONCE_KEY, JSON.stringify({ at: new Date().toISOString(), before })]);
    await client.query('COMMIT');
    log(`✔ 아르떼 기능 켬: ${ONCE_FEATURES.filter((k) => before[k] !== true).join(', ') || '(이미 모두 켜짐)'}`);
    return true;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  }
}
