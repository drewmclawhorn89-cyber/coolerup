/**
 * The land the stage stands in.
 *
 * The stage used to float on a plain black gradient. This draws the actual
 * place around it: a night sky with stars and a moon, aurora, snowy mountains,
 * a village with lit windows, pine trees, a frozen lake and the stage itself
 * standing on the snow with its truss, curtain, speakers and spotlights.
 *
 * Everything is one SVG with `preserveAspectRatio="xMidYMax slice"`, so it
 * fills any screen without stretching and always keeps the ground at the
 * bottom. Falling snow is a separate DOM layer because it animates on the
 * compositor and the SVG can stay static.
 *
 * Deterministic pseudo-randomness (see `rand`) keeps the stars, trees and
 * village identical between server and client, so there is no hydration
 * mismatch and no layout shift on first paint.
 */

/** Tiny deterministic LCG. Same seed -> same scene, on server and client. */
function rand(seed: number): () => number {
  let state = seed % 2147483647;
  if (state <= 0) state += 2147483646;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

const STARS = (() => {
  const next = rand(20261225);
  return Array.from({ length: 90 }, () => ({
    x: next() * 1200,
    y: next() * 430,
    r: 0.6 + next() * 1.5,
    o: 0.25 + next() * 0.7,
    d: next() * 4,
  }));
})();

const FLAKES = (() => {
  const next = rand(1225);
  return Array.from({ length: 46 }, () => ({
    left: next() * 100,
    size: 2 + next() * 4,
    delay: next() * -14,
    duration: 9 + next() * 11,
    drift: -30 + next() * 60,
    o: 0.35 + next() * 0.5,
  }));
})();

/** A pine tree with snow on its branches. */
function Pine({ x, y, h, o = 1 }: { x: number; y: number; h: number; o?: number }) {
  const w = h * 0.46;
  return (
    <g transform={`translate(${x} ${y})`} opacity={o}>
      <rect x={-h * 0.035} y={-h * 0.16} width={h * 0.07} height={h * 0.18} fill="#2a1a12" />
      {[0, 1, 2].map((tier) => {
        const ty = -h * (0.16 + tier * 0.26);
        const tw = w * (1 - tier * 0.24);
        const th = h * 0.42;
        return (
          <g key={tier}>
            <path d={`M0 ${ty - th} L${tw} ${ty} L${-tw} ${ty} Z`} fill="#0e3b2e" />
            <path
              d={`M0 ${ty - th} L${tw * 0.62} ${ty - th * 0.3} L${tw} ${ty} L${-tw} ${ty} L${-tw * 0.62} ${ty - th * 0.3} Z`}
              fill="#14503c"
            />
            <path
              d={`M0 ${ty - th} L${tw * 0.5} ${ty - th * 0.42} L${-tw * 0.5} ${ty - th * 0.42} Z`}
              fill="#e8f4ff"
              opacity={0.85}
            />
          </g>
        );
      })}
    </g>
  );
}

/** A little house with warm windows and a snow-covered roof. */
function House({ x, y, w, h, roof }: { x: number; y: number; w: number; h: number; roof: string }) {
  const rw = w * 0.62;
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x={0} y={-h} width={w} height={h} fill="#2b1d18" />
      <rect x={0} y={-h} width={w} height={h} fill="url(#houseShade)" />
      <path d={`M${-w * 0.12} ${-h} L${w / 2} ${-h - rw} L${w * 1.12} ${-h} Z`} fill={roof} />
      <path
        d={`M${-w * 0.12} ${-h} L${w / 2} ${-h - rw} L${w * 1.12} ${-h} L${w * 0.86} ${-h} L${w / 2} ${-h - rw * 0.55} L${w * 0.14} ${-h} Z`}
        fill="#eaf6ff"
        opacity={0.9}
      />
      <rect x={w * 0.16} y={-h * 0.66} width={w * 0.22} height={h * 0.26} fill="#ffd27a" />
      <rect x={w * 0.58} y={-h * 0.66} width={w * 0.22} height={h * 0.26} fill="#ffbe4d" />
      <rect x={w * 0.16} y={-h * 0.66} width={w * 0.22} height={h * 0.26} fill="url(#windowGlow)" />
      <rect x={w * 0.58} y={-h * 0.66} width={w * 0.22} height={h * 0.26} fill="url(#windowGlow)" />
      <rect x={w * 0.4} y={-h * 0.3} width={w * 0.2} height={h * 0.3} fill="#1a110d" />
    </g>
  );
}

export function StageLand({ live }: { live: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <svg
        viewBox="0 0 1200 800"
        preserveAspectRatio="xMidYMax slice"
        className="absolute inset-0 h-full w-full"
      >
        <defs>
          <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#05070f" />
            <stop offset="42%" stopColor="#0d1a33" />
            <stop offset="72%" stopColor="#1b3358" />
            <stop offset="100%" stopColor="#2a4a72" />
          </linearGradient>
          <radialGradient id="moonGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fff8e1" stopOpacity="0.85" />
            <stop offset="45%" stopColor="#dbeafe" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#93c5fd" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="auroraA" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#34d399" stopOpacity="0" />
            <stop offset="45%" stopColor="#34d399" stopOpacity="0.3" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="auroraB" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#a78bfa" stopOpacity="0" />
            <stop offset="55%" stopColor="#a78bfa" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#60a5fa" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="farRange" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#9fc4e8" />
            <stop offset="55%" stopColor="#5c86b4" />
            <stop offset="100%" stopColor="#33557d" />
          </linearGradient>
          <linearGradient id="nearRange" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#e9f4ff" />
            <stop offset="60%" stopColor="#b9d4ec" />
            <stop offset="100%" stopColor="#8fb3d1" />
          </linearGradient>
          <linearGradient id="snowGround" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f4fbff" />
            <stop offset="35%" stopColor="#dbeaf8" />
            <stop offset="100%" stopColor="#a9c6de" />
          </linearGradient>
          <linearGradient id="ice" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#bfe3f7" />
            <stop offset="100%" stopColor="#7fb0d4" />
          </linearGradient>
          <linearGradient id="curtain" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#5c0d12" />
            <stop offset="22%" stopColor="#a51a24" />
            <stop offset="50%" stopColor="#7c1219" />
            <stop offset="78%" stopColor="#a51a24" />
            <stop offset="100%" stopColor="#5c0d12" />
          </linearGradient>
          <linearGradient id="deck" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3b2a20" />
            <stop offset="100%" stopColor="#1b120d" />
          </linearGradient>
          <linearGradient id="beam" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#fff7d6" stopOpacity="0.5" />
            <stop offset="100%" stopColor="#fde68a" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="houseShade" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#000" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#000" stopOpacity="0" />
          </linearGradient>
          <radialGradient id="windowGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fff3c4" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="stagePool" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fff2c9" stopOpacity={live ? 0.5 : 0.22} />
            <stop offset="60%" stopColor="#fcd34d" stopOpacity={live ? 0.16 : 0.06} />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
          </radialGradient>
          <filter id="soft" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="18" />
          </filter>
          <filter id="softer" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
        </defs>

        {/* Sky */}
        <rect width="1200" height="800" fill="url(#sky)" />

        {/* Stars */}
        {STARS.map((s, i) => (
          <circle
            key={i}
            cx={s.x}
            cy={s.y}
            r={s.r}
            fill="#ffffff"
            opacity={s.o}
            className="stage-land-twinkle"
            style={{ animationDelay: `${s.d}s` }}
          />
        ))}

        {/* Moon */}
        <circle cx="985" cy="112" r="120" fill="url(#moonGlow)" />
        <circle cx="985" cy="112" r="42" fill="#fdf6e3" />
        <circle cx="1000" cy="102" r="7" fill="#e8dfc6" opacity="0.55" />
        <circle cx="972" cy="126" r="5" fill="#e8dfc6" opacity="0.45" />
        <circle cx="994" cy="130" r="3.5" fill="#e8dfc6" opacity="0.4" />

        {/* Aurora */}
        <g filter="url(#soft)" opacity={live ? 0.95 : 0.6}>
          <path
            d="M-80 300 C 200 150, 520 330, 780 180 C 960 80, 1140 220, 1300 150 L1300 40 L-80 40 Z"
            fill="url(#auroraA)"
          />
          <path
            d="M-80 250 C 260 340, 560 140, 860 280 C 1020 356, 1160 240, 1300 300 L1300 120 L-80 120 Z"
            fill="url(#auroraB)"
          />
        </g>

        {/* Far mountains */}
        <path
          d="M0 470 L120 372 L200 428 L300 322 L392 420 L470 366 L560 452 L660 340 L760 438 L860 372 L960 448 L1060 380 L1140 442 L1200 402 L1200 560 L0 560 Z"
          fill="url(#farRange)"
        />
        <path
          d="M300 322 L344 372 L300 396 L262 366 Z M660 340 L706 392 L660 414 L618 386 Z M1060 380 L1102 424 L1060 444 L1022 418 Z"
          fill="#eaf5ff"
          opacity="0.9"
        />

        {/* Near hills */}
        <path
          d="M0 540 C 140 470, 300 500, 430 528 C 560 556, 660 500, 800 520 C 930 538, 1060 494, 1200 528 L1200 640 L0 640 Z"
          fill="url(#nearRange)"
        />

        {/* Village */}
        <g opacity="0.96">
          <House x={92} y={560} w={62} h={44} roof="#7f1d1d" />
          <House x={168} y={572} w={48} h={34} roof="#14532d" />
          <House x={232} y={558} w={70} h={50} roof="#7f1d1d" />
          <House x={318} y={574} w={44} h={30} roof="#1e3a8a" />
          <House x={858} y={560} w={66} h={46} roof="#14532d" />
          <House x={940} y={572} w={50} h={34} roof="#7f1d1d" />
          <House x={1006} y={556} w={74} h={52} roof="#1e3a8a" />
          <House x={1096} y={574} w={46} h={32} roof="#7f1d1d" />
        </g>

        {/* Trees behind the stage */}
        <Pine x={64} y={640} h={150} />
        <Pine x={150} y={648} h={104} o={0.9} />
        <Pine x={1040} y={644} h={140} />
        <Pine x={1128} y={652} h={98} o={0.9} />
        <Pine x={286} y={650} h={86} o={0.85} />
        <Pine x={912} y={652} h={80} o={0.85} />

        {/* Frozen lake */}
        <ellipse cx="600" cy="700" rx="330" ry="46" fill="url(#ice)" opacity="0.5" />

        {/* Snow ground */}
        <path
          d="M0 636 C 220 610, 420 646, 600 640 C 790 634, 980 604, 1200 634 L1200 820 L0 820 Z"
          fill="url(#snowGround)"
        />
        <path
          d="M0 636 C 220 610, 420 646, 600 640 C 790 634, 980 604, 1200 634 L1200 660 C 980 630, 790 660, 600 666 C 420 672, 220 636, 0 662 Z"
          fill="#ffffff"
          opacity="0.55"
        />

        {/* Spotlight pool on the snow */}
        <ellipse cx="600" cy="678" rx="290" ry="70" fill="url(#stagePool)" />

        {/* ---------------------------- The stage ---------------------------- */}
        <g>
          {/* Light beams from the truss */}
          <g opacity={live ? 0.95 : 0.5}>
            <path d="M392 268 L262 690 L470 690 Z" fill="url(#beam)" />
            <path d="M808 268 L730 690 L938 690 Z" fill="url(#beam)" />
          </g>

          {/* Canopy over the truss */}
          <path d="M330 250 L600 214 L870 250 L870 262 L600 228 L330 262 Z" fill="#0f1720" />
          <path
            d="M330 250 L600 214 L870 250 L870 254 L600 220 L330 254 Z"
            fill="#eaf6ff"
            opacity="0.8"
          />

          {/* Back wall behind the curtain */}
          <rect x="340" y="262" width="520" height="338" fill="#0a0f16" />

          {/* Side wings */}
          <rect x="340" y="262" width="96" height="338" fill="#4a0a0f" />
          <rect x="764" y="262" width="96" height="338" fill="#4a0a0f" />

          {/* Curtain */}
          <rect x="436" y="278" width="328" height="322" fill="url(#curtain)" />
          {Array.from({ length: 9 }).map((_, i) => (
            <rect
              key={i}
              x={436 + i * 36}
              y="278"
              width="11"
              height="322"
              fill="#000"
              opacity="0.15"
            />
          ))}
          <rect x="436" y="278" width="328" height="322" fill="url(#houseShade)" opacity="0.45" />

          {/* Curtain valance */}
          <path d="M430 278 Q 600 318 770 278 L770 292 Q 600 336 430 292 Z" fill="#8f1620" />
          <path d="M430 278 Q 600 318 770 278 L770 284 Q 600 324 430 284 Z" fill="#c0222f" />

          {/* Truss legs and top beam */}
          <g stroke="#8b98a8" strokeWidth="7" strokeLinecap="round">
            <line x1="352" y1="252" x2="352" y2="600" />
            <line x1="848" y1="252" x2="848" y2="600" />
            <line x1="352" y1="252" x2="848" y2="252" />
          </g>
          <g stroke="#9aa7b6" strokeWidth="2.5" opacity="0.85">
            {Array.from({ length: 9 }).map((_, i) => (
              <line key={`v${i}`} x1="352" y1={252 + i * 39} x2="352" y2={252 + i * 39 + 39} />
            ))}
            {Array.from({ length: 9 }).map((_, i) => (
              <line key={`w${i}`} x1="848" y1={252 + i * 39} x2="848" y2={252 + i * 39 + 39} />
            ))}
          </g>

          {/* String lights across the truss */}
          {Array.from({ length: 17 }).map((_, i) => {
            const t = i / 16;
            const x = 352 + t * 496;
            const y = 252 + Math.sin(t * Math.PI) * 16;
            const color = ["#ef4444", "#22c55e", "#facc15", "#38bdf8"][i % 4];
            return (
              <g key={`l${i}`}>
                <circle
                  cx={x}
                  cy={y + 10}
                  r="10"
                  fill={color}
                  opacity="0.28"
                  filter="url(#softer)"
                />
                <circle
                  cx={x}
                  cy={y + 10}
                  r="3.6"
                  fill={color}
                  className="stage-land-blink"
                  style={{ animationDelay: `${(i % 6) * 220}ms` }}
                />
              </g>
            );
          })}

          {/* Speaker stacks on the ground either side */}
          {[262, 878].map((x) => (
            <g key={x}>
              <rect x={x} y="486" width="56" height="126" rx="4" fill="#12161c" />
              <rect x={x + 6} y="494" width="44" height="44" rx="3" fill="#1f2630" />
              <rect x={x + 6} y="544" width="44" height="44" rx="3" fill="#1f2630" />
              <circle cx={x + 28} cy="516" r="14" fill="#2b3440" />
              <circle cx={x + 28} cy="566" r="11" fill="#2b3440" />
              <circle cx={x + 28} cy="516" r="5" fill="#111820" />
              <circle cx={x + 28} cy="566" r="4" fill="#111820" />
              <rect x={x} y="486" width="56" height="5" fill="#eaf6ff" opacity="0.75" />
            </g>
          ))}

          {/* Stage floor in perspective */}
          <path d="M330 600 L870 600 L936 664 L264 664 Z" fill="url(#deck)" />
          <path d="M330 600 L870 600 L872 606 L328 606 Z" fill="#c0222f" opacity="0.9" />

          {/* Front skirt */}
          <path d="M264 664 L936 664 L936 688 L264 688 Z" fill="#7f1d1d" />
          <path d="M264 664 L936 664 L936 672 L264 672 Z" fill="#eaf6ff" opacity="0.8" />

          {/* Snow piled along the front edge */}
          <path
            d="M264 686 C 340 676, 420 692, 500 684 C 580 676, 660 692, 740 684 C 820 676, 890 692, 936 684 L936 694 L264 694 Z"
            fill="#ffffff"
            opacity="0.92"
          />

          {/* Monitor wedges on the deck */}
          {[430, 726].map((x) => (
            <g key={`m${x}`}>
              <path d={`M${x} 600 L${x + 46} 600 L${x + 39} 578 L${x + 7} 578 Z`} fill="#1b222b" />
              <path
                d={`M${x + 9} 582 L${x + 37} 582 L${x + 35} 595 L${x + 11} 595 Z`}
                fill="#2b3440"
              />
            </g>
          ))}
        </g>

        {/* Trees in front, framing the land */}
        <Pine x={44} y={720} h={200} />
        <Pine x={1160} y={716} h={190} />
        <Pine x={196} y={700} h={120} o={0.9} />
        <Pine x={1010} y={704} h={126} o={0.9} />

        {/* Ground haze so the stage sits in the land, not on top of it */}
        <rect x="0" y="700" width="1200" height="120" fill="url(#snowGround)" opacity="0.35" />
      </svg>

      {/* Falling snow */}
      <div className="absolute inset-0">
        {FLAKES.map((f, i) => (
          <span
            key={i}
            className="stage-land-snow absolute top-0 rounded-full bg-white"
            style={{
              left: `${f.left}%`,
              width: f.size,
              height: f.size,
              opacity: f.o,
              animationDelay: `${f.delay}s`,
              animationDuration: `${f.duration}s`,
              ["--drift" as string]: `${f.drift}px`,
            }}
          />
        ))}
      </div>

      {/* Vignette so the UI on top stays readable */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_45%,transparent_35%,rgba(0,0,0,0.55)_100%)]" />
    </div>
  );
}
