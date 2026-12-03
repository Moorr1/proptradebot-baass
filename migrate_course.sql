-- Free course "Futures Automation Foundations" (2026-11-28).
-- Idempotent; safe to run on the live Postgres BEFORE deploying the new server.js.
-- New tables only, no locks on existing tables.
SET lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS course_signups (
    id bigserial PRIMARY KEY,
    email text NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) <= 254),
    first_name text CHECK (first_name IS NULL OR length(first_name) <= 60),
    source text CHECK (source IS NULL OR length(source) <= 40),
    created_at timestamptz NOT NULL DEFAULT now(),
    emails_sent int NOT NULL DEFAULT 0,          -- how many of the 7 have gone out
    next_send_at timestamptz DEFAULT now(),      -- NULL once finished, failed or unsubscribed
    unsub_token text NOT NULL UNIQUE,
    unsubscribed_at timestamptz,
    failed_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_course_due ON course_signups(next_send_at) WHERE next_send_at IS NOT NULL;

-- One row per email per person: stops the same email going out twice.
CREATE TABLE IF NOT EXISTS course_sends (
    signup_id bigint NOT NULL REFERENCES course_signups(id) ON DELETE CASCADE,
    step int NOT NULL CHECK (step BETWEEN 1 AND 20),
    status text NOT NULL CHECK (status IN ('sending', 'sent', 'failed')),
    attempts int NOT NULL DEFAULT 1,
    provider_id text,
    error text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (signup_id, step)
);
CREATE INDEX IF NOT EXISTS idx_course_sends_day ON course_sends(updated_at) WHERE status = 'sent';
