import { isIP } from "node:net";

function v4(ip: string): number[] | null {
  const p = ip.split(".").map(Number);
  return p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? p : null;
}

function privateV4([a, b, c]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b! >= 64 && b! <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b! >= 16 && b! <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a! >= 224
  );
}

function expandV6(ip: string): number[] | null {
  let s = ip.toLowerCase().split("%")[0]!;
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const p = v4(dotted[1]!);
    if (!p) return null;
    s = s.slice(0, -dotted[1]!.length) + (((p[0]! << 8) | p[1]!).toString(16)) + ":" + (((p[2]! << 8) | p[3]!).toString(16));
  }
  const want = 8;
  const [head, rest] = s.split("::") as [string, string | undefined];
  const h = head ? head.split(":") : [];
  const r = rest ? rest.split(":") : [];
  if (rest === undefined && h.length !== want) return null;
  const fill = want - h.length - r.length;
  if (fill < 0) return null;
  const parts = [...h, ...Array(rest === undefined ? 0 : fill).fill("0"), ...r].map((x) => parseInt(x || "0", 16));
  const all = parts;
  return all.length === 8 && all.every((n) => n >= 0 && n <= 0xffff) ? all : null;
}

/** True for any address a public preview service must never connect to. */
export function isPrivateIp(ip: string): boolean {
  const kind = isIP(ip.split("%")[0]!);
  if (kind === 4) return privateV4(v4(ip)!);
  if (kind !== 6) return true;
  const w = expandV6(ip);
  if (!w) return true;
  const [a] = w as [number];
  if (w.every((x) => x === 0)) return true; // ::
  if (w.slice(0, 7).every((x) => x === 0) && w[7] === 1) return true; // ::1
  // IPv4 inside IPv6: ::ffff:a.b.c.d, ::a.b.c.d, 64:ff9b::a.b.c.d
  const embedded =
    (w.slice(0, 5).every((x) => x === 0) && (w[5] === 0xffff || w[5] === 0)) ||
    (a === 0x64 && w[1] === 0xff9b && w.slice(2, 6).every((x) => x === 0));
  if (embedded) return privateV4([w[6]! >> 8, w[6]! & 255, w[7]! >> 8, w[7]! & 255]);
  if (a === 0x2002) return privateV4([w[1]! >> 8, w[1]! & 255, w[2]! >> 8, w[2]! & 255]); // 6to4
  return (
    (a & 0xfe00) === 0xfc00 || // fc00::/7 unique local
    (a & 0xffc0) === 0xfe80 || // fe80::/10 link local
    (a & 0xffc0) === 0xfec0 || // site local
    (a & 0xff00) === 0xff00 || // multicast
    (a === 0x2001 && w[1] === 0xdb8) || // documentation
    (a === 0x2001 && w[1]! < 0x200) || // teredo, benchmarking, orchid
    a === 0x100
  );
}
