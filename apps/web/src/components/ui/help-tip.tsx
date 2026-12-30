"use client";

import { HelpCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

/** L7: what each section is for, in three short lines, English and Hindi, right where it is needed. */
export const HELP = {
  orders: {
    en: ["Every order from your store, with its parcel and any problem.", "Tick orders to ship, print labels or ask the courier to deliver again.", "Red lines need a person; the rest move by themselves."],
    hi: ["आपके स्टोर के सारे ऑर्डर, पार्सल और दिक्कत के साथ.", "ऑर्डर चुनें: शिप करें, लेबल प्रिंट करें या फिर से डिलीवरी माँगें.", "लाल वाले पर किसी को देखना है; बाकी अपने आप चलते हैं."],
    guide: "/help#team",
  },
  issues: {
    en: ["Each problem is one case with one owner and a deadline.", "It shows who it is waiting on: us, the courier, the vendor or the customer.", "Agents chase the courier; money and refunds wait for a person."],
    hi: ["हर दिक्कत एक केस है, एक ज़िम्मेदार और एक डेडलाइन के साथ.", "दिखता है किसका इंतज़ार है: हम, कूरियर, वेंडर या ग्राहक.", "एजेंट कूरियर से पूछते हैं; पैसे और रिफ़ंड पर फ़ैसला इंसान करता है."],
    guide: "/help#team",
  },
  cod: {
    en: ["Every delivered COD parcel must come back as money.", "Paste the courier's payout file: it is matched by AWB.", "Late or short money opens a case on that courier."],
    hi: ["हर डिलीवर हुए COD पार्सल का पैसा वापस आना चाहिए.", "कूरियर की पेआउट फ़ाइल डालें: AWB से मिलान होता है.", "देर या कम पैसा आया तो कूरियर पर केस खुलता है."],
    guide: "/help#finance",
  },
  returns: {
    en: ["Returns and exchanges customers asked for on their order page.", "A person approves or refuses each one, with a reason.", "Refunds are never paid automatically."],
    hi: ["ग्राहकों ने अपने ऑर्डर पेज से जो वापसी या बदलाव माँगे.", "हर एक को कोई इंसान वजह के साथ मंज़ूर या मना करता है.", "रिफ़ंड कभी अपने आप नहीं होता."],
    guide: "/help#team",
  },
  money: {
    en: ["What returns cost you: freight both ways, handling and the sale lost.", "Pick 7, 30 or 90 days.", "Re-tries that saved a sale are counted too."],
    hi: ["वापसी का खर्च: दोनों तरफ़ का भाड़ा, हैंडलिंग और खोई बिक्री.", "7, 30 या 90 दिन चुनें.", "दोबारा डिलीवरी से बची बिक्री भी गिनी जाती है."],
    guide: "/help#founder",
  },
  goals: {
    en: ["Five numbers that tell you if shipping is working.", "Each has a target and an owner; the bar shows how close you are.", "Admins set the targets."],
    hi: ["पाँच नंबर जो बताते हैं कि शिपिंग ठीक चल रही है या नहीं.", "हर एक का टारगेट और ज़िम्मेदार है; पट्टी बताती है कितना पास हैं.", "टारगेट एडमिन तय करते हैं."],
    guide: "/help#founder",
  },
} as const;

export function HelpTip({ topic }: { topic: keyof typeof HELP }) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(false);
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const h = HELP[topic];
  return (
    <span ref={ref} className="relative inline-flex align-middle">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={id} aria-label="What is this?" className="grid size-7 place-items-center rounded-full text-muted hover:bg-page hover:text-ink">
        <HelpCircle size={16} />
      </button>
      {open ? (
        <span id={id} role="dialog" className="absolute left-0 top-8 z-50 w-72 rounded-xl border border-line bg-white p-3 text-left text-[12.5px] font-normal leading-relaxed text-ink-2 shadow-[0_12px_30px_rgba(17,17,20,0.14)]">
          {(hi ? h.hi : h.en).map((l) => (
            <span key={l} className="block">• {l}</span>
          ))}
          <span className="mt-2 flex items-center justify-between">
            <button type="button" onClick={() => setHi((v) => !v)} className="font-semibold text-brand-blue">{hi ? "English" : "हिंदी"}</button>
            <a href={h.guide} className="font-semibold text-brand-blue">Full guide →</a>
          </span>
        </span>
      ) : null}
    </span>
  );
}
