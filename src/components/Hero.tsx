import { type ReactNode, useEffect, useRef } from 'react';
import { tg } from '../tg';

/**
 * Обкладинка на третину екрана: фото з глибиною (паралакс), живе світло, що рухається
 * від нахилу телефону, і скляна панель, яка парить над краєм фото.
 */
export default function Hero({ media, glow, title, panel }: { media: ReactNode; glow?: string | null; title: ReactNode; panel: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => el.style.setProperty('--sy', String(Math.min(Math.max(window.scrollY, 0), 500))));
    };
    window.addEventListener('scroll', onScroll, { passive: true });

    // нахил телефону зсуває світло; де датчика немає — воно плаває саме
    const o = tg?.DeviceOrientation;
    const onTilt = () => {
      if (o.gamma == null) return;
      const k = Math.abs(o.gamma) > 3.2 ? Math.PI / 180 : 1; // градуси або радіани
      const clamp = (v: number) => Math.max(-1, Math.min(1, v));
      el.style.setProperty('--tx', clamp((o.gamma * k) / 0.5).toFixed(3));
      el.style.setProperty('--ty', clamp((o.beta * k - 0.8) / 0.6).toFixed(3));
    };
    const sensor = Boolean(o && tg?.isVersionAtLeast?.('8.0'));
    if (sensor) {
      try {
        tg.onEvent('deviceOrientationChanged', onTilt);
        o.start({ refresh_rate: 60 });
      } catch {
        /* без датчика теж красиво */
      }
    }
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
      if (sensor) {
        try {
          tg.offEvent('deviceOrientationChanged', onTilt);
          o.stop();
        } catch {
          /* ignore */
        }
      }
    };
  }, []);

  return (
    <div ref={ref} className="hero relative -mx-5">
      {/* світло від фото розливається на сторінку */}
      {glow && <img src={glow} alt="" aria-hidden className="hero-glow" />}
      <div className="hero-photo">
        <div className="hero-media">{media}</div>
        <div className="hero-light" aria-hidden />
        <div className="hero-shade" aria-hidden />
        <div className="rise pointer-events-none absolute right-5 bottom-[72px] left-5 text-white [text-shadow:0_2px_14px_rgb(0_0_0/0.55)]">{title}</div>
      </div>
      <div className="glass glass-float relative z-10 mx-4 -mt-14 p-4">{panel}</div>
    </div>
  );
}
