// 데이터베이스 스키마 (PostgreSQL / Supabase). 서버가 처음 켜질 때 자동 적용됩니다.
// 여러 번 실행해도 안전합니다 (IF NOT EXISTS).
export const SCHEMA_SQL = `
-- ============================================================
-- VerityBase 데이터베이스 스키마 (PostgreSQL / Supabase)
--
-- 각 테이블은 id, company_id(업체 구분), data(JSON) 로 구성됩니다.
-- 업무 로직(frontend/src/api/*.js)이 다루는 데이터 형태를 그대로 저장해,
-- 데모 모드와 서버가 같은 코드를 쓰도록 했습니다.
-- 자주 찾는 값(로그인 아이디, 서명 링크 토큰)에는 인덱스를 둡니다.
-- 여러 번 실행해도 안전합니다 (IF NOT EXISTS).
-- ============================================================

CREATE TABLE IF NOT EXISTS meta (
  key   text PRIMARY KEY,
  value jsonb NOT NULL
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['companies','users','engineers','engineer_offs','teams','products',
                           'apartments','customers','contracts','notifications','payment_receipts',
                           'call_logs','purchases','stocks']
  LOOP
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I (
      id          bigint PRIMARY KEY,
      company_id  bigint,
      data        jsonb NOT NULL,
      updated_at  timestamptz NOT NULL DEFAULT now()
    )', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (company_id)', t || '_company_idx', t);
  END LOOP;
END $$;

-- 고객 서명 이미지 (용량이 커서 계약 데이터와 분리, 계약서를 열 때만 읽음)
CREATE TABLE IF NOT EXISTS contract_signatures (
  contract_id bigint PRIMARY KEY,
  company_id  bigint,
  image       text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE contract_signatures ENABLE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX IF NOT EXISTS users_login_idx ON users ((data->>'loginId'));
CREATE INDEX IF NOT EXISTS engineers_login_idx ON engineers ((data->>'loginId'));
CREATE INDEX IF NOT EXISTS contracts_esign_token_idx ON contracts ((data->'esign'->>'token'));
-- 입금 영수증 사진 (용량이 커서 계약별로 필요할 때만 읽음)
CREATE INDEX IF NOT EXISTS payment_receipts_contract_idx ON payment_receipts ((data->>'contractId'));

-- 수정 로그 (누가 언제 무엇을 바꿨는지 · 최근 2주만 보관)
CREATE TABLE IF NOT EXISTS audit_logs (
  id bigserial PRIMARY KEY,
  company_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  data jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_logs_company_time_idx ON audit_logs (company_id, created_at DESC);
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- 사진 드라이브 백업 연결 (기능 photoDrive) — 업체마다 한 줄, 연결 열쇠는 암호화해서만 (server/drive.js)
CREATE TABLE IF NOT EXISTS drive_links (
  company_id bigint PRIMARY KEY,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE drive_links ENABLE ROW LEVEL SECURITY;

-- 브라우저에서 Supabase 로 직접 접근하지 못하도록 차단 (서버만 접근)
ALTER TABLE meta ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['companies','users','engineers','engineer_offs','teams','products',
                           'apartments','customers','contracts','notifications','payment_receipts',
                           'call_logs','purchases','stocks']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
`;
