-- 001_init: the schema from PRD section 7, verbatim (table order and column order preserved).
-- The migration runner creates schema_version itself, so it is not part of this file.

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'task' CHECK (kind IN ('task','project','career','learn','other')),
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done','dropped')),
  priority INTEGER NOT NULL DEFAULT 2,
  due_at TEXT,
  est_minutes INTEGER,
  project TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE goals (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  horizon TEXT NOT NULL CHECK (horizon IN ('week','month','quarter','long')),
  why TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);

CREATE TABLE quotas (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('post','outreach','learn_items','project_ship','custom')),
  target_per_week INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE quota_log (
  id INTEGER PRIMARY KEY,
  quota_id INTEGER NOT NULL REFERENCES quotas(id),
  logged_at TEXT NOT NULL,
  note TEXT
);

CREATE TABLE learning_tracks (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('roadmap','playlist','course','custom')),
  source_url TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  weight INTEGER NOT NULL DEFAULT 1,
  target_per_week INTEGER,
  require_project INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE learning_items (
  id INTEGER PRIMARY KEY,
  bucket TEXT NOT NULL CHECK (bucket IN ('track','grow')),
  track_id INTEGER REFERENCES learning_tracks(id),
  module TEXT,
  title TEXT NOT NULL,
  url TEXT,
  est_minutes INTEGER,
  position INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','doing','done','skipped')),
  skipped_at TEXT,
  source_id INTEGER REFERENCES content_sources(id),
  external_id TEXT,
  published_at TEXT,
  done_at TEXT
);

CREATE TABLE track_modules (
  id INTEGER PRIMARY KEY,
  track_id INTEGER NOT NULL REFERENCES learning_tracks(id),
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  project_task_id INTEGER REFERENCES tasks(id)
);

CREATE TABLE topics (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  why TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  weight INTEGER NOT NULL DEFAULT 1,
  level TEXT NOT NULL DEFAULT 'new' CHECK (level IN ('new','basics','building','comfortable')),
  last_touched_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE topic_sessions (
  id INTEGER PRIMARY KEY,
  topic_id INTEGER NOT NULL REFERENCES topics(id),
  format TEXT NOT NULL CHECK (format IN ('build','claude_session','short_video','notebooklm','read')),
  link TEXT,
  est_minutes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'offered' CHECK (status IN ('offered','doing','done','skipped')),
  output_note TEXT,
  offered_at TEXT NOT NULL,
  done_at TEXT
);

CREATE TABLE content_sources (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('youtube_channel','youtube_playlist','podcast_rss','manual')),
  name TEXT NOT NULL,
  feed_url TEXT,
  bucket TEXT NOT NULL CHECK (bucket IN ('grow','chill')),
  last_checked_at TEXT
);

CREATE TABLE watchlist (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('series','movie')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('watching','queued','done')),
  last_episode TEXT,
  notes TEXT
);

CREATE TABLE mode_log (
  id INTEGER PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('class','free','deep','rest')),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  source TEXT NOT NULL CHECK (source IN ('user','default','inferred','expired'))
);

CREATE TABLE usage_sessions (
  id INTEGER PRIMARY KEY,
  start_ts TEXT NOT NULL,
  end_ts TEXT
);

CREATE TABLE activity_log (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  type TEXT NOT NULL,
  ref TEXT,
  detail TEXT
);

CREATE TABLE nudges (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload TEXT,
  outcome TEXT CHECK (outcome IN ('shown','accepted','snoozed','dismissed','wrong'))
);

CREATE TABLE drafts (
  id INTEGER PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('x','linkedin')),
  body TEXT NOT NULL,
  based_on TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted','discarded')),
  created_at TEXT NOT NULL
);

CREATE TABLE profile_facts (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE messages (id INTEGER PRIMARY KEY, ts TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL);
