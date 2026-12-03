// Automate the trading you already do: the 7 course emails (2026-12-03, replaces the 2026-11-28 draft).
// One email per lesson; videos are public on the PropTradeBot YouTube channel.
// Each email is a list of paragraphs. A paragraph can hold one link written as [[label|key]],
// where key is a field of ctx (video1..video7, topstep, trial).
// Gaps are in days after the PREVIOUS email was sent, so a backlog never arrives all at once.

const RISK = 'Futures are high risk. This course is education, not financial advice.';

const EMAILS = [
  { gapDays: 0, subject: 'Lesson 1: what entering by hand costs you', paras: [
    'Hi {name}, thanks for signing up. This course is for traders who already trade Topstep accounts and place orders by hand from TradingView alerts or a Discord room.',
    'Lesson 1 is about what entering by hand actually costs: missed alerts, late entries, mistakes in a rush, and the chasing that follows. About three and a half minutes.',
    '[[Watch lesson 1|video1]]',
    'Lesson 2 arrives tomorrow.',
  ] },
  { gapDays: 1, subject: 'Lesson 2: how an alert becomes an order', paras: [
    'Hi {name}, lesson 2 follows one signal all the way to an order: the signal, the delivery, the check, and the order itself. Every link can fail, and the lesson covers why a failure should always be loud, and why late should mean not traded.',
    '[[Watch lesson 2|video2]]',
  ] },
  { gapDays: 1, subject: 'Lesson 3: Topstep\'s API rules, from Topstep', paras: [
    'Hi {name}, lesson 3 reads Topstep\'s own TopstepX API Access page, word for word, rather than my version of it. Rules change, so check Topstep\'s current page before you connect anything.',
    '[[Watch lesson 3|video3]]',
    '[[Topstep\'s API Access page|topstep]]',
  ] },
  { gapDays: 1, subject: 'Lesson 4: the risk controls any tool needs', paras: [
    'Hi {name}, this is the lesson I care about most. Seven controls to hold any automation tool up against, from a stop on every entry to a way to take over.',
    '[[Watch lesson 4|video4]]',
  ] },
  { gapDays: 2, subject: 'Lesson 5: turning a TradingView strategy into alerts', paras: [
    'Hi {name}, lesson 5 gets practical: webhooks, placeholders, the exit trap where "sell" can mean an exit or a new short, and matching the chart to the contract you trade. No strategy is shown or recommended.',
    '[[Watch lesson 5|video5]]',
  ] },
  { gapDays: 1, subject: 'Lesson 6: test on a practice account first', paras: [
    'Hi {name}, before any of this goes near real money, test it. Lesson 6 is a seven-step plan, including breaking it on purpose. Practice proves the plumbing, not the strategy.',
    '[[Watch lesson 6|video6]]',
  ] },
  { gapDays: 2, subject: 'Lesson 7: how I do it with my own app', paras: [
    'Hi {name}, the last lesson is the only one that shows a product: PropTradeBot, the Mac and Windows app I built, held up against the checklist from lesson 4. It\'s recorded on a test account.',
    '[[Watch lesson 7|video7]]',
    'PropTradeBot is an execution and safety tool. It doesn\'t provide signals or a strategy. It\'s $49/month with a 7-day trial, and Topstep bills API access separately. It isn\'t affiliated with or endorsed by Topstep or TradingView.',
    '[[Start the 7-day trial|trial]]',
    'Whatever you use, run lesson 6 first. Thanks for taking the course.',
  ] },
];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LINK = /\[\[([^|\]]+)\|([a-z0-9]+)\]\]/g;

// ctx: { name, video1..video7, topstep, trial, unsubscribe, postal }
function render(step, ctx) {
  const e = EMAILS[step - 1];
  if (!e) throw new Error('no email ' + step);
  const name = (ctx.name || '').trim() || 'there';
    const paras = e.paras.map((p) => p.replace('{name}', name));
  for (const p of paras) for (const m of p.matchAll(LINK)) if (!ctx[m[2]]) throw new Error(`email ${step} needs a link for "${m[2]}"`);

  const text = paras.map((p) => p.replace(LINK, (_, label, key) => `${label}: ${ctx[key]}`)).join('\n\n')
    + `\n\nRichard\n\n--\n${RISK}\nYou're getting this because you signed up for the free course Automate the trading you already do at proptradebot.com.\nUnsubscribe: ${ctx.unsubscribe}\n${ctx.postal}\n`;

  const htmlParas = paras.map((p) => {
    let out = '', last = 0;
    for (const m of p.matchAll(LINK)) {
      out += esc(p.slice(last, m.index)) + `<a href="${esc(ctx[m[2]])}" style="color:#0e7a4a;font-weight:600">${esc(m[1])}</a>`;
      last = m.index + m[0].length;
    }
    return `<p style="margin:0 0 16px">${out + esc(p.slice(last))}</p>`;
  }).join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#f5f3ee">
<div style="max-width:560px;margin:0 auto;padding:32px 24px;font:16px/1.6 -apple-system,BlinkMacSystemFont,'Helvetica Neue','Segoe UI',sans-serif;color:#15171b">
<p style="margin:0 0 24px;font:600 20px/1 'Iowan Old Style',Charter,Georgia,serif">PropTrade<span style="color:#0e7a4a">Bot</span></p>
${htmlParas}
<p style="margin:0 0 28px">Richard</p>
<p style="margin:0;padding-top:16px;border-top:1px solid #d9d5cb;font-size:13px;line-height:1.6;color:#6a6e75">${esc(RISK)}<br>You're getting this because you signed up for the free course Automate the trading you already do at proptradebot.com.<br><a href="${esc(ctx.unsubscribe)}" style="color:#6a6e75">Unsubscribe</a> · ${esc(ctx.postal)}</p>
</div></body></html>`;
  return { subject: e.subject, text, html };
}

module.exports = { EMAILS, render, COUNT: EMAILS.length };
