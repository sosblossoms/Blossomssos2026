'use client';

import { useId, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { RotateCcw, Send } from 'lucide-react';

interface SealedLetterStageProps {
  confirmation: {
    id: string;
    recipientEmail: string;
    senderName: string;
    theme: string;
  };
  onWriteAnother: () => void;
}

/* Scene geometry (SVG user units, viewBox 0 0 360 340; the scene sits 30 units down for headroom). */
const SLOT_Y = 131; // the line the letter disappears through
const BOX_X = 180;

/* Envelope flight: float in, hover over the slot, then drop through it. */
const DROP_DURATION = 2.4;
const DROP_TIMES = [0, 0.32, 0.45, 0.66, 1];
const SEAL_DELAY = 0.9;
const SLOT_OPEN_DELAY = DROP_DURATION * 0.64;
const LANDED = DROP_DURATION + 0.05;

const PETALS = [
  { id: 1, x: -58, y: -46, rotate: -40, fill: '#F3B6C6' },
  { id: 2, x: 62, y: -40, rotate: 35, fill: '#9F91CC' },
  { id: 3, x: -34, y: -70, rotate: -15, fill: '#9F91CC' },
  { id: 4, x: 38, y: -72, rotate: 20, fill: '#F3B6C6' },
  { id: 5, x: -80, y: -12, rotate: -70, fill: '#F3B6C6' },
  { id: 6, x: 82, y: -8, rotate: 64, fill: '#9F91CC' },
] as const;

function formatPostDate(date: Date) {
  return date
    .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    .toUpperCase();
}

/**
 * Confirmation ceremony: the sealed note floats in, takes its 2027 wax seal,
 * lines up with the Blossoms post box and drops through the slot. The flap
 * snaps shut, the box settles, and the day's postmark is stamped beside it.
 */
export function SealedLetterStage({ confirmation, onWriteAnother }: SealedLetterStageProps) {
  const reduce = useReducedMotion() ?? false;
  const [replayKey, setReplayKey] = useState(0);
  const uid = useId().replace(/:/g, '');
  const postDate = useMemo(() => formatPostDate(new Date()), []);

  const ids = {
    clip: `slot-clip-${uid}`,
    body: `box-body-${uid}`,
    dome: `box-dome-${uid}`,
    glow: `box-glow-${uid}`,
  };

  return (
    <div
      key={replayKey}
      role="status"
      aria-live="polite"
      className="flex flex-col items-center text-center"
    >
      <p className="sr-only">
        Your note has been posted and will be delivered on 1 January 2027 at 00:00 IST.
      </p>

      {/* Street scene */}
      <div className="relative w-full overflow-hidden rounded-2xl border border-[#3D246C]/15 bg-gradient-to-b from-[#FFDBC3]/70 via-[#FFDBC3]/40 to-[#FFFCF5]">
        <svg
          viewBox="0 0 360 340"
          className="mx-auto block h-auto w-full max-w-[380px]"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={ids.body} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#2A1750" />
              <stop offset="0.3" stopColor="#5C4B99" />
              <stop offset="0.55" stopColor="#3D246C" />
              <stop offset="1" stopColor="#24133F" />
            </linearGradient>
            <linearGradient id={ids.dome} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#2A1750" />
              <stop offset="0.32" stopColor="#6A58A8" />
              <stop offset="0.6" stopColor="#3D246C" />
              <stop offset="1" stopColor="#24133F" />
            </linearGradient>
            <radialGradient id={ids.glow}>
              <stop offset="0" stopColor="#FFFCF5" stopOpacity="0.95" />
              <stop offset="1" stopColor="#FFFCF5" stopOpacity="0" />
            </radialGradient>
            <clipPath id={ids.clip}>
              <rect x="0" y="-40" width="360" height={SLOT_Y + 40} />
            </clipPath>
          </defs>

          <g transform="translate(0 30)">

          {/* Soft light behind the box, pavement */}
          <circle cx={BOX_X} cy="150" r="140" fill={`url(#${ids.glow})`} />
          <line
            x1="24"
            y1="296"
            x2="336"
            y2="296"
            stroke="#3D246C"
            strokeOpacity="0.18"
            strokeWidth="1.5"
            strokeDasharray="2 6"
            strokeLinecap="round"
          />
          <ellipse cx={BOX_X} cy="296" rx="84" ry="7" fill="#3D246C" opacity="0.16" />

          {/* Post box (settles with a small thunk once the letter lands) */}
          <motion.g
            initial={{ y: 0 }}
            animate={reduce ? { y: 0 } : { y: [0, 0, 2.5, -0.5, 0] }}
            transition={
              reduce
                ? { duration: 0 }
                : { duration: 0.42, delay: LANDED, times: [0, 0.01, 0.35, 0.7, 1] }
            }
          >
            {/* Plinth */}
            <rect x="110" y="278" width="140" height="16" rx="4" fill="#24133F" />
            <rect x="116" y="272" width="128" height="10" rx="3" fill="#2E1A55" />

            {/* Body */}
            <rect x="118" y="98" width="124" height="178" fill={`url(#${ids.body})`} />

            {/* Dome cap, rim and finial */}
            <path
              d="M114 102 C114 66 140 50 180 50 C220 50 246 66 246 102 Z"
              fill={`url(#${ids.dome})`}
            />
            <rect x="110" y="98" width="140" height="11" rx="3.5" fill="#24133F" />
            <rect x="112" y="99" width="136" height="2" rx="1" fill="#9F91CC" opacity="0.45" />
            <ellipse cx={BOX_X} cy="50" rx="13" ry="5" fill="#24133F" />
            <circle cx={BOX_X} cy="44" r="5.5" fill="#5C4B99" stroke="#24133F" strokeWidth="2" />
            <path
              d="M138 74 C150 62 164 58 176 57"
              stroke="#FFFCF5"
              strokeOpacity="0.35"
              strokeWidth="3"
              strokeLinecap="round"
              fill="none"
            />

            {/* Slot hood */}
            <rect x="128" y="118" width="104" height="22" rx="6" fill="#24133F" />
            <rect x="134" y={SLOT_Y - 3} width="92" height="6" rx="3" fill="#0F0620" />

            {/* Collection plate */}
            <rect x="140" y="152" width="80" height="50" rx="5" fill="#FFFCF5" />
            <rect
              x="143.5"
              y="155.5"
              width="73"
              height="43"
              rx="3"
              fill="none"
              stroke="#5C4B99"
              strokeOpacity="0.45"
            />
            <text
              x={BOX_X}
              y="168"
              textAnchor="middle"
              fill="#5C4B99"
              fontSize="7"
              fontWeight="700"
              letterSpacing="1.4"
              style={{ fontFamily: 'var(--font-space), monospace' }}
            >
              COLLECTION
            </text>
            <text
              x={BOX_X}
              y="182"
              textAnchor="middle"
              fill="#3D246C"
              fontSize="12"
              fontWeight="800"
              style={{ fontFamily: 'var(--font-orbitron), sans-serif' }}
            >
              01 JAN
            </text>
            <text
              x={BOX_X}
              y="194"
              textAnchor="middle"
              fill="#3D246C"
              fontSize="7"
              fontWeight="700"
              letterSpacing="0.8"
              style={{ fontFamily: 'var(--font-space), monospace' }}
            >
              2027 · 00:00 IST
            </text>

            {/* Door with blossom crest */}
            <rect
              x="136"
              y="214"
              width="88"
              height="52"
              rx="5"
              fill="none"
              stroke="#FFFCF5"
              strokeOpacity="0.16"
              strokeWidth="1.5"
            />
            <g transform={`translate(${BOX_X} 240)`}>
              {[0, 72, 144, 216, 288].map((deg) => (
                <ellipse
                  key={deg}
                  cx="0"
                  cy="-7"
                  rx="4.6"
                  ry="7"
                  fill="#FFDBC3"
                  opacity="0.9"
                  transform={`rotate(${deg})`}
                />
              ))}
              <circle r="3" fill="#5C4B99" />
            </g>
            <circle cx="216" cy="240" r="2.2" fill="#FFFCF5" opacity="0.3" />
          </motion.g>

          {/* Slot flap: pushed in while the letter passes, then snaps shut */}
          <motion.rect
            x="134"
            y={SLOT_Y - 4}
            width="92"
            height="7"
            rx="3"
            fill="#3D246C"
            stroke="#5C4B99"
            strokeWidth="1"
            style={{ transformBox: 'fill-box', originY: 0 }}
            initial={{ scaleY: 1 }}
            animate={reduce ? { scaleY: 0.2 } : { scaleY: [1, 0.2, 0.2, 1] }}
            transition={
              reduce
                ? { duration: 0 }
                : {
                    duration: LANDED - SLOT_OPEN_DELAY + 0.25,
                    delay: SLOT_OPEN_DELAY,
                    times: [0, 0.12, 0.78, 1],
                    ease: 'easeOut',
                  }
            }
          />

          {/* Envelope, clipped at the slot line so it vanishes into the box */}
          <g clipPath={`url(#${ids.clip})`}>
            <motion.g
              style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
              initial={
                reduce
                  ? { x: BOX_X, y: 112, rotate: 0, opacity: 1 }
                  : { x: 300, y: -24, rotate: 18, opacity: 0 }
              }
              animate={
                reduce
                  ? { x: BOX_X, y: 112, rotate: 0, opacity: 1 }
                  : {
                      x: [300, 188, BOX_X, BOX_X, BOX_X],
                      y: [-24, 30, 38, 38, 170],
                      rotate: [18, -7, 0, 0, 0],
                      opacity: [0, 1, 1, 1, 1],
                    }
              }
              transition={
                reduce
                  ? { duration: 0 }
                  : {
                      duration: DROP_DURATION,
                      times: DROP_TIMES,
                      ease: ['easeOut', 'easeInOut', 'linear', [0.55, 0, 0.85, 0.35]],
                    }
              }
            >
              <g filter="drop-shadow(0 6px 8px rgba(61,36,108,0.28))">
                <rect
                  x="-44"
                  y="-29"
                  width="88"
                  height="58"
                  rx="5"
                  fill="#FFFCF5"
                  stroke="#3D246C"
                  strokeWidth="2"
                />
                <path
                  d="M-42 27 L-9 3 M42 27 L9 3"
                  stroke="#9F91CC"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
                <path
                  d="M-43 -28 L0 7 L43 -28 Z"
                  fill="#FFDBC3"
                  stroke="#3D246C"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
                {/* Wax seal */}
                <motion.g
                  style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                  initial={reduce ? { scale: 1, opacity: 1 } : { scale: 2.4, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={
                    reduce
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 360, damping: 16, delay: SEAL_DELAY }
                  }
                >
                  <path
                    d="M0 -4 C6 -5 12 1 11 7 C12 13 6 18 0 17 C-6 18 -12 13 -11 7 C-12 1 -6 -5 0 -4 Z"
                    fill="#5C4B99"
                    stroke="#3D246C"
                    strokeWidth="1.5"
                  />
                  <circle cx="0" cy="6.5" r="7.5" fill="none" stroke="#FFDBC3" strokeWidth="0.8" strokeDasharray="1.6 1.6" />
                  <text
                    x="0"
                    y="8.8"
                    textAnchor="middle"
                    fill="#FFFCF5"
                    fontSize="5.6"
                    fontWeight="800"
                    style={{ fontFamily: 'var(--font-orbitron), sans-serif' }}
                  >
                    2027
                  </text>
                </motion.g>
              </g>
            </motion.g>
          </g>

          {/* Petals puffing out of the slot as the letter lands */}
          {!reduce &&
            PETALS.map((p) => (
              <motion.path
                key={p.id}
                d="M0 -6 C3 -3 5 1 0 6 C-5 1 -3 -3 0 -6 Z"
                fill={p.fill}
                initial={{ x: BOX_X, y: SLOT_Y - 2, scale: 0, opacity: 0, rotate: 0 }}
                animate={{
                  x: BOX_X + p.x,
                  y: SLOT_Y - 2 + p.y,
                  scale: [0, 1.6, 1],
                  opacity: [0, 1, 0],
                  rotate: p.rotate,
                }}
                transition={{ duration: 1.2, delay: LANDED - 0.05, ease: 'easeOut' }}
              />
            ))}

          {/* Postmark stamped beside the box */}
          <motion.g
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
            initial={reduce ? { opacity: 0.9, scale: 1 } : { opacity: 0, scale: 1.7 }}
            animate={{ opacity: 0.9, scale: 1 }}
            transition={
              reduce
                ? { duration: 0 }
                : { duration: 0.28, delay: LANDED + 0.35, ease: [0.16, 1, 0.3, 1] }
            }
          >
            <g transform="translate(296 214) rotate(-12)">
              <circle r="37" fill="none" stroke="#5C4B99" strokeWidth="2" />
              <circle r="31" fill="none" stroke="#5C4B99" strokeWidth="1" />
              <text
                y="-11"
                textAnchor="middle"
                fill="#5C4B99"
                fontSize="6.2"
                fontWeight="700"
                letterSpacing="1"
                style={{ fontFamily: 'var(--font-space), monospace' }}
              >
                POSTED
              </text>
              <text
                y="3"
                textAnchor="middle"
                fill="#3D246C"
                fontSize="7.6"
                fontWeight="800"
                style={{ fontFamily: 'var(--font-space), monospace' }}
              >
                {postDate}
              </text>
              <text
                y="15"
                textAnchor="middle"
                fill="#5C4B99"
                fontSize="5"
                fontWeight="700"
                letterSpacing="0.5"
                style={{ fontFamily: 'var(--font-space), monospace' }}
              >
                BLOSSOMS · SOS
              </text>
            </g>
          </motion.g>
          </g>
        </svg>
      </div>

      {/* Confirmation copy */}
      <motion.div
        initial={reduce ? { opacity: 1 } : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: reduce ? 0 : LANDED + 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="mt-7 w-full max-w-lg"
      >
        <h3 className="font-angular text-2xl sm:text-3xl font-extrabold text-[#3D246C] tracking-tight text-balance">
          Posted. See you in 2027.
        </h3>
        <p className="mt-3 font-body text-sm sm:text-base text-[#3D246C]/90 leading-relaxed text-pretty">
          Thank you, <strong className="font-semibold text-[#3D246C]">{confirmation.senderName}</strong>.
          Your <strong className="font-semibold text-[#4C3C82]">{confirmation.theme}</strong> note is
          in the post box and will arrive at{' '}
          <strong className="font-semibold text-[#3D246C] break-all">{confirmation.recipientEmail}</strong>{' '}
          the moment the clock strikes midnight on New Year&rsquo;s Day.
        </p>

        {/* Postal receipt */}
        <dl className="mt-6 overflow-hidden rounded-xl border border-dashed border-[#3D246C]/30 bg-[#FFFFFF] text-left font-tech text-xs sm:text-sm">
          <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
            <dt className="text-[#4C3C82]">Delivers</dt>
            <dd className="font-bold text-[#3D246C] tabular-nums">1 Jan 2027, 00:00 IST</dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 border-t border-dashed border-[#3D246C]/20 px-4 py-2.5">
            <dt className="text-[#4C3C82]">Status</dt>
            <dd className="inline-flex items-center gap-2 font-bold text-[#3D246C]">
              <span className="h-2 w-2 rounded-full bg-[#5C4B99]" aria-hidden="true" />
              Waiting for collection
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 border-t border-dashed border-[#3D246C]/20 px-4 py-2.5">
            <dt className="shrink-0 text-[#4C3C82]">Reference</dt>
            <dd className="min-w-0 truncate font-bold text-[#3D246C] tabular-nums" title={confirmation.id}>
              {confirmation.id}
            </dd>
          </div>
        </dl>
      </motion.div>

      {/* Actions */}
      <div className="mt-6 pt-5 border-t border-[#3D246C]/15 w-full flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setReplayKey((k) => k + 1)}
          className="min-h-[44px] px-4 py-2 rounded-xl border border-[#3D246C]/20 bg-[#FFFFFF] hover:bg-[#FFDBC3]/35 text-[#3D246C] font-tech text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C4B99]"
        >
          <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Watch it post again</span>
        </button>

        <button
          type="button"
          onClick={onWriteAnother}
          className="clay-btn-primary bg-[#5C4B99] hover:bg-[#4C3C82] text-white font-tech min-h-[44px] px-6 py-2.5 rounded-xl font-bold text-xs sm:text-sm inline-flex items-center gap-2 shadow-md transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3D246C]"
        >
          <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Write Another Note</span>
        </button>
      </div>
    </div>
  );
}
