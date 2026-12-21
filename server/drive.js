// ============================================================
// 사진 드라이브 백업 (기능 photoDrive) — 서버 전용
//
// 업체가 연결한 구글 드라이브 / 원드라이브에 시공 사진을 월별 ZIP 으로 올립니다.
//   - 연결: 설정 > 사진 드라이브 백업 [연결] → 구글·마이크로소프트 로그인·허락 → /api/drive-callback 으로 돌아옴
//   - 열쇠(refresh token)는 drive_links 표에 암호화해서만 보관 — 화면·업무 자료(db)로는 절대 보내지 않음
//   - 권한은 가장 좁게: 구글 drive.file(이 프로그램이 만든 파일만), 원드라이브 Files.ReadWrite.AppFolder(앱 폴더만)
//   - 올리기: 기간 안 회차(시공일 기준)의 시공 사진 → 월별로 묶어 ZIP(약 35MB씩 나눔) → '사진 백업 시작~끝' 폴더에
//     한 번에 다 못 하면(서버 함수 60초 제한) 작업 상태를 저장해 두고 이어서 함 (화면 [지금 올리기]·자동 실행)
//   - 자동: 매일 새벽 점검(vercel.json crons → GET /api/rpc)에서 1월·7월이 되면 지난 6개월을 시작
//
// 필요한 환경변수 (Vercel 에만, 코드·채팅에 넣지 않음):
//   GOOGLE_DRIVE_CLIENT_ID / GOOGLE_DRIVE_CLIENT_SECRET   구글 클라우드 > OAuth 클라이언트 (웹 애플리케이션)
//   ONEDRIVE_CLIENT_ID / ONEDRIVE_CLIENT_SECRET           마이크로소프트 Entra > 앱 등록
//   (리디렉션 주소는 둘 다  https://서비스주소/api/drive-callback )
//   SESSION_SECRET  (이미 있음) — 연결 열쇠 암호화·연결 요청 서명에 씀
// ============================================================
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { getPool } from './pg.js';
import { downloadObject, STORE_PREFIX } from './photoStore.js';
import { hasFeature } from '../frontend/src/constants.js';
import { formatAddress } from '../frontend/src/utils/format.js';

export const PART_BYTES = 35 * 1024 * 1024; // ZIP 한 개 크기 (넘으면 '2026-07 (2).zip' 으로 나눔)
export const STEP_MS = 40000; // 한 번 호출에서 일하는 시간 (서버 함수 60초 제한 안에서)
const RUNS_KEEP = 20; // 지난 올리기 기록 몇 개까지
const STATE_TTL = 15 * 60 * 1000; // 연결 요청 유효 시간 15분
const STEP_KIND = 'stepPhoto';

// 시험에서 바꿔 끼우는 네트워크 함수 (기본은 진짜 fetch)
let http = (...a) => globalThis.fetch(...a);
export const _setHttp = (fn) => {
  http = fn || ((...a) => globalThis.fetch(...a));
};

// ---------------- 드라이브 종류 ----------------
export const PROVIDERS = {
  google: {
    label: '구글 드라이브',
    id: () => process.env.GOOGLE_DRIVE_CLIENT_ID,
    secret: () => process.env.GOOGLE_DRIVE_CLIENT_SECRET,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'openid email https://www.googleapis.com/auth/drive.file',
    extra: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' },
  },
  onedrive: {
    label: '원드라이브',
    id: () => process.env.ONEDRIVE_CLIENT_ID,
    secret: () => process.env.ONEDRIVE_CLIENT_SECRET,
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'offline_access User.Read Files.ReadWrite.AppFolder',
    extra: { response_mode: 'query', prompt: 'select_account' },
  },
};
const providerOf = (p) => (Object.prototype.hasOwnProperty.call(PROVIDERS, p) ? PROVIDERS[p] : null);
// 이 드라이브의 연결용 아이디·비밀값이 서버에 있는지
export const providerConfigured = (p) => !!(providerOf(p)?.id() && providerOf(p)?.secret());

// ---------------- 암호화·서명 (SESSION_SECRET) ----------------
const secret = () => {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET 환경변수(32자 이상)가 필요합니다.');
  return s;
};
const encKey = () => createHash('sha256').update(`vb-drive-token:${secret()}`).digest();
// 열쇠 암호화 (AES-256-GCM) → 'iv.tag.본문' (base64url)
export function seal(obj) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', encKey(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64url')).join('.');
}
export function unseal(text) {
  const [iv, tag, body] = String(text || '').split('.').map((x) => Buffer.from(x, 'base64url'));
  const d = createDecipheriv('aes-256-gcm', encKey(), iv);
  d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(body), d.final()]).toString('utf8'));
}
const hmac = (payload) => createHmac('sha256', `vb-drive-state:${secret()}`).update(payload).digest('base64url');
// 연결 요청 표시(state): 누가·어느 업체·어느 드라이브 — 서명해서 돌아올 때 그대로인지 확인
export function signState(data) {
  const payload = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + STATE_TTL })).toString('base64url');
  return `${payload}.${hmac(payload)}`;
}
export function readState(state) {
  const [payload, sig] = String(state || '').split('.');
  if (!payload || !sig) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(hmac(payload));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  return data.exp > Date.now() ? data : null;
}

// ---------------- 저장 (drive_links 표: 업체마다 한 줄) ----------------
async function withClient(fn) {
  const client = await getPool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}
async function readLink(client, companyId) {
  const r = await client.query('SELECT data FROM drive_links WHERE company_id = $1', [companyId]);
  return r.rows[0]?.data || null;
}
async function writeLink(client, companyId, data) {
  if (!data) {
    await client.query('DELETE FROM drive_links WHERE company_id = $1', [companyId]);
    return;
  }
  await client.query(
    `INSERT INTO drive_links (company_id, data, updated_at) VALUES ($1, $2::jsonb, now())
     ON CONFLICT (company_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [companyId, JSON.stringify(data)],
  );
}

// 화면에 보낼 모양 (열쇠는 빼고)
function publicLink(link) {
  if (!link) return { connected: false, runs: [] };
  const job = link.job
    ? {
        from: link.job.from,
        to: link.job.to,
        status: link.job.status,
        total: link.job.total,
        left: link.job.items.length,
        files: link.job.files.length,
        photos: link.job.photos,
        error: link.job.error || '',
        startedAt: link.job.startedAt,
        startedBy: link.job.startedBy,
        auto: !!link.job.auto,
      }
    : null;
  return {
    connected: !!link.tokenEnc,
    provider: link.provider,
    providerLabel: providerOf(link.provider)?.label || '',
    account: link.account || '',
    folderName: link.folderName || '',
    connectedAt: link.connectedAt,
    connectedBy: link.connectedBy || '',
    job,
    runs: link.runs || [],
    backedPhotos: Object.values(link.backed || {}).reduce((n, b) => n + (b.ids?.length || 0), 0), // 드라이브에 올라가 있고 아직 서버에서 정리 안 한 사진 수
    lastError: link.lastError || '',
  };
}

// ---------------- 연결 (OAuth) ----------------
// 연결 시작 주소 (화면이 이 주소로 이동)
export function connectUrl({ provider, companyId, companyCode, userId, baseUrl }) {
  const p = providerOf(provider);
  if (!p) throw new Error('드라이브 종류를 골라 주세요.');
  if (!providerConfigured(provider)) throw new Error(`${p.label} 연결 설정이 서버에 없습니다. 운영자에게 연결용 아이디·비밀값 등록을 요청해 주세요.`);
  const redirect = `${String(baseUrl).replace(/\/+$/, '')}/api/drive-callback`;
  const state = signState({ p: provider, c: companyId, co: companyCode, u: userId, r: redirect });
  const q = new URLSearchParams({ client_id: p.id(), redirect_uri: redirect, response_type: 'code', scope: p.scope, state, ...p.extra });
  return `${p.authUrl}?${q}`;
}

// 열쇠 받기·새로 받기
async function tokenRequest(provider, params) {
  const p = providerOf(provider);
  const body = new URLSearchParams({ client_id: p.id(), client_secret: p.secret(), ...params });
  if (provider === 'onedrive') body.set('scope', p.scope);
  const r = await http(p.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`${p.label} 연결 열쇠를 받지 못했습니다 (${j.error_description || j.error || r.status}).`);
  return j;
}

// 연결한 계정 이름(이메일)
async function accountName(provider, access) {
  const url = provider === 'google' ? 'https://www.googleapis.com/oauth2/v3/userinfo' : 'https://graph.microsoft.com/v1.0/me';
  const r = await http(url, { headers: { Authorization: `Bearer ${access}` } });
  const j = await r.json().catch(() => ({}));
  return String(j.email || j.mail || j.userPrincipalName || '').slice(0, 120);
}

// 구글: 폴더 만들기 → 폴더 id
async function googleFolder(access, name, parent) {
  const r = await http('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parent ? { parents: [parent] } : {}) }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new Error(`구글 드라이브 폴더를 만들지 못했습니다 (${r.status}).`);
  return j.id;
}

export const ROOT_FOLDER = 'VerityBase 사진 백업';

// 돌아온 주소 처리 (/api/drive-callback?code&state) → { ok, code(업체 주소), message }
export async function handleCallback(query) {
  const st = readState(query.state);
  if (!st) return { ok: false, co: '', message: '연결 요청이 만료되었거나 올바르지 않습니다. 다시 [연결]을 눌러 주세요.' };
  if (query.error) return { ok: false, co: st.co, message: '연결을 취소했습니다.' };
  return withClient(async (client) => {
    // 연결을 누른 사람이 아직 그 업체 관리자이고 기능이 켜져 있는지
    const u = (await client.query('SELECT data FROM users WHERE id = $1', [st.u])).rows[0]?.data;
    const co = (await client.query('SELECT data FROM companies WHERE id = $1', [st.c])).rows[0]?.data;
    if (!u || u.role !== 'ADMIN' || u.companyId !== st.c || !u.active) return { ok: false, co: st.co, message: '업체 관리자만 연결할 수 있습니다.' };
    if (!co || !hasFeature(co, 'photoDrive')) return { ok: false, co: st.co, message: '이 업체는 사진 드라이브 백업 기능을 쓰지 않습니다.' };
    try {
      const tok = await tokenRequest(st.p, { grant_type: 'authorization_code', code: String(query.code || ''), redirect_uri: st.r });
      if (!tok.refresh_token) throw new Error('오래 쓰는 연결 열쇠를 받지 못했습니다. 다시 연결해 주세요.');
      const account = await accountName(st.p, tok.access_token);
      const folderId = st.p === 'google' ? await googleFolder(tok.access_token, ROOT_FOLDER) : '';
      const old = await readLink(client, st.c);
      await writeLink(client, st.c, {
        provider: st.p,
        account,
        folderId,
        folderName: st.p === 'google' ? ROOT_FOLDER : `앱 폴더 › ${ROOT_FOLDER}`,
        connectedAt: new Date().toISOString(),
        connectedBy: u.name,
        tokenEnc: seal({ refresh: tok.refresh_token }),
        job: null,
        runs: old?.runs || [],
        doneKeys: old?.doneKeys || [],
        ...(old?.backed ? { backed: old.backed } : {}),
        lastError: '',
      });
      return { ok: true, co: st.co, message: `${PROVIDERS[st.p].label}(${account || '계정'})에 연결했습니다.` };
    } catch (e) {
      return { ok: false, co: st.co, message: e.message };
    }
  });
}

// 쓸 때마다 짧은 열쇠(access token) 새로 받기 (원드라이브는 오래 쓰는 열쇠도 바뀌면 저장)
async function accessFor(link) {
  const { refresh } = unseal(link.tokenEnc);
  const tok = await tokenRequest(link.provider, { grant_type: 'refresh_token', refresh_token: refresh });
  if (tok.refresh_token && tok.refresh_token !== refresh) link.tokenEnc = seal({ refresh: tok.refresh_token });
  return tok.access_token;
}

// ---------------- ZIP (압축 없이 묶기 — 사진은 이미 압축돼 있음) ----------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
// [{ name, data(Buffer) }] → ZIP Buffer (한글 이름: UTF-8 표시)
export function makeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const crc = crc32(f.data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(date, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(f.data.length, 18);
    lh.writeUInt32LE(f.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(time, 12);
    ch.writeUInt16LE(date, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(f.data.length, 20);
    ch.writeUInt32LE(f.data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, f.data);
    centrals.push(ch, name);
    offset += 30 + name.length + f.data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// ---------------- 올리기 ----------------
async function uploadFile(link, access, job, name, buf) {
  if (link.provider === 'google') {
    const start = await http('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${access}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/zip',
        'X-Upload-Content-Length': String(buf.length),
      },
      body: JSON.stringify({ name, parents: [job.folderId || link.folderId] }),
    });
    const loc = start.headers.get('location');
    if (!start.ok || !loc) throw new Error(`구글 드라이브 올리기를 시작하지 못했습니다 (${start.status}).`);
    const put = await http(loc, { method: 'PUT', headers: { 'Content-Type': 'application/zip', 'Content-Length': String(buf.length) }, body: buf });
    if (!put.ok) throw new Error(`구글 드라이브에 올리지 못했습니다 (${put.status}).`);
    return;
  }
  // 원드라이브: 앱 폴더/VerityBase 사진 백업/기간/파일.zip — 큰 파일 올리기(나눠 보내기, 10MB씩)
  const path = [ROOT_FOLDER, job.folderName, name].map(encodeURIComponent).join('/');
  const s = await http(`https://graph.microsoft.com/v1.0/me/drive/special/approot:/${path}:/createUploadSession`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'rename' } }),
  });
  const sj = await s.json().catch(() => ({}));
  if (!s.ok || !sj.uploadUrl) throw new Error(`원드라이브 올리기를 시작하지 못했습니다 (${s.status}).`);
  const CHUNK = 32 * 320 * 1024; // 10MB (320KB 의 배수)
  for (let at = 0; at < buf.length; at += CHUNK) {
    const part = buf.subarray(at, Math.min(at + CHUNK, buf.length));
    const r = await http(sj.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Length': String(part.length), 'Content-Range': `bytes ${at}-${at + part.length - 1}/${buf.length}` },
      body: part,
    });
    if (!r.ok) throw new Error(`원드라이브에 올리지 못했습니다 (${r.status}).`);
  }
}

// ---------------- 작업 (기간 → 월별 ZIP) ----------------
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const safe = (s) => String(s || '').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

// 지난 반년 (1~6월 → 지난해 7~12월, 7~12월 → 올해 1~6월)
export function lastHalf(todayKey) {
  const y = Number(todayKey.slice(0, 4));
  const m = Number(todayKey.slice(5, 7));
  return m >= 7 ? { key: `${y}-H1`, from: `${y}-01-01`, to: `${y}-06-30` } : { key: `${y - 1}-H2`, from: `${y - 1}-07-01`, to: `${y - 1}-12-31` };
}

// 올릴 목록 만들기: 시공일이 기간 안이고 사진이 있는 회차 (월 → 계약 → 회차 순)
async function buildItems(client, companyId, from, to) {
  const rows = (await client.query(`SELECT id, data - 'history' - 'memo' AS data FROM contracts WHERE company_id = $1 ORDER BY id`, [companyId])).rows;
  const items = [];
  rows.forEach(({ id, data: c }) => {
    if (c.deletedAt) return;
    (c.schedules || []).forEach((s, i) => {
      if (!s.date || s.date < from || s.date > to || !(s.photoCount > 0)) return;
      const where = safe(formatAddress(c));
      items.push({ cid: Number(id), i, date: s.date, month: s.date.slice(0, 7), dir: `${s.date}_${safe(c.customerName)}${where ? `_${where}` : ''}_${i + 1}차`, n: s.photoCount });
    });
  });
  return items.sort((a, b) => (a.month === b.month ? a.date.localeCompare(b.date) || a.cid - b.cid || a.i - b.i : a.month.localeCompare(b.month)));
}

// 작업 시작 (이미 하는 중이면 그대로)
export async function startJob(companyId, { from, to, by = '', auto = false, key = '' }) {
  if (!isDate(from) || !isDate(to) || from > to) throw new Error('기간을 올바르게 골라 주세요.');
  return withClient(async (client) => {
    const link = await readLink(client, companyId);
    if (!link?.tokenEnc) throw new Error('먼저 드라이브를 연결해 주세요.');
    if (link.job && link.job.status === 'running') return publicLink(link);
    const items = await buildItems(client, companyId, from, to);
    link.job = { from, to, key, auto, status: 'running', items, total: items.length, files: [], photos: 0, parts: {}, folderId: '', folderName: `${from}~${to}`, startedAt: new Date().toISOString(), startedBy: by, tries: 0, error: '' };
    link.lastError = '';
    await writeLink(client, companyId, link);
    return publicLink(link);
  });
}

// 사진 한 장 → { data, ext }
async function photoBytes(image) {
  const v = String(image || '');
  if (v.startsWith(STORE_PREFIX)) {
    const path = v.slice(STORE_PREFIX.length);
    return { data: await downloadObject(path), ext: (path.split('.').pop() || 'jpg').toLowerCase() };
  }
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(v);
  if (!m) return null;
  return { data: Buffer.from(m[2], 'base64'), ext: m[1] === 'jpeg' ? 'jpg' : m[1] };
}

// 한 번 일하기: 시간이 남는 동안 ZIP 을 하나씩 만들어 올림 → 화면 모양
//   같은 업체 작업을 두 곳(화면·자동)에서 동시에 하지 않게 잠금 (pg_try_advisory_lock)
export async function stepJob(companyId, { ms = STEP_MS } = {}) {
  const deadline = Date.now() + ms;
  return withClient(async (client) => {
    const got = (await client.query('SELECT pg_try_advisory_lock($1, $2) AS ok', [7301, companyId])).rows[0].ok;
    if (!got) return { ...publicLink(await readLink(client, companyId)), busy: true };
    try {
      const link = await readLink(client, companyId);
      const job = link?.job;
      if (!job || job.status !== 'running') return publicLink(link);
      let access;
      try {
        access = await accessFor(link);
        if (link.provider === 'google' && !job.folderId) job.folderId = await googleFolder(access, job.folderName, link.folderId);
        while (job.items.length && Date.now() < deadline - 15000) {
          // 이번 ZIP: 같은 달의 회차를 PART_BYTES 까지 (올리기가 끝난 뒤에야 목록에서 뺌 — 실패하면 다음에 같은 회차부터)
          const month = job.items[0].month;
          const take = []; // [{ it, ids: 이 ZIP 에 넣은 사진 번호들 }]
          const files = [];
          let bytes = 0;
          while (take.length < job.items.length && job.items[take.length].month === month && bytes < PART_BYTES) {
            const it = job.items[take.length];
            const photos = (
              await client.query(
                `SELECT data FROM payment_receipts WHERE company_id = $1 AND data->>'contractId' = $2 AND data->>'kind' = $3 AND data->>'stepIndex' = $4 ORDER BY id`,
                [companyId, String(it.cid), STEP_KIND, String(it.i)],
              )
            ).rows.map((r) => r.data);
            const ids = [];
            let k = 0;
            for (const p of photos) {
              const b = await photoBytes(p.image);
              if (!b) continue;
              k += 1;
              files.push({ name: `${it.dir}/${String(k).padStart(3, '0')}.${b.ext}`, data: b.data });
              bytes += b.data.length;
              if (p.id) ids.push(Number(p.id));
            }
            take.push({ it, ids });
          }
          if (files.length) {
            const part = (job.parts[month] || 0) + 1;
            const name = `${month} 시공사진 (${part}).zip`;
            await uploadFile(link, access, job, name, makeZip(files));
            job.parts[month] = part;
            job.files.push({ name, photos: files.length, bytes });
            job.photos += files.length;
            // 드라이브에 올라간 사진 기록 (기능 photoDriveClean: 이 사진들만 서버에서 정리할 수 있음)
            const at = new Date().toISOString();
            link.backed = link.backed || {};
            take.forEach(({ it, ids }) => {
              if (!ids.length) return;
              const key = `${it.cid}:${it.i}`;
              link.backed[key] = { ids: [...new Set([...(link.backed[key]?.ids || []), ...ids])], at, file: name };
            });
          }
          job.items.splice(0, take.length);
          await writeLink(client, companyId, link); // 한 개 올릴 때마다 저장 (중간에 끊겨도 이어서)
        }
        if (!job.items.length) {
          link.runs = [
            { from: job.from, to: job.to, provider: link.provider, files: job.files.length, photos: job.photos, bytes: job.files.reduce((n, f) => n + f.bytes, 0), folder: job.folderName, startedBy: job.startedBy, auto: job.auto, finishedAt: new Date().toISOString() },
            ...(link.runs || []),
          ].slice(0, RUNS_KEEP);
          if (job.key) link.doneKeys = [...new Set([...(link.doneKeys || []), job.key])].slice(-10);
          link.job = null;
        }
        job.tries = 0;
      } catch (e) {
        job.tries = (job.tries || 0) + 1;
        job.error = e.message;
        link.lastError = e.message;
        if (job.tries >= 3) job.status = 'error'; // 세 번 연속 실패하면 멈춤 (화면에서 [다시 시도])
      }
      await writeLink(client, companyId, link);
      return publicLink(link);
    } finally {
      await client.query('SELECT pg_advisory_unlock($1, $2)', [7301, companyId]).catch(() => {});
    }
  });
}

// ---------------- 화면용 (api/photoDrive.js 가 부름) ----------------
export const driveGateway = {
  configured: (p) => (p ? providerConfigured(p) : Object.keys(PROVIDERS).some(providerConfigured)),
  providers: () => Object.keys(PROVIDERS).map((k) => ({ key: k, label: PROVIDERS[k].label, configured: providerConfigured(k) })),
  connectUrl,
  status: (companyId) => withClient(async (client) => publicLink(await readLink(client, companyId))),
  async disconnect(companyId) {
    return withClient(async (client) => {
      const link = await readLink(client, companyId);
      if (!link) return publicLink(null);
      // 기록은 남기고 연결·작업만 지움 (드라이브에 올린 파일은 그대로)
      await writeLink(client, companyId, { runs: link.runs || [], doneKeys: link.doneKeys || [], ...(link.backed ? { backed: link.backed } : {}) });
      return publicLink(await readLink(client, companyId));
    });
  },
  // 드라이브에 올라간 사진 기록 { '계약번호:회차': { ids, at, file } } (photoDrive.cleanSummary·clean)
  backed: (companyId) => withClient(async (client) => (await readLink(client, companyId))?.backed || {}),
  // 기록 고치기: patch { 키: 남은 사진 번호들 } — 빈 배열·null 이면 지움 (서버에서 정리한 뒤)
  async setBacked(companyId, patch) {
    return withClient(async (client) => {
      // 올리기(stepJob)와 같은 잠금 — 올리는 중이면 끝날 때까지 기다림 (서로 덮어쓰지 않게)
      await client.query('SELECT pg_advisory_lock($1, $2)', [7301, companyId]);
      try {
        const link = await readLink(client, companyId);
        if (!link) return;
        link.backed = { ...(link.backed || {}) };
        Object.entries(patch || {}).forEach(([k, ids]) => {
          if (ids && ids.length) link.backed[k] = { ...link.backed[k], ids };
          else delete link.backed[k];
        });
        await writeLink(client, companyId, link);
      } finally {
        await client.query('SELECT pg_advisory_unlock($1, $2)', [7301, companyId]).catch(() => {});
      }
    });
  },
  start: startJob,
  step: stepJob,
  async retry(companyId) {
    return withClient(async (client) => {
      const link = await readLink(client, companyId);
      if (!link?.job) return publicLink(link);
      Object.assign(link.job, { status: 'running', tries: 0, error: '' });
      await writeLink(client, companyId, link);
      return publicLink(link);
    });
  },
  async cancel(companyId) {
    return withClient(async (client) => {
      const link = await readLink(client, companyId);
      if (link?.job) link.job = null;
      if (link) await writeLink(client, companyId, link);
      return publicLink(link);
    });
  },
};

// ---------------- 자동 실행 (매일 새벽 점검) ----------------
//   1월·7월이 되면 지난 6개월 작업을 만들고, 하던 작업은 이어서 함 — 시간(ms) 안에서
export async function runDue({ ms = STEP_MS, todayKey } = {}) {
  const deadline = Date.now() + ms;
  const today = todayKey || new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); // 한국 날짜
  const half = lastHalf(today);
  const rows = await withClient(async (client) =>
    (await client.query(`SELECT l.company_id AS id, l.data AS link, c.data AS company FROM drive_links l JOIN companies c ON c.id = l.company_id`)).rows,
  );
  const done = [];
  for (const r of rows) {
    if (Date.now() > deadline - 15000) break;
    const id = Number(r.id);
    if (!r.link?.tokenEnc || !hasFeature(r.company, 'photoDrive') || r.company.active === false) continue;
    try {
      if (!r.link.job && !(r.link.doneKeys || []).includes(half.key)) await startJob(id, { from: half.from, to: half.to, by: '자동', auto: true, key: half.key });
      const s = await stepJob(id, { ms: Math.max(0, deadline - Date.now()) });
      done.push({ id, left: s.job?.left ?? 0 });
    } catch (e) {
      console.error('[사진 드라이브 백업] 자동 실행 실패:', id, e.message);
    }
  }
  return done;
}
