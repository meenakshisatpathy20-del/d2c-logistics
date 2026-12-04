"use client";

import { motion } from "motion/react";

/** Stops on the road, left to right. */
const STOPS = [
  { x: 40, label: "Vendor", icon: "🏬" },
  { x: 175, label: "Pickup", icon: "📦" },
  { x: 310, label: "Hub", icon: "🏭" },
  { x: 445, label: "Out for delivery", icon: "🛵" },
  { x: 560, label: "Doorstep", icon: "🏠" },
];

/** What an agent does at each stretch of the journey, shown as the parcel passes. */
const AGENTS = [
  { x: 100, text: "Payment: money is ours ✓", tone: "#1F4FD1", at: 0.06 },
  { x: 205, text: "Proof: “closed” rejected", tone: "#149A4E", at: 0.26 },
  { x: 335, text: "Chaser: by 4 pm, held", tone: "#F2547D", at: 0.48 },
  { x: 470, text: "Triage: new date filed", tone: "#6D4AFF", at: 0.7 },
];

const LOOP = 10; // seconds for one full journey

/**
 * A parcel's trip from the vendor to the customer's door, with the D2C Logistics
 * agents stepping in where shipments usually get stuck. Pure animation: no
 * video model, so it runs instantly everywhere.
 */
export function ParcelJourney({ dark = false }: { dark?: boolean }) {
  const ink = dark ? "#FFFFFF" : "#13203F";
  const soft = dark ? "rgba(255,255,255,0.7)" : "#66728F";
  const xs = STOPS.map((s) => s.x - 18);
  return (
    <svg viewBox="0 0 600 190" className="h-auto w-full" role="img" aria-label="A parcel travels from the vendor to the doorstep while the AI agents handle each problem on the way">
      <defs>
        <linearGradient id="pj-road" x1="0" x2="1">
          <stop offset="0" stopColor="#1F4FD1" />
          <stop offset="0.5" stopColor="#F2547D" />
          <stop offset="1" stopColor="#149A4E" />
        </linearGradient>
      </defs>
      {/* the road */}
      <path d="M30 128 C 150 108, 230 148, 330 126 S 520 110, 575 126" fill="none" stroke={dark ? "rgba(255,255,255,0.18)" : "#E3E9F6"} strokeWidth="14" strokeLinecap="round" />
      <motion.path
        d="M30 128 C 150 108, 230 148, 330 126 S 520 110, 575 126"
        fill="none"
        stroke="url(#pj-road)"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray="8 10"
        animate={{ strokeDashoffset: [0, -36] }}
        transition={{ duration: 1.2, repeat: Infinity, ease: "linear" }}
      />
      {/* stops */}
      {STOPS.map((s, k) => (
        <g key={s.label}>
          <motion.circle
            cx={s.x}
            cy={126}
            r="9"
            fill={dark ? "#1F4FD1" : "#FFFFFF"}
            stroke={k === STOPS.length - 1 ? "#149A4E" : "#1F4FD1"}
            strokeWidth="3"
            animate={{ scale: [1, 1.25, 1] }}
            transition={{ duration: 0.6, delay: (k / (STOPS.length - 1)) * LOOP * 0.85, repeat: Infinity, repeatDelay: LOOP - 0.6 }}
            style={{ transformOrigin: `${s.x}px 126px` }}
          />
          <text x={s.x} y={160} textAnchor="middle" fontSize="11.5" fontWeight="600" fill={ink}>
            {s.label}
          </text>
          <text x={s.x} y={100} textAnchor="middle" fontSize="16">
            {s.icon}
          </text>
        </g>
      ))}
      {/* agent bubbles */}
      {AGENTS.map((a) => (
        <motion.g
          key={a.text}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: [0, 1, 1, 0], y: [6, 0, 0, -4] }}
          transition={{ duration: LOOP, times: [a.at, a.at + 0.04, a.at + 0.16, a.at + 0.2], repeat: Infinity, ease: "easeOut" }}
        >
          <rect x={a.x - 4} y={22} width={a.text.length * 6.1 + 16} height={26} rx={13} fill={a.tone} />
          <text x={a.x + 4} y={39} fontSize="11.5" fontWeight="700" fill="#FFFFFF">
            {a.text}
          </text>
          <path d={`M${a.x + 14} 48 l6 8 l6 -8 z`} fill={a.tone} />
        </motion.g>
      ))}
      {/* the parcel */}
      <motion.g
        animate={{ x: [xs[0], xs[1], xs[1], xs[2], xs[2], xs[3], xs[3], xs[4], xs[4]] }}
        transition={{ duration: LOOP, times: [0, 0.18, 0.24, 0.42, 0.48, 0.66, 0.72, 0.88, 1], repeat: Infinity, ease: "easeInOut" }}
      >
        <motion.g animate={{ y: [0, -3, 0] }} transition={{ duration: 0.45, repeat: Infinity }}>
          <rect x="0" y="104" width="34" height="24" rx="5" fill="#FFD60A" stroke="#13203F" strokeWidth="2" />
          <path d="M17 104 v24 M0 113 h34" stroke="#13203F" strokeWidth="1.5" />
        </motion.g>
      </motion.g>
      {/* delivered tick at the end of each loop */}
      <motion.g
        animate={{ opacity: [0, 0, 1, 1, 0], scale: [0.6, 0.6, 1.1, 1, 0.9] }}
        transition={{ duration: LOOP, times: [0, 0.88, 0.92, 0.98, 1], repeat: Infinity }}
        style={{ transformOrigin: "560px 70px" }}
      >
        <circle cx="560" cy="70" r="16" fill="#149A4E" />
        <path d="M552 70 l6 6 l11 -12" fill="none" stroke="#FFFFFF" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      </motion.g>
      <text x="300" y="184" textAnchor="middle" fontSize="11" fill={soft}>
        Where parcels usually get stuck, an agent steps in. Nobody nudges.
      </text>
    </svg>
  );
}
