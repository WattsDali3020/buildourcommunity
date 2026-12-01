/**
 * Exact rational arithmetic, ported from the workspace scorer's fractions.Fraction
 * usage in revitascore_ref.py (exact / floor6 / clamp01). No floating-point scoring math.
 */
const B0 = BigInt(0);
const B1 = BigInt(1);
const B10 = BigInt(10);
function pow10(k: number | bigint): bigint {
  let n = B1;
  const lim = typeof k === "bigint" ? k : BigInt(k);
  for (let i = B0; i < lim; i += B1) n *= B10;
  return n;
}

export class Frac {
  readonly n: bigint;
  readonly d: bigint;

  constructor(n: bigint | number | string, d: bigint | number | string = 1) {
    if (typeof n === "string" && arguments.length < 2) {
      const f = Frac.fromDecimalString(n);
      this.n = f.n;
      this.d = f.d;
      return;
    }
    if (typeof n === "number" && arguments.length < 2 && !Number.isInteger(n)) {
      const f = Frac.from(n);
      this.n = f.n;
      this.d = f.d;
      return;
    }
    let nn = toBig(n);
    let dd = toBig(d);
    if (dd === B0) throw new Error("ZERO_DENOMINATOR");
    if (dd < B0) {
      nn = -nn;
      dd = -dd;
    }
    const g = gcd(abs(nn), dd);
    this.n = nn / g;
    this.d = dd / g;
  }

  static from(x: Frac | number | string | bigint): Frac {
    if (x instanceof Frac) return x;
    if (typeof x === "bigint") return new Frac(x, B1);
    if (typeof x === "number") {
      if (!Number.isFinite(x)) throw new Error(`BAD_NUMBER: ${x}`);
      // shortest decimal repr, like Python Decimal(repr(x))
      return Frac.fromDecimalString(Number(x).toString());
    }
    return Frac.fromDecimalString(String(x));
  }

  static fromDecimalString(s: string): Frac {
    const t = s.trim();
    if (!t || t === "NaN") throw new Error(`BAD_NUMBER: ${s}`);
    const neg = t.startsWith("-");
    const u = neg ? t.slice(1) : t;
    if (u.includes("e") || u.includes("E")) {
      // scientific — use the decimal expansion via Number only for extreme cases; prefer explicit decimal
      const n = Number(t);
      if (!Number.isFinite(n)) throw new Error(`BAD_NUMBER: ${s}`);
      return Frac.fromDecimalString(n.toFixed(16).replace(/\.?0+$/, (m) => (m.includes(".") ? "" : m)));
    }
    const [a, b] = u.split(".");
    if (b === undefined) return new Frac(neg ? -BigInt(a) : BigInt(a), B1);
    const den = pow10(b.length);
    const num = BigInt(a || "0") * den + BigInt(b);
    return new Frac(neg ? -num : num, den);
  }

  add(o: Frac | number | string): Frac {
    const p = Frac.from(o);
    return new Frac(this.n * p.d + p.n * this.d, this.d * p.d);
  }
  sub(o: Frac | number | string): Frac {
    const p = Frac.from(o);
    return new Frac(this.n * p.d - p.n * this.d, this.d * p.d);
  }
  mul(o: Frac | number | string): Frac {
    const p = Frac.from(o);
    return new Frac(this.n * p.n, this.d * p.d);
  }
  div(o: Frac | number | string): Frac {
    const p = Frac.from(o);
    if (p.n === B0) throw new Error("ZERO_DENOMINATOR");
    return new Frac(this.n * p.d, this.d * p.n);
  }
  neg(): Frac {
    return new Frac(-this.n, this.d);
  }
  cmp(o: Frac | number | string): number {
    const p = Frac.from(o);
    const v = this.n * p.d - p.n * this.d;
    return v < B0 ? -1 : v > B0 ? 1 : 0;
  }
  lt(o: Frac | number | string): boolean {
    return this.cmp(o) < 0;
  }
  lte(o: Frac | number | string): boolean {
    return this.cmp(o) <= 0;
  }
  gt(o: Frac | number | string): boolean {
    return this.cmp(o) > 0;
  }
  gte(o: Frac | number | string): boolean {
    return this.cmp(o) >= 0;
  }
  eq(o: Frac | number | string): boolean {
    return this.cmp(o) === 0;
  }
  isZero(): boolean {
    return this.n === B0;
  }
  floor(): bigint {
    if (this.n >= B0) return this.n / this.d;
    const q = this.n / this.d;
    return this.n % this.d === B0 ? q : q - B1;
  }
  /** truncate toward -inf to 6 decimals (revitascore_ref.floor6). */
  floor6(): Frac {
    const scaled = this.mul(1_000_000);
    return new Frac(scaled.floor(), 1000000);
  }
  clamp01(): Frac {
    if (this.lt(0)) return new Frac(B0);
    if (this.gt(1)) return new Frac(B1);
    return this;
  }
  clamp(lo: Frac | number, hi: Frac | number): Frac {
    if (this.lt(lo)) return Frac.from(lo);
    if (this.gt(hi)) return Frac.from(hi);
    return this;
  }
  toNumber(): number {
    return Number(this.n) / Number(this.d);
  }
  toDec(places = 12): string {
    const sign = this.n < B0 ? "-" : "";
    const scaled = new Frac(abs(this.n) * pow10(places), this.d);
    const digits = scaled.floor().toString().padStart(places + 1, "0");
    return sign + digits.slice(0, digits.length - places) + "." + digits.slice(digits.length - places);
  }
  toString(): string {
    return this.d === B1 ? this.n.toString() : `${this.n}/${this.d}`;
  }
}

function toBig(x: bigint | number | string): bigint {
  if (typeof x === "bigint") return x;
  if (typeof x === "number") {
    if (!Number.isInteger(x)) throw new Error(`BAD_NUMBER non-integer numerator/denominator: ${x}`);
    return BigInt(x);
  }
  return BigInt(x);
}
function abs(n: bigint): bigint {
  return n < B0 ? -n : n;
}
function gcd(a: bigint, b: bigint): bigint {
  while (b !== B0) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

export const ZERO = new Frac(B0);
export const ONE = new Frac(B1);
