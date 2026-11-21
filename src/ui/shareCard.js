// A share card: a small image of a result (title, course, the score, a line under it and the
// player's username), drawn on a canvas so it can be shared as a file or saved. Only the
// game's own words and numbers go on it.
export function drawShareCard({ title, course, big, sub, name }, { w = 600, h = 315 } = {}) {
  const canvas = document.createElement('canvas');
  const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  canvas.style.width = '100%'; canvas.style.maxWidth = `${w}px`; canvas.style.aspectRatio = `${w} / ${h}`; canvas.style.borderRadius = '12px';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `${title}. ${course}. ${big}. ${sub}. ${name}.`);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#173524'); g.addColorStop(1, '#0d1d14');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  // A green and flag in the corner.
  ctx.fillStyle = 'rgba(159, 220, 108, 0.18)'; ctx.beginPath(); ctx.ellipse(w - 90, h - 60, 120, 46, -0.1, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#f3f6ef'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(w - 90, h - 62); ctx.lineTo(w - 90, h - 150); ctx.stroke();
  ctx.fillStyle = '#ffcf4a'; ctx.beginPath(); ctx.moveTo(w - 90, h - 150); ctx.lineTo(w - 46, h - 136); ctx.lineTo(w - 90, h - 122); ctx.fill();
  const fit = (text, size, weight, maxW) => { let s = size; do { ctx.font = `${weight} ${s}px system-ui, sans-serif`; s -= 1; } while (ctx.measureText(text).width > maxW && s > 10); };
  ctx.textBaseline = 'top'; ctx.fillStyle = '#c2e58a';
  fit('FAIRWAY NEXT', 16, 700, w - 60); ctx.fillText('FAIRWAY NEXT', 30, 26);
  ctx.fillStyle = '#f3f6ef';
  fit(title, 26, 700, w - 60); ctx.fillText(title, 30, 52);
  ctx.fillStyle = 'rgba(243, 246, 239, 0.75)';
  fit(course, 20, 500, w - 200); ctx.fillText(course, 30, 88);
  ctx.fillStyle = '#ffffff';
  fit(big, 96, 800, w - 260); ctx.fillText(big, 30, 122);
  ctx.fillStyle = '#c2e58a';
  fit(sub, 22, 600, w - 220); ctx.fillText(sub, 30, 232);
  ctx.fillStyle = 'rgba(243, 246, 239, 0.8)';
  fit(name, 18, 500, w - 220); ctx.fillText(name, 30, 268);
  return canvas;
}
