"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";

/** Every screen glides in: a short fade and rise when you move between pages. */
export default function Template({ children }: { children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}>
      {children}
    </motion.div>
  );
}
