import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { createHmac, createHash, webcrypto } from "node:crypto";
import Stripe from "stripe";
import { handleExtension } from "../server/extension.js";
import { handleBilling, handleStripeWebhook } from "../server/billing.js";

const background = await readFile(new URL("../extension/background.js", import.meta.url), "utf8");

function storage(initial = {}) {
	const values = structuredClone(initial);
	return {
		values,
		async get(keys) {
			if (typeof keys === "string") return { [keys]: values[keys] };
			if (Array.isArray(keys)) return Object.fromEntries(keys.map(key => [key, values[key]]));
			return { ...keys, ...values };
		},
		async set(update) { Object.assign(values, structuredClone(update)); },
		async remove(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) delete values[key]; },
		async clear() { for (const key of Object.keys(values)) delete values[key]; }
	};
}

function harness() {
	const local = storage({ accessToken: "test-token" });
	let rules = [];
	let sessionRules = [];
	const events = () => ({ addListener() {} });
	const h = { plan: "trial", online: true, local, calls: 0 };
	const api = {
		runtime: { id: "test-extension", getURL: path => "chrome-extension://test/" + path, onMessage: events(), onInstalled: events(), onStartup: events() },
		storage: { local, session: storage() },
		permissions: {
            contains: async ({ origins }) => {
                for (const origin of origins) assert.match(origin, /^https?:\/\//, "Site permissions must use the explicitly declared HTTP or HTTPS scheme");
                return true;
            },
            remove: async () => true, onRemoved: events(), onAdded: events()
        },
		alarms: { create: async () => {}, clear: async () => {}, getAll: async () => [], onAlarm: events() },
		declarativeNetRequest: {
			getDynamicRules: async () => rules,
			updateDynamicRules: async ({ addRules = [] }) => { rules = addRules; },
			getSessionRules: async () => sessionRules,
			updateSessionRules: async ({ addRules = [] }) => { sessionRules = addRules; }
		}
	};
	h.context = vm.createContext({
		chrome: api, URL, AbortSignal, Response, Date, btoa, crypto: webcrypto,
		fetch: async () => {
			h.calls++;
			if (!h.online) throw new Error("Network unavailable");
			return Response.json({ username: "tester", plan: h.plan, trialEndsAt: Date.now()+86400000, paidUntil: Date.now() + 86400000, music: true });
		}
	});
	vm.runInContext(background, h.context);
	h.run = expression => vm.runInContext(expression, h.context);
	h.rules = () => rules;
	return h;
}

test("Trial rejects a fourth site and creates only three rules", async () => {
	const h = harness();
	for (let i = 0; i < 3; i++) await h.run('addDomain("site' + i + '.com")');
	await assert.rejects(h.run('addDomain("fourth.com")'), /Trial includes three/);
	await h.run('startSession(25, "Write proposal")');
	assert.equal(h.rules().length, 3);
});

test("Plus downgrade within trial retains the three recently most-triggered sites without deleting others", async () => {
	const h = harness();
	h.plan = "plus";
	const now = Date.now();
	h.local.values.domains = ["a.com", "b.com", "c.com", "d.com", "e.com", "f.com", "g.com"];
	h.local.values.triggers = {
		"a.com": [{ day: now - 40 * 86400000, count: 100, last: now - 40 * 86400000 }],
		"b.com": [{ day: now, count: 2, last: now }],
		"c.com": [{ day: now, count: 7, last: now }],
		"d.com": [{ day: now, count: 5, last: now }],
		"e.com": [{ day: now, count: 4, last: now - 1 }],
		"f.com": [{ day: now, count: 4, last: now }],
		"g.com": [{ day: now, count: 3, last: now }]
	};
	await h.run('startSession(25, "Work")');
	assert.equal(h.rules().length, 7);
	h.plan = "trial";
	await h.run("refreshOnline()");
	const state = await h.run("getState()");
	assert.deepEqual(Array.from(state.activeDomains), ["c.com", "d.com", "f.com"]);
	assert.equal(state.domains.length, 7);
	assert.equal(h.rules().length, 3);
	h.plan = "plus";
	await h.run("refreshOnline()");
	assert.equal(h.rules().length, 7);
});

test("Lost connection suspends blocking and preserves the commitment for reconnection", async () => {
	const h = harness();
	await h.run('addDomain("netflix.com")');
	await h.run('startSession(25, "Work")');
	assert.equal(h.rules().length, 1);
	h.online = false;
	await h.run("refreshOnline()");
	assert.equal(h.local.values.sessions.length, 1);
	assert.equal(h.local.values.accountStatus.online, false);
	assert.equal(h.rules().length, 0);
	await assert.rejects(h.run('startSession(25, "Work")'), /Network unavailable/);
	h.online = true;
	await h.run("refreshOnline()");
	assert.equal(h.rules().length, 1);
});

test("Repeated pause messages count once and preserve per-site trigger totals", async () => {
	const h = harness();
	await h.run('addDomain("netflix.com")');
	await h.run('startSession(25, "Work")');
	const message = 'handleMessage({type:"pause-shown", target:"https://www.netflix.com", attemptId:"visit-one"}, {tab:{id:7}})';
	await h.run(message);
	await h.run(message);
	assert.equal(h.local.values.triggers["netflix.com"][0].count, 1);
	assert.equal(h.local.values.stats.pauses, 1);
});

function serviceFixture(plan = "free") {
	const secret = "test-jwt-signing-secret";
	const encode = data => Buffer.from(JSON.stringify(data)).toString("base64url");
	const unsigned = encode({ alg: "HS256", typ: "JWT" }) + "." + encode({ iss: "vigil", aud: "vigil", sub: "account-test", exp: Math.floor(Date.now() / 1000) + 600 });
	const token = unsigned + "." + createHmac("sha256", secret).update(unsigned).digest("base64url");
	const tokenHash = createHash("sha256").update(token).digest("base64url");
	const account = { id: "account-test", username: "tester", created_at:Date.now(), subscription_status: plan === "plus" ? "active" : "free", subscription_period_end: Date.now() + 86400000, billing_checked_at: Date.now() };
	const state = { account, keys: [], updates: [] };
	const DB = {
		prepare(sql) {
			let bindings;
			return {
				bind(...values) { bindings = values; return this; },
				async first() {
					if (sql.includes("FROM sessions")) return bindings[0] === tokenHash && bindings[1] === account.id ? account : null;
					if (sql.includes("FROM accounts")) return account;
					return null;
				},
				async run() {
					state.updates.push({ sql, bindings });
					if (sql.includes("SET subscription_status = CASE")) account.subscription_status = bindings[0];
					if (sql.includes("subscription_status = 'past_due'")) account.subscription_status = "past_due";
					return { meta: { changes: 1 } };
				}
			};
		}
	};
	const env = { DB, JWT_SECRET: secret, STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_WEBHOOK_SECRET: "whsec_fixture", MUSIC: {
		async get(key) {
			state.keys.push(key);
			return { body: new Uint8Array([73, 68, 51]), size: 3 };
		}
	} };
	const request = path => new Request("https://vigil.test/api/extension/" + path, { headers: { authorization: "Bearer " + token } });
	return { env, state, request };
}

test("Authenticated music is restricted to Vigil for trial and randomized from three R2 keys for Plus", async () => {
	const fixture = serviceFixture();
	for (let i = 0; i < 4; i++) {
		const response = await handleExtension(fixture.request("music"), fixture.env, "/api/extension/music");
		assert.equal(response.status, 200);
		assert.equal(response.headers.get("cache-control"), "private, no-store");
	}
	assert.equal(new Set(fixture.state.keys).size, 1);
	assert.equal(fixture.state.keys[0], "VIGIL_MODE_Cybernetic_Serenade.mp3");
	fixture.state.account.subscription_status = "active";
	for (let i = 0; i < 40; i++) await handleExtension(fixture.request("music?track=chosen"), fixture.env, "/api/extension/music");
	assert.equal(new Set(fixture.state.keys).size, 3);
	const response = await handleExtension(new Request("https://vigil.test/api/extension/music"), fixture.env, "/api/extension/music");
	assert.equal(response.status, 401);
});

test("Failed renewal webhook and later subscription events revoke Plus until payment recovers", async () => {
	const fixture = serviceFixture("plus");
	fixture.state.account.stripe_subscription_id = "sub_test";
	const previousFetch = globalThis.fetch;
	let invoiceStatus = "open";
	globalThis.fetch = async () => Response.json({
		id: "sub_test", status: "active",
		latest_invoice: { id: "in_test", status: invoiceStatus },
		items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 86400 }] }
	});
	try {
		for (const type of ["invoice.payment_failed", "customer.subscription.updated", "invoice.paid"]) {
			if (type === "invoice.paid") invoiceStatus = "paid";
			const object = type.startsWith("invoice.") ? { id: "in_test", customer: "cus_test", subscription: "sub_test" } : { id: "sub_test", customer: "cus_test" };
			const payload = JSON.stringify({ id: "evt_" + type, type, data: { object } });
			const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: fixture.env.STRIPE_WEBHOOK_SECRET });
			const request = new Request("https://vigil.test/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": signature }, body: payload });
			const response = await handleStripeWebhook(request, fixture.env);
			assert.equal(response.status, 200);
			assert.equal(fixture.state.account.subscription_status, type === "invoice.paid" ? "active" : "past_due");
		}
	} finally { globalThis.fetch = previousFetch; }
});

if (!globalThis.crypto) globalThis.crypto = webcrypto;


test("Plus supports five overlapping or distinct sessions and rejects a sixth", async () => {
 const h = harness(); h.plan = "plus";
 await h.run('addDomain("youtube.com")'); await h.run('addDomain("instagram.com")');
 await h.run('startSession(10080, "Week", ["youtube.com"])');
 await h.run('startSession(50, "Work", ["youtube.com", "instagram.com"])');
 assert.equal(h.rules().length, 2);
 assert.equal((await h.run('getState("https://youtube.com")')).session.durationMinutes, 10080);
 assert.equal((await h.run('getState("https://instagram.com")')).session.durationMinutes, 50);
 for (let i = 0; i < 3; i++) await h.run('startSession(1, "Short", ["instagram.com"])');
 await assert.rejects(h.run('startSession(1, "Sixth", ["instagram.com"])'), /five concurrent/);
 for (const session of h.local.values.sessions) if (session.durationMinutes === 1) session.endsAt = Date.now() - 1;
 await h.run('expireSessionIfNeeded()'); assert.equal(h.local.values.sessions.length, 2);
 h.local.values.sessions.find(session => session.durationMinutes === 50).endsAt = Date.now() - 1;
 await h.run('expireSessionIfNeeded()'); assert.equal(h.rules().length, 1);
 assert.match(h.rules()[0].condition.regexFilter, /youtube/);
});

test("Active commitments reject all early exits and survive restart reconciliation", async () => {
 const h = harness(); await h.run('addDomain("netflix.com")');
 await h.run('startSession(60, "Hour")');
 for (const expression of ['removeDomain("netflix.com")', 'clearLocalData()', 'startSession(1, "Replace")', 'handleMessage({type:"end-session"}, {})', 'handleMessage({type:"continue-site"}, {})']) await assert.rejects(h.run(expression));
 await h.run('reconcile()'); assert.equal(h.rules().length, 1);
 assert.equal(h.local.values.sessions[0].durationMinutes, 60);
 h.local.values.sessions[0].endsAt = Date.now() - 1;
 await h.run('expireSessionIfNeeded()'); assert.equal(h.rules().length, 0);
 await h.run('removeDomain("netflix.com")'); assert.equal(h.local.values.domains.length, 0);
});

test("Permission grant completes a durable pending addition without the popup", async () => {
 const h = harness();
 await h.run('handleMessage({type:"prepare-site", domain:"youtube.com"}, {url:chrome.runtime.getURL("popup.html")})');
 assert.ok(h.local.values.pendingSites["youtube.com"]);
 await h.run('completePendingSites()');
 assert.deepEqual(h.local.values.domains, ["youtube.com"]);
 assert.deepEqual(h.local.values.pendingSites, {});
 await h.run('completePendingSites()'); assert.equal(h.local.values.domains.length, 1);
});


test("Checkout confirmation verifies ownership and payment before granting Plus", async () => {
 const fixture = serviceFixture();
 fixture.state.account.stripe_customer_id = "cus_owned";
 fixture.state.account.stripe_subscription_id = "sub_owned";
 const originalFetch = globalThis.fetch;
 let paid = false;
 let customer = "cus_owned";
 globalThis.fetch = async url => {
  if (String(url).includes("checkout/sessions")) return Response.json({ id: "cs_owned", client_reference_id: "account-test", customer, status: "complete", payment_status: paid ? "paid" : "unpaid", subscription: "sub_owned" });
  return Response.json({ id: "sub_owned", status: "active", latest_invoice: {status: "paid"}, items: {data: [{current_period_end: Math.floor(Date.now()/1000)+86400}]} });
 };
 const confirm = () => handleBilling(new Request("https://vigil.test/api/billing/confirm", {method:"POST", headers:fixture.request("status").headers, body:JSON.stringify({sessionId:"cs_owned"})}), fixture.env, "/api/billing/confirm");
 try {
  assert.equal((await (await confirm()).json()).confirmed, false);
  assert.equal(fixture.state.updates.length, 0);
  customer = "cus_other"; paid = true;
  assert.equal((await confirm()).status, 403);
  assert.equal(fixture.state.updates.length, 0);
  customer = "cus_owned";
  assert.equal((await (await confirm()).json()).confirmed, true);
  const response = await handleExtension(fixture.request("status"), fixture.env, "/api/extension/status");
  assert.equal((await response.json()).plan, "plus");
 } finally { globalThis.fetch = originalFetch; }
});


test("A paid release removes only its domain from existing sessions and future sessions block it again", async () => {
 const h = harness(); h.plan = "plus";
 await h.run('addDomain("reddit.com")'); await h.run('addDomain("youtube.com")');
 await h.run('startSession(60, "One", ["reddit.com", "youtube.com"])');
 await h.run('startSession(90, "Two", ["reddit.com"])');
 h.local.values.unlockReleases = [{domain: "reddit.com", sessionIds: h.local.values.sessions.map(session => session.id)}];
 await h.run('syncBlockingRules()');
 assert.equal(h.rules().length, 1); assert.match(h.rules()[0].condition.regexFilter, /youtube/);
 assert.equal((await h.run('getState("https://reddit.com")')).session, null);
 assert.equal(h.local.values.domains.length, 2);
 // Start invokes online refresh. This mock service returns the same confirmed release.
 const releases = h.local.values.unlockReleases;
 await h.run('startSession(30, "New", ["reddit.com"])');
 h.local.values.unlockReleases = releases;
 await h.run('syncBlockingRules()'); assert.equal(h.rules().length, 2);
});

test("Subscription feedback is validated and saved before Stripe checkout opens", async () => {
 const fixture = serviceFixture();
 fixture.state.account.stripe_customer_id = "cus_feedback";
 const request = body => new Request("https://vigil.test/api/billing/checkout", {method: "POST", headers: fixture.request("status").headers, body: JSON.stringify(body)});
 assert.equal((await handleBilling(request({upgradeReason: " "}), fixture.env, "/api/billing/checkout")).status, 400);
 assert.equal((await handleBilling(request({upgradeReason: "a".repeat(2001)}), fixture.env, "/api/billing/checkout")).status, 400);
 assert.equal(fixture.state.updates.length, 0);
 const originalFetch = globalThis.fetch;
 globalThis.fetch = async () => {
  const saved = fixture.state.updates.find(update => update.sql.startsWith("INSERT INTO subscription_feedback"));
  assert.ok(saved, "Feedback must be saved before calling Stripe");
  assert.equal(saved.bindings[1], "account-test");
  assert.equal(saved.bindings[2], "More concurrent sessions");
  assert.equal(saved.bindings[3], "Schedules");
  return Response.json({id: "cs_feedback", url: "https://checkout.stripe.com/test-feedback"});
 };
 try {
  const result = await handleBilling(request({upgradeReason: " More concurrent sessions ", requestedFeature: " Schedules "}), fixture.env, "/api/billing/checkout");
  assert.equal(result.status, 200);
  assert.equal((await result.json()).url, "https://checkout.stripe.com/test-feedback");
  assert.ok(fixture.state.updates.some(update => update.sql.startsWith("UPDATE subscription_feedback") && update.bindings[0] === "cs_feedback"));
 } finally { globalThis.fetch = originalFetch; }
});

test("Work links are safe and cannot conflict with overlapping sessions",async()=>{
	const h=harness();h.plan="plus";
	h.local.values.domains=["a.com","b.com"];
	for(const link of ["javascript:alert(1)","https://me:pwd@work.test","https://sub.a.com"]) {
		await assert.rejects(h.run('startSession(10,"",["a.com"],{destination:'+JSON.stringify(link)+'})'),/work link/);
	}
	await h.run('startSession(10,"",["a.com"],{destination:"https://b.com/write",note:"finish"})');
	await assert.rejects(h.run('startSession(20,"",["b.com"])'),/work link/);
	const result=await h.run('handleMessage({type:"return-work",target:"https://a.com"},{})');
	assert.equal(result.destination,"https://b.com/write");
});
test("Reports archive once, hide private notes, and show seven days on trial",async()=>{
	const h=harness();h.local.values.domains=["a.com"];
	await h.run('startSession(10,"",["a.com"],{note:"secret note"})');
	await h.run('handleMessage({type:"pause-shown",target:"https://a.com",attemptId:"a"},{tab:{id:5}})');
	h.local.values.sessions[0].endsAt=Date.now()-1;
	await h.run('getState()');
	const {progress}=await h.run('getState()');
	assert.equal(progress.history.length,1);
	assert.equal(progress.history[0].pauses,1);
	assert.equal(JSON.stringify(progress).includes("secret note"),false);
	h.local.values["journal:tester"].history[0].end-=8*86400000;
	assert.equal((await h.run('getState()')).progress.history.length,0);
	h.plan="plus";await h.run("refreshOnline()");
	assert.equal((await h.run('getState()')).progress.history.length,1);
});
test("Recurring presets require Plus, run once per local day and skip late starts",async()=>{
	const h=harness();h.local.values.domains=["a.com"];
	const preset='editPreset(await getData(),{name:"daily",minutes:10,domains:["a.com"],days:[1],time:"09:00"})';
	await h.run("refreshOnline()");
	await assert.rejects(h.run('(async()=>'+preset+')()'),/Plus/);
	h.plan="plus";await h.run("refreshOnline()");
	await h.run('(async()=>'+preset+')()');
	await h.run('runSchedules(new Date(2026,0,5,11,0))');
	assert.equal(h.rules().length,0);
	await h.run('runSchedules(new Date(2026,0,5,9,0))');
	await h.run('runSchedules(new Date(2026,0,5,9,1))');
	assert.equal(h.local.values.sessions.length,1);
});

test("Seven-day cutoff uses creation time, denies unlocks and restores service with Plus",async()=>{
 const {env,state,request}=serviceFixture();
 const call=path=>handleExtension(request(path),env,"/api/extension/"+path.split("?")[0]);
 const status=async()=> (await call("status?trialSupport=1")).json();
 assert.equal((await status()).plan,"trial");
 assert.equal((await status()).trialEndsAt,state.account.created_at+7*86400000);
 for(const path of ["unlock/checkout","unlock/attempt"])assert.equal((await call(path)).status,403);
 state.account.created_at=Date.now()-7*86400000;
 assert.equal((await status()).plan,"expired");
 assert.equal((await call("status")).status,403);
 assert.equal((await call("music")).status,403);
 state.account.subscription_status="active";
 assert.equal((await status()).plan,"plus");
 state.account.subscription_status="past_due";
 assert.equal((await status()).plan,"expired");
});
test("Trial limits duration and concurrency and drops blocking at expiration",async()=>{
 const h=harness();await h.run('addDomain("example.com")');
 await assert.rejects(h.run('startSession(61,"Long")'),/60 minutes/);
 await h.run('startSession(60,"Focus")');
 await assert.rejects(h.run('startSession(1,"Extra")'),/one active/);
 h.plan="expired";await h.run("refreshOnline()");
 assert.equal(h.rules().length,0);
 await assert.rejects(h.run('startSession(1,"Late")'),/Trial ended/);
});
