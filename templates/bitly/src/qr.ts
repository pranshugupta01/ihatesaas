/**
 * Zero-dependency ISO/IEC 18004 QR Code SVG generator (Byte mode, ECC Level M).
 * Supports Versions 1–10 (up to 213 UTF-8 bytes) with full Reed-Solomon ECC
 * and automatic 8-mask penalty evaluation.
 */

interface VersionSpec {
  version: number;
  size: number;
  totalCodewords: number;
  ecPerBlock: number;
  blocksGroup1: number;
  dataGroup1: number;
  blocksGroup2: number;
  dataGroup2: number;
  alignments: number[];
}

const VERSIONS: VersionSpec[] = [
  { version: 1, size: 21, totalCodewords: 26, ecPerBlock: 10, blocksGroup1: 1, dataGroup1: 16, blocksGroup2: 0, dataGroup2: 0, alignments: [] },
  { version: 2, size: 25, totalCodewords: 44, ecPerBlock: 16, blocksGroup1: 1, dataGroup1: 28, blocksGroup2: 0, dataGroup2: 0, alignments: [6, 18] },
  { version: 3, size: 29, totalCodewords: 70, ecPerBlock: 26, blocksGroup1: 1, dataGroup1: 44, blocksGroup2: 0, dataGroup2: 0, alignments: [6, 22] },
  { version: 4, size: 33, totalCodewords: 100, ecPerBlock: 18, blocksGroup1: 2, dataGroup1: 32, blocksGroup2: 0, dataGroup2: 0, alignments: [6, 26] },
  { version: 5, size: 37, totalCodewords: 134, ecPerBlock: 24, blocksGroup1: 2, dataGroup1: 43, blocksGroup2: 0, dataGroup2: 0, alignments: [6, 30] },
  { version: 6, size: 41, totalCodewords: 172, ecPerBlock: 16, blocksGroup1: 4, dataGroup1: 27, blocksGroup2: 0, dataGroup2: 0, alignments: [6, 34] },
  { version: 7, size: 45, totalCodewords: 196, ecPerBlock: 18, blocksGroup1: 4, dataGroup1: 31, blocksGroup2: 0, dataGroup2: 0, alignments: [6, 22, 38] },
  { version: 8, size: 49, totalCodewords: 242, ecPerBlock: 22, blocksGroup1: 2, dataGroup1: 38, blocksGroup2: 2, dataGroup2: 39, alignments: [6, 24, 42] },
  { version: 9, size: 53, totalCodewords: 292, ecPerBlock: 22, blocksGroup1: 3, dataGroup1: 36, blocksGroup2: 2, dataGroup2: 37, alignments: [6, 26, 46] },
  { version: 10, size: 57, totalCodewords: 346, ecPerBlock: 26, blocksGroup1: 4, dataGroup1: 43, blocksGroup2: 1, dataGroup2: 44, alignments: [6, 28, 50] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly: number[] = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j]! ^= poly[j]!;
      next[j + 1]! ^= gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return new Uint8Array(poly);
}

function rsEncode(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i]!;
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j]! ^= gfMul(gen[j]!, coef);
      }
    }
  }
  return res.slice(data.length);
}

function encodeDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataCapacity =
    spec.blocksGroup1 * spec.dataGroup1 + spec.blocksGroup2 * spec.dataGroup2;
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Mode: Byte (0100)
  pushBits(0b0100, 4);
  const countBits = spec.version <= 9 ? 8 : 16;
  pushBits(bytes.length, countBits);
  for (const b of bytes) pushBits(b, 8);

  const totalDataBits = dataCapacity * 8;
  const terminator = Math.min(4, totalDataBits - bits.length);
  pushBits(0, terminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(dataCapacity);
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i + b]!;
    codewords[i / 8] = byte;
  }

  let idx = bits.length / 8;
  let padToggle = 0;
  while (idx < dataCapacity) {
    codewords[idx++] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
  }
  return codewords;
}

function buildFinalStream(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const raw = encodeDataCodewords(bytes, spec);
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];

  let offset = 0;
  for (let i = 0; i < spec.blocksGroup1; i++) {
    const block = raw.slice(offset, offset + spec.dataGroup1);
    offset += spec.dataGroup1;
    dataBlocks.push(block);
    ecBlocks.push(rsEncode(block, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.blocksGroup2; i++) {
    const block = raw.slice(offset, offset + spec.dataGroup2);
    offset += spec.dataGroup2;
    dataBlocks.push(block);
    ecBlocks.push(rsEncode(block, spec.ecPerBlock));
  }

  const out: number[] = [];
  const maxDataLen = Math.max(spec.dataGroup1, spec.dataGroup2);
  for (let col = 0; col < maxDataLen; col++) {
    for (const blk of dataBlocks) {
      if (col < blk.length) out.push(blk[col]!);
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col++) {
    for (const blk of ecBlocks) {
      out.push(blk[col]!);
    }
  }
  return new Uint8Array(out);
}

function computeFormatBits(mask: number): number {
  // ECC Level M = 00
  const data = (0b00 << 3) | (mask & 0b111);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function buildQrMatrix(text: string): Uint8Array[] {
  const bytes = new TextEncoder().encode(text);
  const spec = VERSIONS.find((v) => {
    const dataCap = v.blocksGroup1 * v.dataGroup1 + v.blocksGroup2 * v.dataGroup2;
    const headerBytes = v.version <= 9 ? 2 : 3;
    return bytes.length + headerBytes <= dataCap;
  });
  if (!spec) {
    throw new Error('URL too long for QR SVG encoder.');
  }

  const n = spec.size;
  const base: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(-1));
  const reserved: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));

  const setModule = (r: number, c: number, dark: boolean, lock = true) => {
    base[r]![c] = dark ? 1 : 0;
    if (lock) reserved[r]![c] = true;
  };

  const placeFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inBox &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setModule(r, c, dark);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setModule(6, i, i % 2 === 0);
    setModule(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  for (const r of spec.alignments) {
    for (const c of spec.alignments) {
      if (reserved[r]![c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark =
            Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setModule(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Dark module + reserve format info
  setModule(n - 8, 8, true);
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8]![i] = true;
      reserved[i]![8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8]![n - 1 - i] = true;
    reserved[n - 1 - i]![8] = true;
  }

  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = n - 11 + (i % 3);
      setModule(a, b, bit);
      setModule(b, a, bit);
    }
  }

  // Place data bits
  const stream = buildFinalStream(bytes, spec);
  let bitIdx = 0;
  const totalBits = stream.length * 8;
  let up = true;
  for (let col = n - 1; col >= 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < n; step++) {
      const r = up ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (c < 0 || reserved[r]![c]) continue;
        let bit = false;
        if (bitIdx < totalBits) {
          const byte = stream[bitIdx >>> 3]!;
          bit = ((byte >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        base[r]![c] = bit ? 1 : 0;
      }
    }
    up = !up;
  }

  const maskFn = (mask: number, r: number, c: number): boolean => {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    }
  };

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestGrid: number[][] = base;

  for (let mask = 0; mask < 8; mask++) {
    const grid = base.map((row, r) =>
      row.map((val, c) => (reserved[r]![c] ? val : val ^ (maskFn(mask, r, c) ? 1 : 0))),
    );
    const fmt = computeFormatBits(mask);
    const fmtBit = (i: number) => (((fmt >>> i) & 1) === 1 ? 1 : 0);
    // Copy 1 (top-left): horizontal (8,0..5)=bits 14..9, (8,7)=8, (8,8)=7; vertical (7,8)=6, (5..0,8)=5..0
    for (let i = 0; i <= 5; i++) {
      grid[8]![i] = fmtBit(14 - i);
      grid[i]![8] = fmtBit(i);
    }
    grid[8]![7] = fmtBit(8);
    grid[8]![8] = fmtBit(7);
    grid[7]![8] = fmtBit(6);
    // Copy 2: bottom-left vertical (n-1..n-7,8)=bits 14..8; top-right horizontal (8,n-8..n-1)=bits 7..0
    for (let i = 0; i <= 6; i++) {
      grid[n - 1 - i]![8] = fmtBit(14 - i);
    }
    for (let i = 0; i <= 7; i++) {
      grid[8]![n - 8 + i] = fmtBit(7 - i);
    }

    const score = scoreMatrix(grid, n);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestGrid = grid;
    }
  }
  void bestMask;
  return bestGrid.map((r) => new Uint8Array(r));
}

function scoreMatrix(grid: number[][], n: number): number {
  let penalty = 0;
  for (let r = 0; r < n; r++) {
    let runColor = grid[r]![0]!;
    let runLen = 1;
    let cRunColor = grid[0]![r]!;
    let cRunLen = 1;
    for (let c = 1; c < n; c++) {
      if (grid[r]![c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = grid[r]![c]!;
        runLen = 1;
      }
      if (grid[c]![r] === cRunColor) {
        cRunLen++;
      } else {
        if (cRunLen >= 5) penalty += 3 + (cRunLen - 5);
        cRunColor = grid[c]![r]!;
        cRunLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
    if (cRunLen >= 5) penalty += 3 + (cRunLen - 5);
  }
  return penalty;
}

export function renderQrSvg(content: string): string {
  const matrix = buildQrMatrix(content);
  const n = matrix.length;
  const quiet = 4;
  const total = n + quiet * 2;
  const paths: string[] = [];

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r]![c] === 1) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="256" height="256" shape-rendering="crispEdges" role="img" aria-label="QR code">
  <rect width="${total}" height="${total}" fill="#FFFFFF"/>
  <path d="${paths.join('')}" fill="#09090B"/>
</svg>\n`;
}
