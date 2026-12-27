/**
 * Plain status with the next step (L2): what is happening in words anyone understands,
 * and what to do about it. Courier codes stay one tap below, on the order page.
 */
export const NEXT_STEP: Record<string, { en: string; hi: string; who: "us" | "courier" | "customer" | "none" }> = {
  UNBOOKED: { en: "Book a courier", hi: "कूरियर बुक करें", who: "us" },
  BOOKED: { en: "Pack it and hand it over at pickup", hi: "पैक करें और पिकअप पर दें", who: "us" },
  PICKUP_SCHEDULED: { en: "Pack it; the courier comes in the slot", hi: "पैक करें; कूरियर समय पर आएगा", who: "us" },
  PICKED_UP: { en: "Nothing: on its way to the hub", hi: "कुछ नहीं: हब जा रहा है", who: "none" },
  IN_TRANSIT: { en: "Nothing: the agents watch for delays", hi: "कुछ नहीं: एजेंट देरी पर नज़र रखते हैं", who: "none" },
  OUT_FOR_DELIVERY: { en: "Nothing: arrives today", hi: "कुछ नहीं: आज पहुँचेगा", who: "none" },
  DELIVERED: { en: "Done", hi: "हो गया", who: "none" },
  NDR: { en: "Confirm a new day with the customer", hi: "ग्राहक से नया दिन तय करें", who: "us" },
  RTO_INITIATED: { en: "Check it when it comes back", hi: "वापस आने पर जाँचें", who: "courier" },
  RTO_DELIVERED: { en: "Check the item and restock", hi: "सामान जाँचें और स्टॉक में रखें", who: "us" },
  CANCELLED: { en: "Done", hi: "हो गया", who: "none" },
};

export const nextStep = (status: string, flagAction?: string | null) => flagAction || NEXT_STEP[status]?.en || "Open the order";
