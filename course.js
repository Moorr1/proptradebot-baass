// Free course "Automate the trading you already do" (2026-12-03; first drafted 2026-11-28). Needs migrate_course.sql.
//   POST /api/course {email, first_name?, source?}   -> stores the signup once (same reply either way)
//   GET  /course/unsubscribe?t=<token>                -> confirm page
//   POST /course/unsubscribe?t=<token>                -> unsubscribes (also RFC 8058 one-click)
// A scheduler sends the 7 emails in course_emails.js through Resend, each a set number of days
// after the previous one, under a daily cap (Resend's free plan allows 100 emails a day).
//
// Nothing is sent until ALL of these are set (signups are still stored meanwhile):
//   COURSE_SENDING=on, RESEND_API_KEY, COURSE_FROM, COURSE_POSTAL_ADDRESS,
//   COURSE_VIDEO_URLS optional: 7 links in order (defaults to the public YouTube lessons)
// Optional: COURSE_REPLY_TO (default support@proptradebot.com),
//   COURSE_TRIAL_URL, COURSE_DAILY_CAP (default 90),
//   PUBLIC_URL (default https://proptradebot.com).

const crypto = require('crypto');
const { EMAIL_RE } = require('./waitlist');
const emails = require('./course_emails');

const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const MAX_ATTEMPTS = 5;
const OK_MESSAGE = "You're in. Lesson 1 is on its way to your inbox.";

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || (req.socket && req.socket.remoteAddress) || '?';
}

function readConfig(env = process.env) {
  const base = (env.PUBLIC_URL || 'https://proptradebot.com').replace(/\/$/, '');
  const videos = String(env.COURSE_VIDEO_URLS || 'https://youtu.be/WRl52yD_Xtg,https://youtu.be/X-3ddzu7_jE,https://youtu.be/K0Qd_wMLO0I,https://youtu.be/2PjSNeIBMGo,https://youtu.be/aHivRhPy8uo,https://youtu.be/K0dusOQu90Q,https://youtu.be/WuKbPqoPfZg').split(',').map((s) => s.trim()).filter(Boolean);
  const cfg = {
    sending: env.COURSE_SENDING === 'on',
    apiKey: env.RESEND_API_KEY || '',
    from: env.COURSE_FROM || '',
    replyTo: env.COURSE_REPLY_TO || 'support@proptradebot.com',
    postal: env.COURSE_POSTAL_ADDRESS || '',
    videos,
    topstep: 'https://help.topstep.com/en/articles/11187768-topstepx-api-access',
    trial: env.COURSE_TRIAL_URL || 'https://whop.com/proptradebot/proptradebot-pro/',
    setup: env.COURSE_SETUP_URL || '',
    dailyCap: Math.max(1, parseInt(env.COURSE_DAILY_CAP || '90', 10) || 90),
    base,
  };
  const missing = [];
  if (!cfg.sending) missing.push('COURSE_SENDING=on');
  if (!cfg.apiKey) missing.push('RESEND_API_KEY');
  if (!cfg.from) missing.push('COURSE_FROM');
  if (!cfg.postal) missing.push('COURSE_POSTAL_ADDRESS');
  if (videos.length !== 7 || !videos.every((v) => /^https:\/\//.test(v))) missing.push('COURSE_VIDEO_URLS (7 https links)');
  cfg.missing = missing;
  cfg.ready = missing.length === 0;
  return cfg;
}

async function resendSend(apiKey, msg) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(msg),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Resend ${res.status}: ${body.message || body.name || 'error'}`);
  return body.id || null;
}

const page = (title, inner) => `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta name="robots" content="noindex"><title>${title} — PropTradeBot</title><link rel="stylesheet" href="/guide.css"></head><body><div class="container"><header class="site"><a class="brand" href="/"><img src="/img/ptb-logo-light-small.svg" alt="PropTradeBot" style="height:24px;width:auto;display:block"></a></header>${inner}</div></body></html>`;

function mountCourse(app, pool, { env = process.env, now = () => Date.now(), send } = {}) {
  const cfg = readConfig(env);
  const sender = send || ((msg) => resendSend(cfg.apiKey, msg));
  const hits = new Map();
  let running = false;

  if (!cfg.ready) console.log('[course] signups on; emails NOT sending until set:', cfg.missing.join(', '));

  async function tick() {
    if (!cfg.ready || running) return { sent: 0, skipped: cfg.ready ? 'busy' : 'not configured' };
    running = true;
    let sent = 0;
    try {
      const { rows: [{ n }] } = await pool.query(
        "SELECT count(*)::int AS n FROM course_sends WHERE status = 'sent' AND updated_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')");
      const budget = cfg.dailyCap - n;
      if (budget <= 0) return { sent, skipped: 'daily cap' };

      const { rows: due } = await pool.query(
        `UPDATE course_signups SET next_send_at = now() + interval '15 minutes'
          WHERE id IN (SELECT id FROM course_signups
                        WHERE next_send_at <= now() AND unsubscribed_at IS NULL AND failed_at IS NULL
                        ORDER BY next_send_at LIMIT $1 FOR UPDATE SKIP LOCKED)
          RETURNING id, email, first_name, emails_sent, unsub_token`, [Math.min(budget, 25)]);

      for (const s of due) {
        const step = s.emails_sent + 1;
        if (step > emails.COUNT) { await pool.query('UPDATE course_signups SET next_send_at = NULL WHERE id = $1', [s.id]); continue; }
        const nextGap = step < emails.COUNT ? emails.EMAILS[step].gapDays : null;

        const claim = await pool.query(
          `INSERT INTO course_sends (signup_id, step, status) VALUES ($1, $2, 'sending')
           ON CONFLICT (signup_id, step) DO UPDATE SET status = 'sending', attempts = course_sends.attempts + 1, error = NULL, updated_at = now()
             WHERE course_sends.status = 'failed' OR (course_sends.status = 'sending' AND course_sends.updated_at < now() - interval '1 hour')
           RETURNING attempts`, [s.id, step]);
        if (claim.rows.length === 0) {
          // Already sent (or being sent right now): just move the signup along.
          const st = await pool.query('SELECT status FROM course_sends WHERE signup_id = $1 AND step = $2', [s.id, step]);
          if (st.rows[0] && st.rows[0].status === 'sent') await advance(s.id, step, nextGap);
          continue;
        }
        const attempts = claim.rows[0].attempts;

        const unsubscribe = `${cfg.base}/course/unsubscribe?t=${s.unsub_token}`;
        const ctx = { name: s.first_name, topstep: cfg.topstep, trial: cfg.trial, unsubscribe, postal: cfg.postal };
        cfg.videos.forEach((v, i) => { ctx['video' + (i + 1)] = v; });
        const mail = emails.render(step, ctx);
        try {
          const id = await sender({
            from: cfg.from, to: [s.email], reply_to: cfg.replyTo, subject: mail.subject, html: mail.html, text: mail.text,
            headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
          });
          await pool.query("UPDATE course_sends SET status = 'sent', provider_id = $3, updated_at = now() WHERE signup_id = $1 AND step = $2", [s.id, step, id]);
          await advance(s.id, step, nextGap);
          sent++;
        } catch (e) {
          console.error(`[course] email ${step} to signup ${s.id} failed (attempt ${attempts}):`, e.message);
          await pool.query("UPDATE course_sends SET status = 'failed', error = $3, updated_at = now() WHERE signup_id = $1 AND step = $2", [s.id, step, String(e.message).slice(0, 500)]);
          if (attempts >= MAX_ATTEMPTS) await pool.query('UPDATE course_signups SET failed_at = now(), next_send_at = NULL WHERE id = $1', [s.id]);
          else await pool.query("UPDATE course_signups SET next_send_at = now() + make_interval(hours => $2) WHERE id = $1", [s.id, attempts]);
        }
      }
      return { sent };
    } finally { running = false; }
  }

  async function advance(id, step, nextGap) {
    if (nextGap === null) await pool.query('UPDATE course_signups SET emails_sent = $2, next_send_at = NULL WHERE id = $1', [id, step]);
    else await pool.query('UPDATE course_signups SET emails_sent = $2, next_send_at = now() + make_interval(days => $3) WHERE id = $1', [id, step, nextGap]);
  }

  app.post('/api/course', async (req, res) => {
    const body = req.body || {};
    if (body.website) return res.json({ success: true, message: OK_MESSAGE }); // honeypot

    const email = String(body.email || '').trim().toLowerCase();
    const firstName = String(body.first_name || '').replace(/[\r\n<>]/g, '').trim().slice(0, 60) || null;
    const source = String(body.source || 'course').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 40) || 'course';
    if (email.length > 254 || !EMAIL_RE.test(email)) {
      return res.status(400).json({ success: false, error: 'Enter a valid email address.' });
    }
    const ip = clientIp(req);
    const t = now();
    const recent = (hits.get(ip) || []).filter((x) => t - x < WINDOW_MS);
    if (recent.length >= MAX_PER_WINDOW) {
      return res.status(429).json({ success: false, error: 'Too many signups from here. Try again in an hour.' });
    }
    recent.push(t);
    hits.set(ip, recent);
    if (hits.size > 10000) hits.clear();

    try {
      const r = await pool.query(
        'INSERT INTO course_signups (email, first_name, source, unsub_token) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING',
        [email, firstName, source, crypto.randomBytes(24).toString('hex')]);
      if (r.rowCount === 1 && cfg.ready) setImmediate(() => tick().catch((e) => console.error('[course] tick:', e.message)));
      return res.json({ success: true, message: OK_MESSAGE });
    } catch (e) {
      console.error('[course] signup insert failed:', e.message);
      return res.status(503).json({ success: false, error: 'Sign-up is not available right now. Email support@proptradebot.com and we will add you.' });
    }
  });

  const tokenOf = (req) => (/^[a-f0-9]{48}$/.test(String(req.query.t || '')) ? String(req.query.t) : null);

  app.get('/course/unsubscribe', (req, res) => {
    const t = tokenOf(req);
    if (!t) return res.status(400).send(page('Unsubscribe', '<h1>That link isn\'t valid.</h1><p>Reply to any course email and we\'ll take you off the list.</p>'));
    res.send(page('Unsubscribe', `<h1>Stop the course emails?</h1><p>You won&#39;t get any more course emails.</p><form method="post" action="/course/unsubscribe?t=${t}"><button class="cta" type="submit" style="border:0;cursor:pointer;font:inherit">Unsubscribe</button></form>`));
  });

  app.post('/course/unsubscribe', async (req, res) => {
    const t = tokenOf(req);
    if (!t) return res.status(400).send(page('Unsubscribe', '<h1>That link isn\'t valid.</h1>'));
    try {
      await pool.query('UPDATE course_signups SET unsubscribed_at = COALESCE(unsubscribed_at, now()), next_send_at = NULL WHERE unsub_token = $1', [t]);
      res.send(page('Unsubscribed', '<h1>You\'re unsubscribed.</h1><p>No more course emails will be sent. The lessons stay free at proptradebot.com/course.</p>'));
    } catch (e) {
      console.error('[course] unsubscribe failed:', e.message);
      res.status(503).send(page('Unsubscribe', '<h1>Something went wrong.</h1><p>Reply to any course email and we\'ll take you off the list.</p>'));
    }
  });

  function startScheduler(everyMs = 5 * 60 * 1000) {
    const run = () => tick().catch((e) => console.error('[course] tick:', e.message));
    const h = setInterval(run, everyMs);
    if (h.unref) h.unref();
    setTimeout(run, 30 * 1000).unref?.();
    return h;
  }

  return { tick, startScheduler, config: cfg };
}

module.exports = { mountCourse, readConfig };
