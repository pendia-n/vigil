CREATE TABLE subscription_feedback (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES accounts(id),
 upgrade_reason TEXT NOT NULL,
 requested_feature TEXT NOT NULL DEFAULT '',
 stripe_checkout_id TEXT,
 created_at INTEGER NOT NULL
);
CREATE INDEX subscription_feedback_account ON subscription_feedback(account_id, created_at);
