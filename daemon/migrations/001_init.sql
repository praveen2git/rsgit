-- Migration 001: Core 11-table schema + job dead-letter log for rsgit
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS user_preferences (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  startup_window TEXT NOT NULL DEFAULT 'standard'
    CHECK (startup_window IN ('standard', 'log', 'working_tree')),
  git_path TEXT NOT NULL DEFAULT 'git',
  ssh_client TEXT NOT NULL DEFAULT 'system'
    CHECK (ssh_client IN ('system', 'openssh', 'putty')),
  diff_layout TEXT NOT NULL DEFAULT 'side_by_side'
    CHECK (diff_layout IN ('unified', 'side_by_side')),
  diff_word_wrap INTEGER NOT NULL DEFAULT 1 CHECK (diff_word_wrap IN (0, 1)),
  move_detection INTEGER NOT NULL DEFAULT 1 CHECK (move_detection IN (0, 1)),
  theme TEXT NOT NULL DEFAULT 'system'
    CHECK (theme IN ('system', 'light', 'dark')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS repo_groups (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (user_id, name)
);
CREATE INDEX IF NOT EXISTS idx_repo_groups_user_sort ON repo_groups (user_id, sort_order);

CREATE TABLE IF NOT EXISTS repositories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id TEXT REFERENCES repo_groups(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  local_path TEXT NOT NULL,
  remote_url TEXT,
  default_branch TEXT NOT NULL DEFAULT 'main',
  is_favorite INTEGER NOT NULL DEFAULT 0 CHECK (is_favorite IN (0, 1)),
  last_opened_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (user_id, local_path)
);
CREATE INDEX IF NOT EXISTS idx_repositories_user_last_opened ON repositories (user_id, last_opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_repositories_group_id ON repositories (group_id);

CREATE TABLE IF NOT EXISTS hosting_accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL
    CHECK (provider IN ('github', 'gitlab', 'bitbucket', 'azure')),
  host_url TEXT NOT NULL,
  username TEXT NOT NULL,
  auth_type TEXT NOT NULL DEFAULT 'pat'
    CHECK (auth_type IN ('oauth', 'pat', 'app_password')),
  token_secret TEXT NOT NULL,
  token_expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'expired', 'revoked')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (user_id, provider, host_url, username)
);
CREATE INDEX IF NOT EXISTS idx_hosting_accounts_user_provider ON hosting_accounts (user_id, provider);

CREATE TABLE IF NOT EXISTS worktrees (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  branch_name TEXT,
  head_sha TEXT,
  is_main INTEGER NOT NULL DEFAULT 0 CHECK (is_main IN (0, 1)),
  is_agent_worktree INTEGER NOT NULL DEFAULT 0 CHECK (is_agent_worktree IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'clean'
    CHECK (status IN ('clean', 'dirty', 'conflicted', 'missing')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (repository_id, path)
);
CREATE INDEX IF NOT EXISTS idx_worktrees_user_repo ON worktrees (user_id, repository_id);

CREATE TABLE IF NOT EXISTS pull_requests_cache (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  hosting_account_id TEXT REFERENCES hosting_accounts(id) ON DELETE SET NULL,
  provider_pr_number INTEGER NOT NULL CHECK (provider_pr_number > 0),
  title TEXT NOT NULL,
  author_handle TEXT NOT NULL,
  source_branch TEXT NOT NULL,
  target_branch TEXT NOT NULL,
  merge_base_sha TEXT,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'draft', 'merged', 'closed')),
  html_url TEXT NOT NULL,
  etag TEXT,
  synced_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (repository_id, provider_pr_number)
);
CREATE INDEX IF NOT EXISTS idx_pr_cache_user_repo_status ON pull_requests_cache (user_id, repository_id, status);

CREATE TABLE IF NOT EXISTS smart_links (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repository_id TEXT REFERENCES repositories(id) ON DELETE SET NULL,
  slug TEXT NOT NULL UNIQUE,
  commit_sha TEXT NOT NULL,
  branch_name TEXT,
  omit_remote_url INTEGER NOT NULL DEFAULT 0 CHECK (omit_remote_url IN (0, 1)),
  remote_url TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_smart_links_user_created ON smart_links (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  worktree_id TEXT REFERENCES worktrees(id) ON DELETE SET NULL,
  base_commit_sha TEXT NOT NULL,
  prompt TEXT NOT NULL,
  model_preset TEXT NOT NULL DEFAULT 'default',
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'stopped', 'failed')),
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (finished_at IS NULL OR started_at IS NULL OR finished_at >= started_at)
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stripe_customer_id TEXT NOT NULL,
  stripe_subscription_id TEXT UNIQUE,
  plan_tier TEXT NOT NULL DEFAULT 'free_hobby'
    CHECK (plan_tier IN ('free_hobby', 'pro', 'team')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'trialing', 'past_due', 'canceled')),
  amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'usd',
  current_period_end TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user_status ON subscriptions (user_id, status);
CREATE INDEX IF NOT EXISTS idx_subscriptions_stripe_customer ON subscriptions (stripe_customer_id);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('stripe', 'github', 'gitlab', 'bitbucket')),
  external_event_id TEXT NOT NULL,
  event_type text NOT NULL,
  processed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (provider, external_event_id)
);

CREATE TABLE IF NOT EXISTS job_dead_letters (
  id TEXT PRIMARY KEY,
  job_name TEXT NOT NULL,
  error_message TEXT NOT NULL,
  failed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
