/** "1.2.3.4:5678, 10.0.0.1" -> "1.2.3.4, 10.0.0.1"; IPv6 in brackets keeps its address. */
export function stripPorts(xff: string): string {
  return xff
    .split(',')
    .map((p) => p.trim())
    .map((p) => (p.startsWith('[') ? p.replace(/^\[([^\]]+)\](:\d+)?$/, '$1') : /^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(p) ? p.replace(/:\d+$/, '') : p))
    .join(', ');
}
