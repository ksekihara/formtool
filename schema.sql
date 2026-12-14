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

-- 3. Admin config table (used for session secret, SMTP config, and legacy fallback)
CREATE TABLE IF NOT EXISTS admin_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 4. Admin users table (email + password authentication & user management)
CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('owner', 'admin')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_admin_users_email ON admin_users(email);

-- 5. Survey collaborators table (sharing & real-time co-editing permissions)
CREATE TABLE IF NOT EXISTS survey_collaborators (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor')),
  invited_by_user_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(survey_id, user_id),
  FOREIGN KEY (survey_id) REFERENCES surveys(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_survey_collaborators_survey ON survey_collaborators(survey_id);
CREATE INDEX IF NOT EXISTS idx_survey_collaborators_user ON survey_collaborators(user_id);

-- 6. Survey payments table (Stripe Checkout & receipt records)
CREATE TABLE IF NOT EXISTS survey_payments (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL,
  response_id TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'stripe',
  stripe_session_id TEXT UNIQUE,
  stripe_payment_intent_id TEXT,
  receipt_number TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'jpy',
  tax_rate_percent INTEGER NOT NULL DEFAULT 10,
  item_name TEXT NOT NULL DEFAULT '',
  customer_name TEXT,
  customer_email TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'cancelled', 'refunded')),
  paid_at TEXT,
  receipt_email_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (survey_id) REFERENCES surveys(id) ON DELETE CASCADE,
  FOREIGN KEY (response_id) REFERENCES responses(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_survey_payments_survey ON survey_payments(survey_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_survey_payments_response ON survey_payments(response_id);
CREATE INDEX IF NOT EXISTS idx_survey_payments_intent ON survey_payments(stripe_payment_intent_id);

