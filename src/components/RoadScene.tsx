import { Volume2, VolumeX } from 'lucide-react';
import { useState } from 'react';
import { isMuted, playSound, setMuted } from '../sound';
import { haptic } from '../tg';

/** Жива сцена на головній: бус SVOI їде повз місця, куди ми возимо. Лише SVG + CSS, без відео. */

function Far() {
  return (
    <g>
      <path className="sc-far" d="M0 100 L60 62 L95 80 L150 38 L205 78 L250 60 L320 96 L380 66 L430 84 L500 34 L560 76 L610 58 L680 92 L740 70 L800 100 V130 H0Z" />
      <path className="sc-snow" d="M150 38 L133 51 L144 49 L151 56 L159 49 L168 51Z M500 34 L480 48 L492 46 L501 54 L511 46 L518 48Z" />
    </g>
  );
}

function Tree({ x, s = 1 }: { x: number; s?: number }) {
  return (
    <g transform={`translate(${x} 104) scale(${s})`}>
      <path className="sc-tree" d="M0 -30 L9 -14 H5 L12 -3 H-12 L-5 -14 H-9Z" />
      <rect className="sc-trunk" x="-1.5" y="-3" width="3" height="5" />
    </g>
  );
}

function House({ x, w, h, c }: { x: number; w: number; h: number; c: string }) {
  const t = 104 - h;
  const st = w / 6;
  const cols = [x + w * 0.22, x + w * 0.58];
  return (
    <g>
      <path className={c} d={`M${x} 106 V${t} h${st} v-5 h${st} v-5 h${st * 2} v5 h${st} v5 h${st} V106Z`} />
      {[0, 1, 2].map((r) => cols.map((cx) => t + 5 + r * 11 < 96 && <rect key={`${r}${cx}`} className="sc-win" x={cx} y={t + 5 + r * 11} width={w * 0.2} height="6" rx="0.8" />))}
    </g>
  );
}

function Mid() {
  return (
    <g>
      {/* Париж */}
      <g transform="translate(110 106)">
        <path className="sc-iron" fillRule="evenodd" d="M-1 -92 h2 l1 12 c1 26 5 44 9 56 c4 11 9 18 15 24 h-12 c-3 -10 -8 -15 -14 -15 s-11 5 -14 15 h-12 c6 -6 11 -13 15 -24 c4 -12 8 -30 9 -56Z M-5.5 -28 h11 l-2.5 -14 h-6Z M-2 -47 h4 l-1.2 -16 h-1.6Z" />
        <rect className="sc-iron" x="-13" y="-28" width="26" height="3.4" rx="1" />
        <rect className="sc-iron" x="-7.5" y="-48" width="15" height="2.8" rx="1" />
      </g>
      <Tree x={62} s={0.8} /><Tree x={160} s={0.9} /><Tree x={182} s={0.65} />
      {/* Голландія */}
      <g transform="translate(290 106)">
        <path className="sc-b1" d="M-12 0 L-8 -36 H8 L12 0Z" />
        <path className="sc-roof" d="M-9.5 -36 Q0 -50 9.5 -36Z" />
        <rect className="sc-win" x="-3" y="-28" width="6" height="7" rx="1" />
        <rect className="sc-roof" x="-3.5" y="-11" width="7" height="11" rx="1" />
        <g transform="translate(0 -39)">
          <g className="sc-sails">
            {[0, 90, 180, 270].map((a) => (
              <g key={a} transform={`rotate(${a})`}>
                <rect className="sc-roof" x="-0.8" y="-27" width="1.6" height="27" />
                <rect className="sc-sail" x="0.8" y="-26" width="6" height="18" rx="0.6" />
              </g>
            ))}
          </g>
        </g>
      </g>
      <Tree x={248} s={0.7} /><Tree x={345} s={0.95} /><Tree x={368} s={0.7} />
      {/* Баварія */}
      <g transform="translate(480 106)">
        <path className="sc-hill" d="M-72 0 Q-40 -26 0 -28 Q46 -26 78 0Z" />
        <path className="sc-b2" d="M-32 -20 V-50 H-12 V-58 H14 V-46 H34 V-20Z" />
        <rect className="sc-b2" x="-39" y="-66" width="10" height="46" />
        <rect className="sc-b2" x="12" y="-78" width="9" height="58" />
        <rect className="sc-b2" x="32" y="-56" width="8" height="36" />
        <path className="sc-roof" d="M-41 -66 L-34 -84 L-27 -66Z M10 -78 L16.5 -98 L23 -78Z M30 -56 L36 -70 L42 -56Z M-13 -58 L1 -69 L15 -58Z" />
        {[-26, -18, -6, 3, 25].map((x) => <rect key={x} className="sc-win" x={x} y="-42" width="3.4" height="7" rx="1.7" />)}
        <rect className="sc-win" x="-36" y="-56" width="3" height="6" rx="1.5" /><rect className="sc-win" x="15" y="-66" width="3" height="6" rx="1.5" />
      </g>
      <Tree x={420} s={0.8} /><Tree x={556} s={0.95} /><Tree x={578} s={0.7} />
      {/* Брюгге / Кольмар */}
      <House x={620} w={26} h={46} c="sc-b1" />
      <House x={647} w={24} h={56} c="sc-b2" />
      <House x={672} w={28} h={42} c="sc-b3" />
      <House x={701} w={24} h={52} c="sc-b1" />
      <Tree x={752} s={0.85} /><Tree x={775} s={0.65} />
    </g>
  );
}

function Wheel({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 47)`}>
      <circle r="8.6" fill="#1d2320" />
      <g className="sc-wheel">
        <circle r="5.2" fill="#c9cdca" />
        {[0, 60, 120, 180, 240, 300].map((a) => <circle key={a} cx={3.4 * Math.cos((a * Math.PI) / 180)} cy={3.4 * Math.sin((a * Math.PI) / 180)} r="0.8" fill="#1d2320" />)}
        <circle r="1.8" fill="#3a423e" />
      </g>
    </g>
  );
}

function Van() {
  return (
    <svg className="sc-van" viewBox="0 0 136 60" width="136" height="60">
      <ellipse cx="64" cy="56" rx="60" ry="3" fill="#000" opacity="0.22" />
      <path className="sc-beam" d="M121 35 L136 30 V52 L121 41Z" />
      <g className="sc-body">
        <path d="M5 46 V11 Q5 5 12 5 H74 Q84 5 91 12 L104 25 Q118 28 121 34 Q123 38 123 46 Q123 49 119 49 H8 Q5 49 5 46Z" fill="#fbfaf7" />
        <path d="M5 41 H123 V46 Q123 49 119 49 H8 Q5 49 5 46Z" fill="#59615d" />
        <path d="M10 11 H64 V25 H10Z" fill="#26302c" />
        <path d="M68 11 H75 Q81 11 86 16 L95 25 H68Z" fill="#26302c" />
        <path d="M27 11 V25 M45 11 V25" stroke="#fbfaf7" strokeWidth="1.6" />
        {/* пасажири */}
        <g fill="#f0c9a8"><circle cx="18" cy="19" r="3.3" /><circle cx="36" cy="19" r="3.3" /><circle cx="54" cy="19" r="3.3" /><circle cx="77" cy="18.5" r="3.3" /></g>
        <g><path d="M14.6 18.6 a3.5 3.5 0 0 1 6.8 0Z" fill="#7a3f22" /><path d="M32.6 18.6 a3.5 3.5 0 0 1 6.8 0Z" fill="#e0a83c" /><path d="M50.6 18.6 a3.5 3.5 0 0 1 6.8 0Z" fill="#3d2a20" /><path d="M73.6 18 a3.5 3.5 0 0 1 6.8 0Z" fill="#b84a26" /></g>
        <path d="M11 25 a7 5 0 0 1 14 0Z" fill="#3b7fc4" /><path d="M29 25 a7 5 0 0 1 14 0Z" fill="#b84a26" /><path d="M47 25 a7 5 0 0 1 14 0Z" fill="#2f7d5b" />
        <path d="M12 14 L20 11 H25 L13 24 H10 V17Z M49 11 H55 L44 24 H45Z" fill="#fff" opacity="0.12" />
        <path d="M66 8 V41 M99 27 V41" stroke="#d5d3cb" strokeWidth="1" fill="none" />
        <rect x="69" y="29.5" width="6" height="1.8" rx="0.9" fill="#59615d" />
        <rect x="95" y="21" width="4.5" height="7" rx="2" fill="#26302c" />
        <path d="M109 29.5 Q118 30.5 120 36 L111 35.5Z" fill="#ffe9a8" />
        <rect x="4" y="29" width="2.6" height="8" rx="1.2" fill="#c0392b" />
        <image href="brand/logo-on-light.png" x="40.5" y="27.5" width="24" height="11" preserveAspectRatio="xMidYMid meet" />
      </g>
      <path d="M17 49 a11 11 0 0 1 22 0Z M88 49 a11 11 0 0 1 22 0Z" fill="#1d2320" />
      <Wheel x={28} />
      <Wheel x={99} />
    </svg>
  );
}

export default function RoadScene() {
  const [muted, setM] = useState(isMuted);
  const [honk, setHonk] = useState(0);
  return (
    <div className="scene relative mb-2.5 h-[130px] overflow-hidden rounded-[20px]">
      <div className="sc-sun" />
      <svg className="sc-layer sc-l1" width="1600" height="130"><Far /><g transform="translate(800)"><Far /></g></svg>
      <svg className="sc-layer sc-l2" width="1600" height="130"><Mid /><g transform="translate(800)"><Mid /></g></svg>
      <div className="sc-road"><span /></div>
      <Van />
      <button
        type="button"
        aria-label="Посигналити"
        className="absolute bottom-0 left-1/2 z-10 -ml-20 h-[76px] w-[144px]"
        onClick={() => {
          haptic('medium');
          playSound('horn');
          setHonk((n) => n + 1);
        }}
      >
        {honk > 0 && <span key={honk} className="sc-honk">бі-біп!</span>}
      </button>
      <button
        type="button"
        aria-label={muted ? 'Увімкнути звук' : 'Вимкнути звук'}
        className="glass-chip absolute top-2 left-2 z-10 flex h-10 w-10 items-center justify-center rounded-full"
        onClick={() => {
          haptic('select');
          setMuted(!muted);
          setM(!muted);
        }}
      >
        {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
      </button>
    </div>
  );
}
