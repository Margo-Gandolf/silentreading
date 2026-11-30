/* 纯 JS 的 raw DEFLATE 解压（RFC 1951）
 *
 * 为什么需要：EPUB / CBZ 都是 ZIP，条目多为 deflate 压缩。
 * 浏览器里最省事的解法是 DecompressionStream('deflate-raw')，
 * 但 Safari 要到 16.4 才有——iOS 16.3 及更早的机器上整条导入路径直接废掉。
 * 这里按 RFC 1951 自己解一遍，作为兜底。
 *
 * 算法照 puff.c 的思路：从码长构造规范哈夫曼，逐位走表解码。
 */

const MAXBITS = 15;

const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function build(lengths) {
  const counts = new Int32Array(MAXBITS + 1);
  for (let i = 0; i < lengths.length; i++) counts[lengths[i]]++;
  counts[0] = 0;

  const offs = new Int32Array(MAXBITS + 2);
  let total = 0;
  for (let i = 1; i <= MAXBITS; i++) { offs[i] = total; total += counts[i]; }
  if (total === 0) return { counts, symbols: new Int32Array(0) };

  const symbols = new Int32Array(total);
  const cursor = offs.slice();
  for (let s = 0; s < lengths.length; s++) {
    if (lengths[s]) symbols[cursor[lengths[s]]++] = s;
  }
  return { counts, symbols };
}

class Bits {
  constructor(u8) { this.u8 = u8; this.pos = 0; this.buf = 0; this.cnt = 0; }
  /* DEFLATE 是低比特优先：一个字节里先读最低位 */
  bit() {
    if (this.cnt === 0) {
      if (this.pos >= this.u8.length) throw new Error('inflate: 数据提前结束');
      this.buf = this.u8[this.pos++];
      this.cnt = 8;
    }
    const b = this.buf & 1;
    this.buf >>>= 1;
    this.cnt--;
    return b;
  }
  bits(n) {
    let v = 0;
    for (let i = 0; i < n; i++) v |= this.bit() << i;
    return v;
  }
  align() { this.cnt = 0; this.buf = 0; }
  get bytePos() { return this.pos; }
}

function decode(bits, h) {
  let code = 0;
  let first = 0;
  let index = 0;
  for (let len = 1; len <= MAXBITS; len++) {
    code |= bits.bit();
    const count = h.counts[len];
    if (code - first < count) return h.symbols[index + (code - first)];
    index += count;
    first = (first + count) << 1;
    code <<= 1;
  }
  throw new Error('inflate: 无效的哈夫曼编码');
}

function fixedTables() {
  const lit = new Array(288);
  for (let i = 0; i < 144; i++) lit[i] = 8;
  for (let i = 144; i < 256; i++) lit[i] = 9;
  for (let i = 256; i < 280; i++) lit[i] = 7;
  for (let i = 280; i < 288; i++) lit[i] = 8;
  const dist = new Array(30).fill(5);
  return [build(lit), build(dist)];
}

let FIXED = null;

function dynamicTables(bits) {
  const hlit = bits.bits(5) + 257;
  const hdist = bits.bits(5) + 1;
  const hclen = bits.bits(4) + 4;

  const clLens = new Array(19).fill(0);
  for (let i = 0; i < hclen; i++) clLens[ORDER[i]] = bits.bits(3);

  const clHuff = build(clLens);
  const lens = new Array(hlit + hdist).fill(0);
  let i = 0;

  while (i < hlit + hdist) {
    const sym = decode(bits, clHuff);
    if (sym < 16) { lens[i++] = sym; continue; }
    let len = 0;
    let rep = 0;
    if (sym === 16) {
      if (i === 0) throw new Error('inflate: 重复码出现在开头');
      len = lens[i - 1];
      rep = 3 + bits.bits(2);
    } else if (sym === 17) {
      rep = 3 + bits.bits(3);
    } else {
      rep = 11 + bits.bits(7);
    }
    if (i + rep > hlit + hdist) throw new Error('inflate: 码长溢出');
    while (rep--) lens[i++] = len;
  }

  return [
    build(lens.slice(0, hlit)),
    build(lens.slice(hlit)),
  ];
}

/**
 * 解压 raw deflate（不含 zlib/gzip 头）
 * @param {Uint8Array} input
 * @returns {Uint8Array}
 */
export function inflateRawJS(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const bits = new Bits(bytes);
  let out = new Uint8Array(Math.max(1024, bytes.length * 4));
  let outLen = 0;

  const ensure = (need) => {
    if (outLen + need <= out.length) return;
    let cap = out.length * 2;
    while (cap < outLen + need) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(out.subarray(0, outLen));
    out = next;
  };

  let final = 0;
  while (!final) {
    final = bits.bit();
    const type = bits.bits(2);

    if (type === 0) {
      bits.align();
      const p = bits.bytePos;
      if (p + 4 > bytes.length) throw new Error('inflate: 存储块头不完整');
      const len = bytes[p] | (bytes[p + 1] << 8);
      const nlen = bytes[p + 2] | (bytes[p + 3] << 8);
      if ((len ^ 0xffff) !== nlen) throw new Error('inflate: 存储块长度校验失败');
      const start = p + 4;
      if (start + len > bytes.length) throw new Error('inflate: 存储块数据不完整');
      ensure(len);
      out.set(bytes.subarray(start, start + len), outLen);
      outLen += len;
      bits.pos = start + len;
      bits.cnt = 0;
      continue;
    }

    if (type === 3) throw new Error('inflate: 非法的块类型');

    let litHuff;
    let distHuff;
    if (type === 1) {
      if (!FIXED) FIXED = fixedTables();
      [litHuff, distHuff] = FIXED;
    } else {
      [litHuff, distHuff] = dynamicTables(bits);
    }

    for (;;) {
      const sym = decode(bits, litHuff);
      if (sym === 256) break;
      if (sym < 256) {
        ensure(1);
        out[outLen++] = sym;
        continue;
      }
      const li = sym - 257;
      if (li >= LBASE.length) throw new Error('inflate: 长度码越界');
      const len = LBASE[li] + bits.bits(LEXT[li]);
      const di = decode(bits, distHuff);
      if (di >= DBASE.length) throw new Error('inflate: 距离码越界');
      const dist = DBASE[di] + bits.bits(DEXT[di]);
      if (dist > outLen) throw new Error('inflate: 距离超过已输出长度');

      ensure(len);
      for (let k = 0; k < len; k++) {
        out[outLen] = out[outLen - dist];
        outLen++;
      }
    }
  }

  return out.slice(0, outLen);
}
