// Futures Automation Foundations: the 7 course emails (2026-11-28).
// Copy is from the course doc ("Futures Automation Foundations — free course presented by PropTradeBot").
// Each email is a list of paragraphs. A paragraph can hold one link written as [[label|key]],
// where key is a field of ctx (video1..video6, worksheet, trial, setup).
// Gaps are in days after the PREVIOUS email was sent, so a backlog never arrives all at once.

const RISK = 'Futures are high risk. This course is education, not financial advice.';

const EMAILS = [
  { gapDays: 0, subject: 'Your course starts here: how futures really work', paras: [
    'Hi {name}, I\'m Richard. I built PropTradeBot, and this is the free course I wish I\'d had before I automated anything.',
    'Over the next week you\'ll get six short videos. We start with how futures actually move money, then prop-firm rules, orders and risk, and finally a setup you run on a practice account.',
    'Video 1, How futures work (8 minutes): [[Watch video 1|video1]]',
    'Your worksheet: [[Download the worksheet (PDF)|worksheet]]. Fill it in as you go.',
    'One honest note before you start: futures are high risk, and automation doesn\'t make a strategy profitable. This course is about doing it safely, in simulation first.',
  ] },
  { gapDays: 1, subject: 'The rules that end prop accounts', paras: [
    'Hi {name}, most prop accounts that fail break a rule, often on a day that otherwise looked fine.',
    'Video 2 covers evaluations and funded accounts, trailing drawdown, daily loss limits, and why your firm\'s rules on automation matter before you automate anything.',
    'Video 2, Prop-firm accounts (8 minutes): [[Watch video 2|video2]]',
    'Afterwards, fill in Part 2 of your worksheet with your own firm\'s rules.',
  ] },
  { gapDays: 2, subject: 'Stops, targets, and why a bot can\'t fix a bad idea', paras: [
    'Hi {name}, automation controls how a trade is entered, protected and exited. It can\'t make a losing idea win.',
    'Video 3 walks through market, limit and stop orders, stops, targets, trims and runners, and what slippage and rejected orders look like.',
    'Video 3, Orders and risk (9 minutes): [[Watch video 3|video3]]',
  ] },
  { gapDays: 1, subject: 'Signal versus execution: two different jobs', paras: [
    'Hi {name}, every automated trade has two halves: something decides to trade, and something places the orders. Mixing them up is where bad expectations start.',
    'Video 4 follows one signal from your strategy or provider to your account, shows what can fail at each stage, and why a good tool refuses a bad signal instead of trading it.',
    'Video 4, Signals versus execution (9 minutes): [[Watch video 4|video4]]',
  ] },
  { gapDays: 2, subject: 'Your first simulated automated trade', paras: [
    'Hi {name}, today you set one up. One practice account, one test alert, and a log you check line by line.',
    'Everything in this video runs on a practice account. No real money moves.',
    'Video 5, Build a simulated setup (10 minutes): [[Watch video 5|video5]]',
    'Use Part 3 of your worksheet to check the entry, the stop, each target and the flatten against what the alert asked for.',
  ] },
  { gapDays: 1, subject: 'Are you ready for live automation?', paras: [
    'Hi {name}, this is the most important video in the course, because for some people the right answer is: not yet.',
    'It covers risk capital, a strategy or signal source you trust on evidence, your firm\'s written permission, and when you shouldn\'t automate at all.',
    'Video 6, Are you ready for live? (7 minutes): [[Watch video 6|video6]]',
    'The readiness checklist is the last part of your worksheet. If any box is empty, stay in simulation. That isn\'t failure; that\'s the system working.',
  ] },
  { gapDays: 3, subject: 'Have a strategy and need execution?', paras: [
    'Hi {name}, you\'ve reached the end of the course. If the readiness checklist still has empty boxes, stay in simulation. That\'s the right call, and the videos will still be here.',
    'If every box is ticked and you have a strategy or signal provider you want executed reliably, PropTradeBot does that. Start the 7-day trial and book a free setup session, and we\'ll get you running on a practice account first.',
    '[[Start the 7-day trial|trial]]',
    '{setupLine}',
    'Nothing is charged during the trial. It\'s $49/month after that, and if you cancel before the trial ends you\'re not charged.',
  ] },
];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LINK = /\[\[([^|\]]+)\|([a-z0-9]+)\]\]/g;

// ctx: { name, video1..video6, worksheet, trial, setup (optional), unsubscribe, postal }
function render(step, ctx) {
  const e = EMAILS[step - 1];
  if (!e) throw new Error('no email ' + step);
  const name = (ctx.name || '').trim() || 'there';
  const setupLine = ctx.setup ? '[[Book a free setup session|setup]]' : 'To book a free setup session, reply to this email.';
  const paras = e.paras.map((p) => p.replace('{name}', name).replace('{setupLine}', setupLine));
  for (const p of paras) for (const m of p.matchAll(LINK)) if (!ctx[m[2]]) throw new Error(`email ${step} needs a link for "${m[2]}"`);

  const text = paras.map((p) => p.replace(LINK, (_, label, key) => `${label}: ${ctx[key]}`)).join('\n\n')
    + `\n\nRichard\n\n--\n${RISK}\nYou're getting this because you signed up for Futures Automation Foundations at proptradebot.com.\nUnsubscribe: ${ctx.unsubscribe}\n${ctx.postal}\n`;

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
<p style="margin:0;padding-top:16px;border-top:1px solid #d9d5cb;font-size:13px;line-height:1.6;color:#6a6e75">${esc(RISK)}<br>You're getting this because you signed up for Futures Automation Foundations at proptradebot.com.<br><a href="${esc(ctx.unsubscribe)}" style="color:#6a6e75">Unsubscribe</a> · ${esc(ctx.postal)}</p>
</div></body></html>`;
  return { subject: e.subject, text, html };
}

module.exports = { EMAILS, render, COUNT: EMAILS.length };
