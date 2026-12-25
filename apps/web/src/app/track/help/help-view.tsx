"use client";

import clsx from "clsx";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { Logo } from "@/components/ui/logo";
import { PortalBar } from "@/components/ui/portal-bar";

type Lang = "en" | "hi";

/** Plain answers for customers, in English and Hindi: what to tap, and what happens next. Nothing about how things run behind the scenes. */
const PROBLEMS: { q: string; a: string; qh: string; ah: string }[] = [
  { q: "Where is my order?", a: "Sign in with your mobile number to see all your orders and where each one is. Every courier update shows on the order.", qh: "मेरा ऑर्डर कहाँ है?", ah: "अपने मोबाइल नंबर से साइन इन करें। आपके सारे ऑर्डर और हर ऑर्डर कहाँ है, यहीं दिखेगा।" },
  { q: "My order is late", a: "Open the order and tap \"My order is late\". We ask the courier for the reason and a delivery date, and update you on the order.", qh: "मेरा ऑर्डर लेट है", ah: "ऑर्डर खोलें और \"मेरा ऑर्डर लेट है\" दबाएँ। हम कूरियर से कारण और डिलीवरी की तारीख पूछकर आपको बताएँगे।" },
  { q: "I will not be home that day", a: "Tap \"Pick another delivery day\" before the parcel is out for delivery.", qh: "उस दिन मैं घर पर नहीं रहूँगा", ah: "पार्सल डिलीवरी के लिए निकलने से पहले \"डिलीवरी का दूसरा दिन चुनें\" दबाएँ।" },
  { q: "My address or landmark is wrong", a: "Tap \"Change the address or drop a map pin\" before the parcel is out for delivery. Add a landmark so the courier finds you.", qh: "मेरा पता या लैंडमार्क गलत है", ah: "पार्सल निकलने से पहले \"पता बदलें या नक्शे पर लोकेशन दें\" दबाएँ। लैंडमार्क लिखें ताकि डिलीवरी वाला आप तक पहुँचे।" },
  { q: "The courier says they came, but nobody came", a: "Tap \"Nobody came to deliver\". We check it with the courier and arrange another attempt.", qh: "कूरियर कहता है आया था, पर कोई नहीं आया", ah: "\"कोई डिलीवरी करने नहीं आया\" दबाएँ। हम कूरियर से जाँच करके दोबारा डिलीवरी करवाएँगे।" },
  { q: "The delivery failed and I still want it", a: "Tap \"I still want it: deliver again\" and pick a day, so the parcel is not sent back.", qh: "डिलीवरी नहीं हुई, पर मुझे सामान चाहिए", ah: "\"मुझे अब भी चाहिए: फिर से डिलीवर करें\" दबाएँ और दिन चुनें, ताकि पार्सल वापस न जाए।" },
  { q: "It shows delivered, but I did not get it", a: "Tap \"Shows delivered, I did not get it\". We ask the courier for proof of delivery and sort it out with you.", qh: "डिलीवर दिखा रहा है, पर मुझे नहीं मिला", ah: "\"डिलीवर दिखा रहा है, पर मुझे नहीं मिला\" दबाएँ। हम कूरियर से डिलीवरी का सबूत माँगकर मामला सुलझाएँगे।" },
  { q: "It arrived damaged, opened or with items missing", a: "Tap \"Arrived damaged, opened or items missing\" and tell us what was wrong. Our team will ask for photos and arrange a replacement or refund.", qh: "टूटा, खुला या सामान कम आया", ah: "\"टूटा, खुला या सामान कम आया\" दबाएँ और बताएँ क्या गलत था। हमारी टीम फोटो माँगकर बदलाव या रिफंड करेगी।" },
  { q: "I want to pay online instead of cash", a: "Tap \"Pay online instead of cash\". We send a payment link to your mobile number; once paid, the courier will not ask for cash.", qh: "नकद की जगह ऑनलाइन पेमेंट करना है", ah: "\"नकद की जगह ऑनलाइन पेमेंट करें\" दबाएँ। आपके मोबाइल पर पेमेंट लिंक आएगा; पेमेंट के बाद कूरियर नकद नहीं माँगेगा।" },
  { q: "I want to return it", a: "Tap \"Return this order\" within the return window and pick a reason. Once approved, the courier picks it up and your refund follows.", qh: "मुझे ऑर्डर वापस करना है", ah: "वापसी के दिनों के अंदर \"ऑर्डर वापस करें\" दबाएँ और कारण चुनें। मंज़ूरी के बाद कूरियर सामान ले जाएगा और रिफंड आएगा।" },
  { q: "How long until I hear back?", a: "Every request gets a reference number like C-4F2A9B. You hear from us within 48 hours, on the order and by SMS.", qh: "जवाब कब तक मिलेगा?", ah: "हर शिकायत का एक नंबर मिलता है, जैसे C-4F2A9B। 48 घंटे के अंदर ऑर्डर पेज और SMS पर जवाब मिलेगा।" },
  { q: "Something else", a: "Tap \"Ask us something\". Our team replies on the order, so you do not need to call.", qh: "कुछ और", ah: "\"हमसे कुछ पूछें\" दबाएँ। हमारी टीम ऑर्डर पर ही जवाब देगी, कॉल करने की ज़रूरत नहीं।" },
];

/** The language the customer picked last time (or the phone's language), kept in the browser. */
const readLang = (): Lang => {
  const saved = window.localStorage.getItem("help-lang");
  return saved === "hi" || (!saved && navigator.language.startsWith("hi")) ? "hi" : "en";
};
const subscribe = (cb: () => void) => {
  window.addEventListener("help-lang", cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener("help-lang", cb);
    window.removeEventListener("storage", cb);
  };
};

export function HelpView() {
  const lang = useSyncExternalStore(subscribe, readLang, () => "en" as Lang);
  const pick = (l: Lang) => {
    window.localStorage.setItem("help-lang", l);
    window.dispatchEvent(new Event("help-lang"));
  };
  const hi = lang === "hi";
  return (
    <div className="min-h-screen bg-page pb-16">
      <PortalBar side="customer" />
      <header className="mx-auto flex max-w-xl items-center justify-between px-5 pb-2 pt-5">
        <Logo compact />
        <div className="flex rounded-full border border-line bg-white p-0.5 text-[13px] font-semibold" role="group" aria-label="Language">
          {(["en", "hi"] as const).map((l) => (
            <button key={l} onClick={() => pick(l)} aria-pressed={lang === l} className={clsx("rounded-full px-3 py-1", lang === l ? "bg-navy text-white" : "text-ink-2")}>
              {l === "en" ? "English" : "हिंदी"}
            </button>
          ))}
        </div>
      </header>
      <main className="mx-auto max-w-xl px-5" lang={lang}>
        <h1 className="mt-4 font-display text-[26px] font-bold leading-tight text-navy">{hi ? "ऑर्डर में मदद" : "Help with your order"}</h1>
        <p className="mt-1 text-[14.5px] text-muted">
          {hi
            ? "सब कुछ आपके ऑर्डर पेज पर है। कॉल या ऐप की ज़रूरत नहीं: हर शिकायत हमारी टीम तक जाती है और जवाब ऑर्डर पर दिखता है।"
            : "Everything is on your order page. No call or app needed: every request goes to our team, and you see the answer on the order."}
        </p>
        <Link href="/track" className="mt-5 inline-flex h-12 items-center gap-2 rounded-2xl bg-brand-orange px-5 text-[15px] font-bold text-white">
          {hi ? "मेरे ऑर्डर देखें" : "See my orders"} <ArrowRight size={17} />
        </Link>
        <ul className="mt-6 space-y-2.5">
          {PROBLEMS.map((p) => (
            <li key={p.q} className="rounded-2xl border border-line bg-white px-4 py-3.5">
              <p className="text-[15px] font-bold text-ink">{hi ? p.qh : p.q}</p>
              <p className="mt-1 text-[14px] text-ink-2">{hi ? p.ah : p.a}</p>
            </li>
          ))}
        </ul>
        <p className="mt-8 text-center text-[12px] text-faint">
          {hi ? "नकद सिर्फ़ डिलीवरी पर, सिर्फ़ कूरियर को दें। हम कॉल पर कभी OTP या कार्ड की जानकारी नहीं माँगते।" : "Pay cash only to the courier, only on delivery. We never ask for an OTP or card details on a call."}
        </p>
      </main>
    </div>
  );
}
