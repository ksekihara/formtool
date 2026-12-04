-- ============================================================================
-- KikuForm: Cloudflare D1 (SQLite) Database Schema
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Surveys table
-- Internal primary key `id` (UUID) preserves response links even if `slug` changes.
CREATE TABLE IF NOT EXISTS surveys (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  questions_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'closed')),
  closes_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_surveys_slug ON surveys(slug);
CREATE INDEX IF NOT EXISTS idx_surveys_status_updated ON surveys(status, updated_at DESC);

-- 2. Responses table
-- References surveys(id) with ON DELETE CASCADE so permalink changes never orphan responses.
CREATE TABLE IF NOT EXISTS responses (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL,
  answers_json TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  user_agent_or_meta TEXT,
  FOREIGN KEY (survey_id) REFERENCES surveys(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_responses_survey_submitted
  ON responses(survey_id, submitted_at DESC);

-- 3. Admin config table (used when ADMIN_PASSCODE env secret is not configured)
CREATE TABLE IF NOT EXISTS admin_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
