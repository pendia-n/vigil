import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { recordPaidMonth, pendingLetter, acknowledgeLetter } from '../server/customer-letters.js';
import { paymentReceipt } from '../server/payment-receipt.js';
import { letterCopy } from '../shared/letter-copy.js';

const schema = await readFile(new URL('../migrations/0005_customer_letters.sql', import.meta.url), 'utf8');
function fixture() {
  const database = new DatabaseSync(':memory:');
  database.exec("CREATE TABLE accounts(id TEXT PRIMARY KEY); INSERT INTO accounts VALUES ('account-one');");
  database.exec(schema);
  const DB = {
    prepare(sql) {
      const statement = database.prepare(sql);
      let values = [];
      return {
        bind(...bindings) { values = bindings; return this; },
        async first() { return statement.get(...values) || null; },
        async run() { return {meta: statement.run(...values)}; }
      };
    },
    async batch(statements) { return Promise.all(statements.map(statement => statement.run())); }
  };
  const account = {id:'account-one', stripe_subscription_id:'sub_one', subscription_status:'active', subscription_period_end: Date.now() + 86400000};
  const subscription = {status:'active', cancel_at_period_end:false, items:{data:[{price:{recurring:{interval:'month', interval_count:1}}}]}};
  const stripe = {subscriptions:{async retrieve() {return subscription;}}, invoices:{async list() {return {data:[]};}}};
  const invoice = month => ({id:'in_'+month, status:'paid', amount_paid:499, billing_reason:month === 1 ? 'subscription_create' : 'subscription_cycle', created: Math.floor(Date.now()/1000) + month});
  return {database, env:{DB}, account, subscription, stripe, invoice};
}

test('Distinct paid monthly invoices earn only the requested letters, once per milestone', async () => {
  const f = fixture();
  for (let month = 1; month <= 24; month++) {
    await recordPaidMonth(f.env, f.stripe, f.account, 'sub_one', f.invoice(month));
    await recordPaidMonth(f.env, f.stripe, f.account, 'sub_one', f.invoice(month));
    const letter = await pendingLetter(f.env, f.account);
    if ([6,12,15,21,24].includes(month)) {
      assert.equal(letter.month, month);
      assert.equal(await acknowledgeLetter(f.env, f.account, letter.id), true);
      assert.equal(await pendingLetter(f.env, f.account), null);
    } else assert.equal(letter, null);
  }
  assert.equal(f.database.prepare('SELECT COUNT(*) AS count FROM subscription_paid_months').get().count, 24);
  assert.equal(f.database.prepare('SELECT COUNT(*) AS count FROM customer_letters').get().count, 5);
});

test('Failures, zero-value invoices, prorations, annual plans and canceled renewals do not trigger a letter', async () => {
  const f = fixture();
  for (const invoice of [{...f.invoice(1), status:'open'}, {...f.invoice(2), amount_paid:0}, {...f.invoice(3), billing_reason:'subscription_update'}]) await recordPaidMonth(f.env, f.stripe, f.account, 'sub_one', invoice);
  assert.equal(f.database.prepare('SELECT COUNT(*) AS count FROM subscription_paid_months').get().count, 0);
  f.subscription.items.data[0].price.recurring.interval = 'year';
  await recordPaidMonth(f.env, f.stripe, f.account, 'sub_one', f.invoice(4));
  assert.equal(await pendingLetter(f.env, f.account), null);
  f.subscription.items.data[0].price.recurring.interval = 'month';
  f.subscription.cancel_at_period_end = true;
  for (let month = 1; month <= 6; month++) await recordPaidMonth(f.env, f.stripe, f.account, 'sub_one', f.invoice(month));
  assert.equal(await pendingLetter(f.env, f.account), null);
});

test('Historical paid months are recovered and the latest letter is account-scoped', async () => {
  const f = fixture();
  f.stripe.invoices.list = async () => ({data: Array.from({length:14}, (_,index) => f.invoice(index+1))});
  await recordPaidMonth(f.env, f.stripe, f.account, 'sub_one', f.invoice(15));
  const letter = await pendingLetter(f.env, f.account);
  assert.equal(letter.month, 15);
  assert.equal(await acknowledgeLetter(f.env, {...f.account, id:'other'}, letter.id), false);
  assert.equal(await pendingLetter(f.env, {...f.account, subscription_status:'refunded'}), null);
  assert.equal(await pendingLetter(f.env, {...f.account, stripe_subscription_id:'sub_other'}), null);
});

test('Every milestone has distinct personalized copy and paid unlock copy is separate', () => {
  const copies = [6,12,15,21,24].map(month => letterCopy({username:'Ada',month}));
  assert.equal(new Set(copies.map(copy => copy.paragraphs[1])).size, 5);
  for (const copy of copies) assert.equal(copy.paragraphs[0], 'Dear Ada,');
  assert.match(letterCopy({username:'Ada',kind:'unlock'}).status, /unlock/);
});

test('Unverified and unpaid receipts cannot show a success letter', async () => {
  const env = {DB:{}, STRIPE_SECRET_KEY:'sk_test_fixture'};
  const request = sessionId => new Request('https://vigil.test/api/payment-receipt', {method:'POST',body:JSON.stringify({sessionId})});
  assert.equal((await paymentReceipt(request('bad'),env)).status, 400);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({status:'open',payment_status:'unpaid'});
  try {
    const response = await paymentReceipt(request('cs_test_example'),env);
    const result = await response.json();
    assert.equal(result.confirmed, false);
    assert.equal(result.username, undefined);
  } finally {globalThis.fetch = originalFetch;}
});

test('A verified subscription receipt personalizes the letter and a refunded purchase stays inactive', async () => {
  const f = fixture();
  f.database.exec("ALTER TABLE accounts ADD COLUMN username TEXT; ALTER TABLE accounts ADD COLUMN stripe_customer_id TEXT; ALTER TABLE accounts ADD COLUMN stripe_subscription_id TEXT; ALTER TABLE accounts ADD COLUMN subscription_status TEXT; ALTER TABLE accounts ADD COLUMN subscription_period_end INTEGER; ALTER TABLE accounts ADD COLUMN billing_checked_at INTEGER; ALTER TABLE accounts ADD COLUMN updated_at INTEGER; UPDATE accounts SET username = 'Mira', stripe_customer_id = 'cus_one', stripe_subscription_id = 'sub_one', subscription_status = 'free';");
  f.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    if (String(url).includes('checkout/sessions')) return Response.json({id:'cs_test_owned',status:'complete',payment_status:'paid',mode:'subscription',client_reference_id:'account-one',customer:'cus_one',subscription:'sub_one'});
    return Response.json({id:'sub_one',status:'active',latest_invoice:{status:'paid'},items:{data:[{current_period_end:Math.floor(Date.now()/1000)+86400}]}});
  };
  const request = () => new Request('https://vigil.test/api/payment-receipt', {method:'POST',body:JSON.stringify({sessionId:'cs_test_owned'})});
  try {
    const result = await (await paymentReceipt(request(), f.env)).json();
    assert.deepEqual(result, {confirmed:true,username:'Mira',kind:'subscription'});
    f.database.exec("UPDATE accounts SET subscription_status = 'refunded'");
    const refunded = await (await paymentReceipt(request(), f.env)).json();
    assert.equal(refunded.confirmed, false);
    assert.equal(refunded.username, undefined);
  } finally {globalThis.fetch = originalFetch;}
});
