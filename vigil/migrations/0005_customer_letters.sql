CREATE TABLE subscription_paid_months (
 invoice_id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 subscription_id TEXT NOT NULL,
 paid_at INTEGER NOT NULL
);
CREATE INDEX subscription_paid_months_account ON subscription_paid_months(account_id, subscription_id);
CREATE TABLE subscription_letter_history (
 subscription_id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 synced_at INTEGER NOT NULL
);
CREATE TABLE customer_letters (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 subscription_id TEXT NOT NULL,
 milestone_month INTEGER NOT NULL,
 created_at INTEGER NOT NULL,
 read_at INTEGER,
 UNIQUE(account_id, subscription_id, milestone_month)
);
