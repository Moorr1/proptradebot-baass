// Offline tests for the free course (signup, scheduler, unsubscribe). No network, no database.
//   node test/course.test.js
const assert = require('assert');
const express = require('express');
const http = require('http');
const { mountCourse } = require('../course');
const emails = require('../course_emails');

const DAY = 86400000, MIN = 60000;
let clock = Date.UTC(2026, 11, 1, 14, 0, 0);
const now = () => clock;

// A small in-memory stand-in for the two tables, matching the statements course.js sends.
function fakePool() {
  const db = { signups: [], sends: new Map(), nextId: 1, failInsert: false };
  const key = (id, step) => `${id}:${step}`;
  db.query = async (sql, p = []) => {
    const s = sql.replace(/\s+/g, ' ');
    if (s.startsWith('INSERT INTO course_signups')) {
      if (db.failInsert) throw new Error('relation "course_signups" does not exist');
      if (db.signups.find((r) => r.email === p[0])) return { rowCount: 0, rows: [] };
      db.signups.push({ id: db.nextId++, email: p[0], first_name: p[1], source: p[2], unsub_token: p[3], emails_sent: 0, next_send_at: now(), unsubscribed_at: null, failed_at: null });
      return { rowCount: 1, rows: [] };
    }
    if (s.includes('count(*)::int AS n FROM course_sends')) {
      const dayStart = Math.floor(now() / DAY) * DAY;
      return { rows: [{ n: [...db.sends.values()].filter((x) => x.status === 'sent' && x.updated_at >= dayStart).length }] };
    }
    if (s.includes("SET next_send_at = now() + interval '15 minutes'")) {
      const due = db.signups.filter((r) => r.next_send_at !== null && r.next_send_at <= now() && !r.unsubscribed_at && !r.failed_at)
        .sort((a, b) => a.next_send_at - b.next_send_at).slice(0, p[0]);
      due.forEach((r) => { r.next_send_at = now() + 15 * MIN; });
      return { rows: due.map((r) => ({ ...r })) };
    }
    if (s.startsWith('INSERT INTO course_sends')) {
      const k = key(p[0], p[1]), ex = db.sends.get(k);
      if (!ex) { db.sends.set(k, { status: 'sending', attempts: 1, updated_at: now() }); return { rows: [{ attempts: 1 }] }; }
      if (ex.status === 'failed' || (ex.status === 'sending' && ex.updated_at < now() - 60 * MIN)) {
        ex.status = 'sending'; ex.attempts++; ex.updated_at = now(); return { rows: [{ attempts: ex.attempts }] };
      }
      return { rows: [] };
    }
    if (s.startsWith('SELECT status FROM course_sends')) { const ex = db.sends.get(key(p[0], p[1])); return { rows: ex ? [{ status: ex.status }] : [] }; }
    if (s.includes("UPDATE course_sends SET status = 'sent'")) { Object.assign(db.sends.get(key(p[0], p[1])), { status: 'sent', provider_id: p[2], updated_at: now() }); return { rows: [] }; }
    if (s.includes("UPDATE course_sends SET status = 'failed'")) { Object.assign(db.sends.get(key(p[0], p[1])), { status: 'failed', error: p[2], updated_at: now() }); return { rows: [] }; }
    const row = (id) => db.signups.find((r) => r.id === id);
    if (s.includes('SET failed_at = now(), next_send_at = NULL')) { Object.assign(row(p[0]), { failed_at: now(), next_send_at: null }); return { rows: [] }; }
    if (s.includes('make_interval(hours => $2)')) { row(p[0]).next_send_at = now() + p[1] * 60 * MIN; return { rows: [] }; }
    if (s.includes('SET emails_sent = $2, next_send_at = NULL')) { Object.assign(row(p[0]), { emails_sent: p[1], next_send_at: null }); return { rows: [] }; }
    if (s.includes('make_interval(days => $3)')) { Object.assign(row(p[0]), { emails_sent: p[1], next_send_at: now() + p[2] * DAY }); return { rows: [] }; }
    if (s.startsWith('UPDATE course_signups SET next_send_at = NULL WHERE id')) { row(p[0]).next_send_at = null; return { rows: [] }; }
    if (s.includes('SET unsubscribed_at')) { const r = db.signups.find((x) => x.unsub_token === p[0]); if (r) Object.assign(r, { unsubscribed_at: r.unsubscribed_at || now(), next_send_at: null }); return { rows: [] }; }
    throw new Error('unexpected SQL: ' + s.slice(0, 80));
  };
  return db;
}

const ENV = {
  COURSE_SENDING: 'on', RESEND_API_KEY: 're_test', COURSE_FROM: 'Richard <richard@example.com>', COURSE_POSTAL_ADDRESS: 'PO Box 1, Tamarac, FL',
  COURSE_VIDEO_URLS: [1, 2, 3, 4, 5, 6].map((n) => `https://youtu.be/v${n}`).join(','), COURSE_DAILY_CAP: '90',
};

function setup(env, sendImpl) {
  const db = fakePool();
  const outbox = [];
  const send = async (msg) => { if (sendImpl) await sendImpl(msg); outbox.push(msg); return 'id' + outbox.length; };
  const app = express();
  app.use(express.json());
  const course = mountCourse(app, db, { env, now, send });
  const server = app.listen(0);
  const port = server.address().port;
  const req = (method, path, body, ip = '1.1.1.1') => new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : '';
    const r = http.request({ port, path, method, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), 'X-Forwarded-For': ip } },
      (res) => { let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve({ status: res.statusCode, body: b, json: (() => { try { return JSON.parse(b); } catch { return null; } })() })); });
    r.on('error', reject); r.end(data);
  });
  return { db, outbox, course, req, close: () => server.close() };
}
const settle = () => new Promise((r) => setTimeout(r, 20));

let failed = 0, passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok  ', name); }
  catch (e) { failed++; console.log('  FAIL', name, '\n       ', e.stack.split('\n').slice(0, 2).join(' ')); }
}

(async () => {
  await test('not configured: signup is stored, nothing is sent, config says what is missing', async () => {
    const t = setup({});
    const r = await t.req('POST', '/api/course', { email: 'A@Example.com', first_name: 'Ann' });
    assert.strictEqual(r.status, 200); assert.ok(r.json.success);
    assert.strictEqual(t.db.signups.length, 1); assert.strictEqual(t.db.signups[0].email, 'a@example.com');
    assert.deepStrictEqual(await t.course.tick(), { sent: 0, skipped: 'not configured' });
    assert.strictEqual(t.outbox.length, 0);
    assert.ok(t.course.config.missing.includes('RESEND_API_KEY'));
    t.close();
  });

  await test('signup sends email 1 at once, with name, links and one-click unsubscribe', async () => {
    const t = setup(ENV);
    await t.req('POST', '/api/course', { email: 'sam@example.com', first_name: 'Sam' });
    await settle();
    assert.strictEqual(t.outbox.length, 1);
    const m = t.outbox[0];
    assert.deepStrictEqual(m.to, ['sam@example.com']);
    assert.strictEqual(m.subject, emails.EMAILS[0].subject);
    assert.ok(m.text.startsWith('Hi Sam,'));
    assert.ok(m.text.includes('https://youtu.be/v1') && m.text.includes('/downloads/course-worksheet.pdf'));
    assert.ok(m.text.includes('PO Box 1, Tamarac, FL'));
    assert.ok(/^<https:\/\/proptradebot\.com\/course\/unsubscribe\?t=[a-f0-9]{48}>$/.test(m.headers['List-Unsubscribe']));
    assert.strictEqual(m.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
    assert.strictEqual(t.db.signups[0].emails_sent, 1);
    t.close();
  });

  await test('a repeat signup gets the same reply and no second copy', async () => {
    const t = setup(ENV);
    const a = await t.req('POST', '/api/course', { email: 'sam@example.com' });
    await settle();
    const b = await t.req('POST', '/api/course', { email: 'SAM@example.com' });
    await settle();
    assert.deepStrictEqual(a.json, b.json);
    assert.strictEqual(t.db.signups.length, 1); assert.strictEqual(t.outbox.length, 1);
    t.close();
  });

  await test('the sequence follows its gaps, one email at a time, and stops after 7', async () => {
    const t = setup(ENV);
    await t.req('POST', '/api/course', { email: 'sam@example.com', first_name: 'Sam' });
    await settle();
    clock += 12 * 3600000; await t.course.tick();
    assert.strictEqual(t.outbox.length, 1, 'email 2 waits a full day');
    for (let step = 2; step <= 7; step++) {
      clock += emails.EMAILS[step - 1].gapDays * DAY + MIN;
      await t.course.tick();
      assert.strictEqual(t.outbox.length, step, `email ${step} sent`);
      assert.strictEqual(t.outbox[step - 1].subject, emails.EMAILS[step - 1].subject);
    }
    clock += 30 * DAY; await t.course.tick();
    assert.strictEqual(t.outbox.length, 7);
    assert.strictEqual(t.db.signups[0].next_send_at, null);
    assert.ok(t.outbox[6].text.includes('$49/month') && t.outbox[6].text.includes('reply to this email'));
    t.close();
  });

  await test('a long pause never sends a backlog at once', async () => {
    const t = setup(ENV);
    await t.req('POST', '/api/course', { email: 'sam@example.com' });
    await settle();
    clock += 60 * DAY; await t.course.tick(); await t.course.tick();
    assert.strictEqual(t.outbox.length, 2, 'only the next email, then the gap restarts');
    t.close();
  });

  await test('a failed send retries later and gives up after 5 attempts', async () => {
    let fail = true;
    const t = setup(ENV, async () => { if (fail) throw new Error('Resend 500: boom'); });
    await t.req('POST', '/api/course', { email: 'sam@example.com' });
    await settle();
    assert.strictEqual(t.outbox.length, 0);
    assert.strictEqual(t.db.sends.get('1:1').status, 'failed');
    fail = false; clock += 61 * MIN; await t.course.tick();
    assert.strictEqual(t.outbox.length, 1); assert.strictEqual(t.db.sends.get('1:1').attempts, 2);

    const t2 = setup(ENV, async () => { throw new Error('Resend 422: bad from'); });
    await t2.req('POST', '/api/course', { email: 'x@example.com' });
    await settle();
    for (let i = 0; i < 10; i++) { clock += 6 * 3600000; await t2.course.tick(); }
    assert.strictEqual(t2.db.sends.get('1:1').attempts, 5);
    assert.ok(t2.db.signups[0].failed_at); assert.strictEqual(t2.db.signups[0].next_send_at, null);
    t.close(); t2.close();
  });

  await test('unsubscribe: page, one-click POST stops the sequence, bad token refused', async () => {
    const t = setup(ENV);
    await t.req('POST', '/api/course', { email: 'sam@example.com' });
    await settle();
    const tok = t.db.signups[0].unsub_token;
    const g = await t.req('GET', `/course/unsubscribe?t=${tok}`);
    assert.strictEqual(g.status, 200); assert.ok(g.body.includes('Stop the course emails?'));
    const p = await t.req('POST', `/course/unsubscribe?t=${tok}`);
    assert.strictEqual(p.status, 200); assert.ok(p.body.includes('unsubscribed'));
    clock += 5 * DAY; await t.course.tick();
    assert.strictEqual(t.outbox.length, 1);
    assert.strictEqual((await t.req('GET', '/course/unsubscribe?t=nope')).status, 400);
    assert.strictEqual((await t.req('POST', '/course/unsubscribe?t=<script>')).status, 400);
    t.close();
  });

  await test('the daily cap holds sends until the next UTC day', async () => {
    const t = setup({ ...ENV, COURSE_DAILY_CAP: '3' });
    for (let i = 0; i < 5; i++) await t.req('POST', '/api/course', { email: `p${i}@example.com` }, `9.9.9.${i}`);
    await settle(); await t.course.tick();
    assert.strictEqual(t.outbox.length, 3);
    clock = (Math.floor(clock / DAY) + 1) * DAY + MIN; await t.course.tick();
    assert.strictEqual(t.outbox.length, 5);
    t.close();
  });

  await test('form checks: bad email 400, honeypot pretends success, rate limit, database down 503', async () => {
    const t = setup(ENV);
    assert.strictEqual((await t.req('POST', '/api/course', { email: 'nope' })).status, 400);
    const hp = await t.req('POST', '/api/course', { email: 'bot@example.com', website: 'x' }, '2.2.2.2');
    assert.ok(hp.json.success); assert.strictEqual(t.db.signups.length, 0);
    for (let i = 0; i < 5; i++) await t.req('POST', '/api/course', { email: `r${i}@example.com` }, '3.3.3.3');
    assert.strictEqual((await t.req('POST', '/api/course', { email: 'r9@example.com' }, '3.3.3.3')).status, 429);
    t.db.failInsert = true;
    assert.strictEqual((await t.req('POST', '/api/course', { email: 'z@example.com' }, '4.4.4.4')).status, 503);
    const nm = await t.req('POST', '/api/course', { email: 'n@example.com', first_name: '<b>Eve</b>\r\nBcc: x' }, '5.5.5.5');
    assert.ok(nm.json === null || nm.status === 503);
    t.close();
  });

  await test('names are cleaned and HTML-escaped in the email', async () => {
    const t = setup(ENV);
    await t.req('POST', '/api/course', { email: 'e@example.com', first_name: 'Eve & "Co"\r\nBcc: x' });
    await settle();
    const m = t.outbox[0];
    assert.ok(!/\r|\n/.test(t.db.signups[0].first_name));
    assert.ok(m.html.includes('Eve &amp; &quot;Co&quot;'));
    t.close();
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
