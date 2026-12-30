/** Два звуки: бронь прийнято і гудок буса. Web Audio, тому в беззвучному режимі iPhone мовчить. */
type Name = 'success' | 'horn';
const KEY = 'svoi_muted';
const buffers = new Map<Name, Promise<AudioBuffer>>();
let ctx: AudioContext | null = null;

export function isMuted(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setMuted(v: boolean) {
  try {
    localStorage.setItem(KEY, v ? '1' : '0');
  } catch {
    /* ignore */
  }
}

/** Викликати прямо з натискання: телефон дозволяє звук лише після дотику. */
export function primeSound(name: Name) {
  if (isMuted()) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state !== 'running') void ctx.resume().catch(() => {});
    if (!buffers.has(name)) {
      const c = ctx;
      const p = fetch(`./sounds/${name}.mp3`)
        .then((r) => r.arrayBuffer())
        .then((b) => c.decodeAudioData(b));
      p.catch(() => buffers.delete(name));
      buffers.set(name, p);
    }
  } catch {
    /* без звуку теж працює */
  }
}

export function playSound(name: Name) {
  if (isMuted()) return;
  primeSound(name);
  const c = ctx;
  buffers.get(name)?.then((buf) => {
    if (!c || isMuted()) return;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.connect(c.destination);
    src.start();
    (window as unknown as { __played?: string[] }).__played?.push(name);
  }).catch(() => {});
}
