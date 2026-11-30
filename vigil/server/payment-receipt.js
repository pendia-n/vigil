import { stripeClient, reconcileSubscription } from "./billing.js";
import { fulfillUnlock } from "./unlocks.js";

function json(body, status = 200) {
 return Response.json(body, {status, headers: {"cache-control": "private, no-store", "referrer-policy": "no-referrer"}});
}

// The unguessable Stripe checkout ID is the receipt capability. Return only the display name and purchase kind.
export async function paymentReceipt(request, env) {
 if (request.method !== "POST") return json({error: "Use POST."}, 405);
 if (!env.DB || !env.STRIPE_SECRET_KEY) return json({error: "Payment verification is unavailable."}, 503);
 const body = await request.json().catch(() => ({}));
 if (typeof body.sessionId !== "string" || !/^cs_[a-zA-Z0-9_]{5,240}$/.test(body.sessionId)) return json({error: "This payment link is incomplete."}, 400);
 const stripe = stripeClient(env);
 const session = await stripe.checkout.sessions.retrieve(body.sessionId);
 if (session.status !== "complete" || session.payment_status !== "paid") return json({confirmed: false, status: session.status});
 const accountId = session.client_reference_id;
 if (!accountId) return json({error: "Payment account could not be verified."}, 404);
 const account = await env.DB.prepare("SELECT id, username, stripe_customer_id, stripe_subscription_id FROM accounts WHERE id = ?")
  .bind(accountId).first();
 if (!account) return json({error: "Account not found."}, 404);
 if (session.mode === "payment" && session.metadata?.purchase_type === "domain_unlock") {
  await fulfillUnlock(env, stripe, session);
  const order = await env.DB.prepare("SELECT status FROM unlock_orders WHERE id = ? AND account_id = ?")
   .bind(session.metadata.unlock_order_id, account.id).first();
  return json(order?.status === "paid" ? {confirmed: true, username: account.username, kind: "unlock"} : {confirmed: false, status: "inactive"});
 }
 const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
 const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
 if (session.mode !== "subscription" || customerId !== account.stripe_customer_id || !subscriptionId) return json({error: "This payment could not be verified."}, 403);
 if (account.stripe_subscription_id && account.stripe_subscription_id !== subscriptionId) {
  const previous = await stripe.subscriptions.retrieve(account.stripe_subscription_id);
  const next = await stripe.subscriptions.retrieve(subscriptionId);
  if (previous.created >= next.created) return json({confirmed: false, status: "inactive"});
 }
 await env.DB.prepare("UPDATE accounts SET subscription_status = CASE WHEN stripe_subscription_id IS NOT ? THEN 'incomplete' ELSE subscription_status END, stripe_subscription_id = ? WHERE id = ? AND stripe_customer_id = ?")
  .bind(subscriptionId, subscriptionId, account.id, customerId).run();
 await reconcileSubscription(env, {...account, stripe_subscription_id: subscriptionId}, stripe);
 const current = await env.DB.prepare("SELECT subscription_status, subscription_period_end FROM accounts WHERE id = ?").bind(account.id).first();
 if (current.subscription_status !== "active" || current.subscription_period_end <= Date.now()) return json({confirmed: false, status: "inactive"});
 return json({confirmed: true, username: account.username, kind: "subscription"});
}
