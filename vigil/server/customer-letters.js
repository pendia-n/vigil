const milestones = [6, 12, 15, 21, 24];

function eligibleInvoice(invoice) {
 return invoice.status === "paid" && invoice.amount_paid > 0 &&
  ["subscription_create", "subscription_cycle"].includes(invoice.billing_reason);
}

export async function recordPaidMonth(env, stripe, account, subscriptionId, invoice) {
 if (!eligibleInvoice(invoice)) return;
 const subscription = await stripe.subscriptions.retrieve(subscriptionId);
 const recurring = subscription.items?.data?.[0]?.price?.recurring;
 if (recurring?.interval !== "month" || recurring.interval_count !== 1) return;
 const history = await env.DB.prepare("SELECT subscription_id FROM subscription_letter_history WHERE subscription_id = ? AND account_id = ?")
  .bind(subscriptionId, account.id).first();
 let invoices = [invoice];
 if (!history) {
  const previous = await stripe.invoices.list({subscription: subscriptionId, status: "paid", limit: 100});
  invoices = [...previous.data, invoice];
 }
 const inserts = invoices.filter(eligibleInvoice).map(item => env.DB.prepare("INSERT OR IGNORE INTO subscription_paid_months (invoice_id, account_id, subscription_id, paid_at) VALUES (?, ?, ?, ?)")
  .bind(item.id, account.id, subscriptionId, (item.status_transitions?.paid_at || item.created) * 1000));
 if (inserts.length) await env.DB.batch(inserts);
 if (!history) await env.DB.prepare("INSERT OR IGNORE INTO subscription_letter_history (subscription_id, account_id, synced_at) VALUES (?, ?, ?)")
  .bind(subscriptionId, account.id, Date.now()).run();
 if (subscription.status !== "active" || subscription.cancel_at_period_end) return;
 const count = await env.DB.prepare("SELECT COUNT(*) AS months FROM subscription_paid_months WHERE account_id = ? AND subscription_id = ?")
  .bind(account.id, subscriptionId).first();
 // A late event or an existing subscriber gets the latest earned letter, rather than a backlog of popups.
 const month = milestones.filter(value => value <= count.months).at(-1);
 if (!month) return;
 await env.DB.prepare("INSERT OR IGNORE INTO customer_letters (id, account_id, subscription_id, milestone_month, created_at) VALUES (?, ?, ?, ?, ?)")
  .bind(crypto.randomUUID(), account.id, subscriptionId, month, Date.now()).run();
}

export async function pendingLetter(env, account) {
 if (account.subscription_status !== "active" || Number(account.subscription_period_end) <= Date.now()) return null;
 return env.DB.prepare("SELECT id, milestone_month AS month FROM customer_letters WHERE account_id = ? AND subscription_id = ? AND read_at IS NULL ORDER BY milestone_month DESC LIMIT 1")
  .bind(account.id, account.stripe_subscription_id).first();
}

export async function acknowledgeLetter(env, account, letterId) {
 const letter = await env.DB.prepare("SELECT milestone_month FROM customer_letters WHERE id = ? AND account_id = ? AND subscription_id = ?")
  .bind(letterId, account.id, account.stripe_subscription_id).first();
 if (!letter) return false;
 await env.DB.prepare("UPDATE customer_letters SET read_at = ? WHERE account_id = ? AND subscription_id = ? AND milestone_month <= ? AND read_at IS NULL")
  .bind(Date.now(), account.id, account.stripe_subscription_id, letter.milestone_month).run();
 return true;
}
