/** Ховає заставку з index.html, коли дані готові. Повна анімація — раз на 12 годин, далі без зайвого очікування. */
const KEY = 'svoi_splash';
let gone = false;

export function hideSplash() {
  if (gone) return;
  gone = true;
  const el = document.getElementById('splash');
  if (!el) return;
  let fresh = true;
  try {
    fresh = Date.now() - Number(localStorage.getItem(KEY) || 0) > 12 * 3600e3;
    if (fresh) localStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
  const started = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
  const wait = fresh ? Math.max(0, 1950 - (performance.now() - started)) : 0;
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 480);
  }, wait);
}
