// Layout audit of the open screen (scripts/tools/friends-check.mjs, social-check.mjs, bot.mjs):
// buttons, inputs and cards inside the window horizontally, no two controls overlapping, no
// clipped button text, targets 40 px or more, cards and list rows inside the sheet and not over
// one another.
export const layoutAudit = (page) => page.evaluate(() => {
  const W = innerWidth, H = innerHeight;
  const vis = (el) => { const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const els = [...document.querySelectorAll('.screen:not(.off) button, .screen:not(.off) input, .screen:not(.off) select')].filter(vis);
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, t: (el.textContent || el.getAttribute('aria-label') || el.id || el.tagName).trim().slice(0, 30) }; };
  const bs = els.map(box);
  const ov = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
  const overlaps = [];
  for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) if (!els[i].contains(els[j]) && !els[j].contains(els[i]) && ov(bs[i], bs[j])) overlaps.push(`${bs[i].t} x ${bs[j].t}`);
  const off = bs.filter((b) => b.x < -1 || b.x + b.w > W + 1).map((b) => b.t);
  const clipped = els.filter((el) => el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 1).map((el) => box(el).t);
  const small = bs.filter((b, i) => els[i].tagName !== 'INPUT' && (b.h < 39.5 || b.w < 39.5)).map((b) => `${b.t} ${Math.round(b.w)}x${Math.round(b.h)}`);
  const sheet = document.querySelector('.screen:not(.off) .sheet');
  const sr = sheet ? sheet.getBoundingClientRect() : null;
  // Cards and list rows: inside the sheet's sides and not over one another.
  const cards = [...document.querySelectorAll('.screen:not(.off) .card, .screen:not(.off) .list > .item')].filter(vis);
  const cb = cards.map(box);
  for (let i = 0; i < cb.length; i++) for (let j = i + 1; j < cb.length; j++) if (!cards[i].contains(cards[j]) && !cards[j].contains(cards[i]) && ov(cb[i], cb[j])) overlaps.push(`card ${cb[i].t} x card ${cb[j].t}`);
  if (sr) for (const b of cb) if (b.x < sr.x - 1 || b.x + b.w > sr.x + sr.width + 1) off.push(`card ${b.t} outside the sheet`);
  // Text in a card that runs past it (the card's content wider than the card).
  for (const c of cards) if (c.scrollWidth > c.clientWidth + 1) clipped.push(`card ${box(c).t}`);
  return { overlaps, off, clipped, small, sheetFits: !!sr && sr.x >= -1 && sr.x + sr.width <= W + 1, controls: bs.length + cb.length, H };
});
