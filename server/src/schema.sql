CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  google_sub text NOT NULL UNIQUE,
  email text NOT NULL,
  name text NOT NULL,
  photo_url text,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'publisher', 'admin')),
  banned_at timestamptz,
  ban_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  device_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ended_at timestamptz,
  ended_reason text CHECK (ended_reason IN ('replaced', 'logout', 'banned'))
);
-- The database itself guarantees one active session per account.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_session ON sessions (user_id) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_key text NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}',
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, event_key)
);
CREATE INDEX IF NOT EXISTS notifications_inbox ON notifications (user_id, id DESC);

CREATE TABLE IF NOT EXISTS admin_actions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id uuid REFERENCES users(id) ON DELETE SET NULL,
  target_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- A movie is a title with exactly one episode; a series has many.
CREATE TABLE IF NOT EXISTS titles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('movie', 'series')),
  name text NOT NULL,
  synopsis text NOT NULL DEFAULT '',
  genre text NOT NULL,
  language text NOT NULL,
  age_rating text NOT NULL CHECK (age_rating IN ('U', 'U/A 7+', 'U/A 13+', 'U/A 16+', 'A')),
  poster_url text,
  -- Two colours used as artwork until a poster is uploaded.
  poster_colors text[] NOT NULL DEFAULT '{#1f3b73,#0b1220}',
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'in_review', 'live', 'rejected', 'unpublished', 'banned')),
  featured boolean NOT NULL DEFAULT false,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS titles_live ON titles (published_at DESC) WHERE status = 'live';

CREATE TABLE IF NOT EXISTS episodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_id uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  season int NOT NULL DEFAULT 1 CHECK (season > 0),
  number int NOT NULL CHECK (number > 0),
  name text NOT NULL,
  duration_ms int NOT NULL CHECK (duration_ms BETWEEN 1 AND 60000),
  is_free boolean NOT NULL DEFAULT false,
  UNIQUE (title_id, season, number)
);

CREATE TABLE IF NOT EXISTS watchlist (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title_id uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, title_id)
);

-- The converted video now playing for an episode. A new upload replaces it only once it is ready.
ALTER TABLE episodes ADD COLUMN IF NOT EXISTS video_key uuid;
ALTER TABLE episodes ADD COLUMN IF NOT EXISTS video_job_id bigint;
ALTER TABLE episodes ADD COLUMN IF NOT EXISTS preview_count int;

CREATE TABLE IF NOT EXISTS video_jobs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  episode_id uuid NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  source_file text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
  attempts int NOT NULL DEFAULT 0,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS video_jobs_waiting ON video_jobs (id) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS video_jobs_episode ON video_jobs (episode_id, id DESC);

-- Where each viewer is in each title, for "Continue watching".
CREATE TABLE IF NOT EXISTS watch_progress (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title_id uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  episode_id uuid NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  position_ms int NOT NULL CHECK (position_ms >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, title_id)
);

-- A new episode has no length until its video is converted.
ALTER TABLE episodes ALTER COLUMN duration_ms DROP NOT NULL;

-- Episodes are reviewed too, so a live series can get new ones without being taken down.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'episodes' AND column_name = 'status') THEN
    ALTER TABLE episodes ADD COLUMN status text NOT NULL DEFAULT 'draft'
      CHECK (status IN ('draft', 'in_review', 'live', 'rejected'));
    UPDATE episodes SET status = 'live' WHERE title_id IN (SELECT id FROM titles WHERE status = 'live');
  END IF;
END $$;

ALTER TABLE users ADD COLUMN IF NOT EXISTS publisher_code text UNIQUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS publisher_terms_at timestamptz;

CREATE TABLE IF NOT EXISTS publisher_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('instagram', 'youtube')),
  page_url text NOT NULL,
  contact_phone text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_application ON publisher_applications (user_id) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS one_publisher_per_page ON publisher_applications (lower(page_url)) WHERE status = 'accepted';

-- Each time a publisher sends a title, or new episodes of a live one, to the admins.
CREATE TABLE IF NOT EXISTS title_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_id uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  reason text,
  rights_confirmed_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_review ON title_reviews (title_id) WHERE status = 'pending';

-- Why an admin took a title down. Shown to its publisher.
ALTER TABLE titles ADD COLUMN IF NOT EXISTS status_reason text;

-- ---- Money. All amounts are in paise. ----

-- Razorpay plans cannot be edited, so a new price is a new row and old subscribers keep their price.
CREATE TABLE IF NOT EXISTS plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period text NOT NULL CHECK (period IN ('monthly', 'yearly')),
  amount int NOT NULL CHECK (amount BETWEEN 100 AND 1500000),
  on_sale boolean NOT NULL DEFAULT true,
  razorpay_id text,
  -- practice, test or live. Razorpay keeps test and live plans apart.
  razorpay_mode text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS one_price_per_period ON plans (period) WHERE on_sale;

CREATE TABLE IF NOT EXISTS subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  plan_id uuid NOT NULL REFERENCES plans(id),
  razorpay_id text NOT NULL UNIQUE,
  mode text NOT NULL CHECK (mode IN ('practice', 'test', 'live')),
  -- Razorpay's own word for it: created, authenticated, active, pending, halted, paused, cancelled, completed, expired.
  status text NOT NULL DEFAULT 'created',
  -- The viewer cancelled, and can watch until the paid time runs out.
  cancel_at_end boolean NOT NULL DEFAULT false,
  -- Checkout reported a genuine payment that Razorpay has not confirmed yet.
  confirming_since timestamptz,
  paid_until timestamptz,
  manage_url text,
  synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS subscriptions_user ON subscriptions (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payments (
  -- Razorpay's payment ID.
  id text PRIMARY KEY,
  subscription_id uuid NOT NULL REFERENCES subscriptions(id),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  amount int NOT NULL,
  fee int NOT NULL DEFAULT 0,
  refunded int NOT NULL DEFAULT 0,
  method text,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  paid_at timestamptz NOT NULL,
  CHECK (period_end > period_start)
);
CREATE INDEX IF NOT EXISTS payments_subscription ON payments (subscription_id);
CREATE INDEX IF NOT EXISTS payments_period ON payments (period_end, period_start);

-- Time watched per day in India. paid_ms is the part watched while on a plan, which is what publishers earn from.
CREATE TABLE IF NOT EXISTS watch_days (
  day date NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title_id uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  watched_ms int NOT NULL DEFAULT 0,
  paid_ms int NOT NULL DEFAULT 0,
  PRIMARY KEY (day, user_id, title_id)
);
CREATE INDEX IF NOT EXISTS watch_days_title ON watch_days (title_id, day);
-- When this session last reported watch time, so nobody can report more time than has passed.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS watched_at timestamptz;

CREATE TABLE IF NOT EXISTS settings (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  -- Percent of each viewer's payments that goes to the publishers they watched.
  publisher_share int NOT NULL DEFAULT 50 CHECK (publisher_share BETWEEN 0 AND 100)
);
INSERT INTO settings DEFAULT VALUES ON CONFLICT DO NOTHING;

-- Finished months. Their amounts never change again.
CREATE TABLE IF NOT EXISTS closed_months (
  month date PRIMARY KEY,
  income bigint NOT NULL,
  share int NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS earnings (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  month date NOT NULL REFERENCES closed_months(month),
  publisher_id uuid REFERENCES users(id) ON DELETE SET NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  paid_ms bigint NOT NULL,
  paid_at timestamptz,
  paid_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reference text,
  UNIQUE (month, publisher_id)
);

-- Where a publisher wants their share sent.
CREATE TABLE IF NOT EXISTS payout_details (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('upi', 'bank')),
  holder text NOT NULL,
  account text NOT NULL,
  ifsc text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'bank') = (ifsc IS NOT NULL))
);

-- ---- Push messages ----

-- The phone this session runs on. Only the active session gets push messages.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS push_token text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS push_new_episodes boolean NOT NULL DEFAULT true;

-- Notifications that existed before push are never sent. New ones wait for the sender in push.ts.
--   none: inbox only. waiting: to be sent. sent: handed over, result not known yet. done. failed.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS push_status text NOT NULL DEFAULT 'none'
  CHECK (push_status IN ('none', 'waiting', 'sent', 'done', 'failed'));
ALTER TABLE notifications ALTER COLUMN push_status SET DEFAULT 'waiting';
-- Set in advance only when a message must go to one certain phone.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS push_to text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS push_ticket text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS push_tries int NOT NULL DEFAULT 0;
-- When to try next, or when to ask for the result.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS push_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS notifications_push ON notifications (push_at) WHERE push_status IN ('waiting', 'sent');

-- ---- Blocking and reports ----

CREATE TABLE IF NOT EXISTS blocks (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  publisher_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, publisher_id),
  CHECK (user_id <> publisher_id)
);

-- About a title or about a publisher, never both.
CREATE TABLE IF NOT EXISTS reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid REFERENCES users(id) ON DELETE SET NULL,
  title_id uuid REFERENCES titles(id) ON DELETE CASCADE,
  episode_id uuid REFERENCES episodes(id) ON DELETE SET NULL,
  publisher_id uuid REFERENCES users(id) ON DELETE CASCADE,
  reason text NOT NULL,
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acted', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  CHECK (num_nonnulls(title_id, publisher_id) = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_report ON reports (reporter_id, coalesce(title_id, publisher_id)) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS reports_open ON reports (coalesce(title_id, publisher_id)) WHERE status = 'open';

-- ---- Deleted accounts ----

-- Everything personal is wiped at once. The empty row stays only while money still has to be shared or paid,
-- or to keep a ban in force. See account.ts.
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
CREATE INDEX IF NOT EXISTS users_deleted ON users (deleted_at) WHERE deleted_at IS NOT NULL;
