'use client';

import clsx from 'clsx';
import { RANK_DIVISIONS, type RankDivision, type RankTier } from '@life-portal/shared-types';
import achiever from '../../assets/ranks/achiever.webp';
import challenger from '../../assets/ranks/challenger.webp';
import elite from '../../assets/ranks/elite.webp';
import explorer from '../../assets/ranks/explorer.webp';
import initiate from '../../assets/ranks/initiate.webp';
import legendGlow from '../../assets/ranks/legend-glow.webp';
import legend from '../../assets/ranks/legend.webp';
import master from '../../assets/ranks/master.webp';
import veteran from '../../assets/ranks/veteran.webp';

/**
 * The strength-rank emblems (#13, redrawn in LP-532 as the owner chose them). Display only: nothing
 * about them is stored or scored. Our own 3D drawings (`tools/ranks`).
 *
 * Metals, then gemstones, each in one colour: iron, bronze, silver, gold, emerald, sapphire,
 * amethyst, diamond. Each has its own silhouette, so tiers differ without colour, and the glow
 * (part of the picture) grows with every tier. The division is the number of filled pips (III one,
 * II two, I three), with empty slots drawn as outlines so it reads in greyscale. The emblem is
 * decorative unless `label` is given: the rank is always also written as text.
 *
 * Motion: only Legend's glow turns, only where `animate` is set (a large, single emblem), and never
 * under `prefers-reduced-motion` (`motion-safe:`).
 */
const TIER_LOOK: Record<RankTier, { picture: { src: string }; pip: string }> = {
  Initiate: { picture: initiate, pip: '#787e8c' },
  Explorer: { picture: explorer, pip: '#c46832' },
  Challenger: { picture: challenger, pip: '#8c9ebc' },
  Achiever: { picture: achiever, pip: '#e09c14' },
  Veteran: { picture: veteran, pip: '#10aa5c' },
  Elite: { picture: elite, pip: '#2c68f0' },
  Master: { picture: master, pip: '#963ceb' },
  Legend: { picture: legend, pip: '#5aaaeb' },
};

/** The pictures hold their glow and spikes, so they are drawn larger than the emblem's own box. */
const PICTURE = 1.6;

export function RankEmblem({
  tier,
  division,
  size = 40,
  locked = false,
  muted = false,
  animate = false,
  label,
  className,
}: {
  tier: RankTier;
  division: RankDivision;
  /** Width in px; the height follows (the pips sit under the emblem). The glow reaches past both. */
  size?: number;
  /** Not reached: greyed, faded and marked with a lock. */
  locked?: boolean;
  /** Reached but not current (an inactive highest rank): greyed without the lock. */
  muted?: boolean;
  /** Turn Legend's glow, slowly, where motion is allowed. Only for one large emblem. */
  animate?: boolean;
  /** Makes the emblem an image with this name; without it the emblem is decorative. */
  label?: string;
  className?: string;
}) {
  const look = TIER_LOOK[tier];
  const filled = RANK_DIVISIONS.indexOf(division) + 1;
  const turning = animate && tier === 'Legend';
  const picture = 'pointer-events-none absolute max-w-none select-none';
  const place = { width: size * PICTURE, height: size * PICTURE, left: (size * (1 - PICTURE)) / 2, top: (size * (1 - PICTURE)) / 2 };
  return (
    <span
      className={clsx('relative block shrink-0 text-ink-faint', (locked || muted) && 'grayscale', locked ? 'opacity-50' : muted && 'opacity-60', className)}
      style={{ width: size, height: Math.round(size * 1.25) }}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      data-tier={tier}
      data-division={division}
    >
      {tier === 'Legend' && (
        <img
          src={legendGlow.src}
          alt=""
          draggable={false}
          style={place}
          className={clsx(picture, turning && 'motion-safe:animate-[spin_30s_linear_infinite]')}
          data-testid={turning ? 'legend-glow' : undefined}
        />
      )}
      <img src={look.picture.src} alt="" draggable={false} style={place} className={picture} />
      <svg viewBox="0 0 64 80" className="absolute inset-0 h-full w-full overflow-visible">
        {[0, 1, 2].map((k) => {
          const x = 22 + k * 10;
          const on = k < filled;
          return (
            <path
              key={k}
              d={`M${x} 70L${x + 4} 74L${x} 78L${x - 4} 74Z`}
              fill={on && !locked ? look.pip : 'none'}
              stroke={on && !locked ? look.pip : 'currentColor'}
              strokeWidth={1.4}
              opacity={on && !locked ? 1 : 0.5}
              data-pip={on ? 'on' : 'off'}
            />
          );
        })}
        {locked && (
          <g transform="translate(44 40)">
            <circle cx="8" cy="8" r="9" fill="#334155" stroke="#fff" strokeWidth={1.5} />
            <rect x="4" y="7" width="8" height="6" rx="1" fill="#fff" />
            <path d="M5.5 7V5.5a2.5 2.5 0 0 1 5 0V7" fill="none" stroke="#fff" strokeWidth={1.6} />
          </g>
        )}
      </svg>
    </span>
  );
}
