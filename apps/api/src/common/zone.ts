/** A6: an unplanned area (urban village, basti, chawl) is harder to find than a planned sector or society. */
const UNPLANNED = /\b(village|vill|gaon|gram|basti|chawl|mohalla|tola|dhani|khasra|jhuggi|camp|patti|kothi no|gali no)\b/i;
export const zoneType = (addressLine: string): 'PLANNED' | 'UNPLANNED' => (UNPLANNED.test(addressLine) ? 'UNPLANNED' : 'PLANNED');
/** First-attempt delivery targets by area type. */
export const ZONE_TARGET = { PLANNED: 85, UNPLANNED: 70 } as const;
