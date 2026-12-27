// Menu motion: sheets slide in the way you are heading, cards lean toward the pointer, and
// presses leave a ring. Menus only: nothing here runs during a shot, and nothing at all runs
// with reduced motion (the setting or the system preference).
const calm = () => document.documentElement.classList.contains('reduced-motion')
  || matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createMenuMotion(layer) {
  let shown = null, timer = 0, on = null;

  // Called each time a screen is drawn. Redrawing the same screen (a choice was tapped) stays still.
  function enter(name, back) {
    const same = shown === name;
    shown = name;
    if (same || calm()) return;
    clearTimeout(timer);
    delete layer.dataset.enter;
    void layer.offsetWidth;
    layer.dataset.enter = back ? 'back' : 'fwd';
    timer = setTimeout(() => { delete layer.dataset.enter; }, 900);
  }
  function leave() { shown = null; settle(); }

  function settle() { if (on) { on.style.removeProperty('rotate'); on = null; } }
  layer.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || calm()) return;
    layer.style.setProperty('--mx', (e.clientX / innerWidth - 0.5).toFixed(3));
    layer.style.setProperty('--my', (e.clientY / innerHeight - 0.5).toFixed(3));
    const card = e.target.closest ? e.target.closest('button.card, .menu-btn') : null;
    if (card !== on) settle();
    if (!card) return;
    on = card;
    const b = card.getBoundingClientRect();
    const x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height;
    card.style.setProperty('--lx', `${(x * 100).toFixed(0)}%`);
    card.style.setProperty('--ly', `${(y * 100).toFixed(0)}%`);
    if (card.classList.contains('card')) card.style.rotate = `${(0.5 - y).toFixed(2)} ${(x - 0.5).toFixed(2)} 0 6deg`;
  }, { passive: true });
  layer.addEventListener('pointerleave', settle);
  layer.addEventListener('pointerdown', (e) => {
    const b = e.target.closest ? e.target.closest('.btn, button.card, .seg button') : null;
    if (!b || b.disabled || calm()) return;
    const r = b.getBoundingClientRect(), ring = document.createElement('i');
    ring.className = 'pressring';
    ring.setAttribute('aria-hidden', 'true');
    ring.style.left = `${e.clientX - r.left}px`;
    ring.style.top = `${e.clientY - r.top}px`;
    b.appendChild(ring);
    setTimeout(() => ring.remove(), 480);
  }, { passive: true });
  return { enter, leave };
}
