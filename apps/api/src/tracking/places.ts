/**
 * Where a courier scan happened, roughly: the main Indian cities and courier hub towns,
 * read from the scan's place text ("Bhiwandi_DC (Maharashtra)", "Gurgaon_Bilaspur_HB",
 * "Delhi hub"). Used only to spot a parcel that "jumps" between far-apart cities faster
 * than any plane and truck could move it. A place we cannot read is simply skipped.
 */
const CITIES: Record<string, [number, number]> = {
  delhi: [28.61, 77.21], newdelhi: [28.61, 77.21], gurgaon: [28.46, 77.03], gurugram: [28.46, 77.03], noida: [28.54, 77.39],
  ghaziabad: [28.67, 77.45], faridabad: [28.41, 77.32], bilaspur_hr: [28.32, 76.92], sonipat: [28.99, 77.02],
  mumbai: [19.08, 72.88], bombay: [19.08, 72.88], bhiwandi: [19.3, 73.06], thane: [19.22, 72.98], navimumbai: [19.03, 73.03],
  pune: [18.52, 73.86], nagpur: [21.15, 79.09], nashik: [20.0, 73.79], aurangabad: [19.88, 75.34],
  bengaluru: [12.97, 77.59], bangalore: [12.97, 77.59], hoskote: [13.07, 77.8], mysuru: [12.3, 76.64], mysore: [12.3, 76.64],
  hubli: [15.36, 75.12], mangaluru: [12.91, 74.86], mangalore: [12.91, 74.86],
  chennai: [13.08, 80.27], coimbatore: [11.02, 76.96], madurai: [9.93, 78.12], tiruchirappalli: [10.79, 78.7], trichy: [10.79, 78.7],
  hyderabad: [17.39, 78.49], secunderabad: [17.44, 78.5], vijayawada: [16.51, 80.65], visakhapatnam: [17.69, 83.22], vizag: [17.69, 83.22],
  kolkata: [22.57, 88.36], calcutta: [22.57, 88.36], howrah: [22.59, 88.31], siliguri: [26.73, 88.4], durgapur: [23.52, 87.31],
  ahmedabad: [23.02, 72.57], surat: [21.17, 72.83], vadodara: [22.31, 73.18], rajkot: [22.3, 70.8],
  jaipur: [26.91, 75.79], jodhpur: [26.24, 73.02], udaipur: [24.59, 73.71], kota: [25.18, 75.83],
  lucknow: [26.85, 80.95], kanpur: [26.45, 80.33], agra: [27.18, 78.01], varanasi: [25.32, 82.97], prayagraj: [25.44, 81.85], allahabad: [25.44, 81.85],
  meerut: [28.98, 77.71], gorakhpur: [26.76, 83.37], bareilly: [28.37, 79.43],
  chandigarh: [30.73, 76.78], ludhiana: [30.9, 75.86], amritsar: [31.63, 74.87], jalandhar: [31.33, 75.58], ambala: [30.38, 76.78],
  dehradun: [30.32, 78.03], shimla: [31.1, 77.17], jammu: [32.73, 74.86], srinagar: [34.08, 74.8],
  bhopal: [23.26, 77.41], indore: [22.72, 75.86], gwalior: [26.22, 78.18], jabalpur: [23.18, 79.99], raipur: [21.25, 81.63],
  patna: [25.59, 85.14], ranchi: [23.34, 85.31], jamshedpur: [22.8, 86.2], bhubaneswar: [20.3, 85.82], cuttack: [20.46, 85.88],
  guwahati: [26.14, 91.74], imphal: [24.82, 93.94], shillong: [25.58, 91.89], agartala: [23.83, 91.29],
  kochi: [9.93, 76.27], cochin: [9.93, 76.27], thiruvananthapuram: [8.52, 76.94], trivandrum: [8.52, 76.94], kozhikode: [11.26, 75.78], calicut: [11.26, 75.78],
  goa: [15.5, 73.83], panaji: [15.5, 73.83], portblair: [11.62, 92.73],
};

/** "Bilaspur" alone is ambiguous (Haryana hub vs Chhattisgarh city): only the Haryana hub name is read. */
const ALIASES: Array<[RegExp, string]> = [
  [/gurgaon[ _-]*bilaspur/i, 'bilaspur_hr'],
  [/new[ _-]*delhi/i, 'newdelhi'],
  [/navi[ _-]*mumbai/i, 'navimumbai'],
  [/port[ _-]*blair/i, 'portblair'],
];

export function cityOf(place: string | null | undefined): { city: string; at: [number, number] } | null {
  if (!place) return null;
  for (const [re, key] of ALIASES) if (re.test(place)) return { city: key, at: CITIES[key] };
  for (const word of place.toLowerCase().split(/[^a-z]+/)) {
    if (word.length > 2 && CITIES[word]) return { city: word, at: CITIES[word] };
  }
  return null;
}

/** Straight-line distance in km (haversine). */
export function distanceKm(a: [number, number], b: [number, number]): number {
  const r = (x: number) => (x * Math.PI) / 180;
  const dLat = r(b[0] - a[0]);
  const dLng = r(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
