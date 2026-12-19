// ============================================================================
// BỘ TẠO MÃ QR VECTOR SVG THUẦN JAVASCRIPT (CHUẨN ISO/IEC 18004 - MỨC SỬA LỖI L)
// Hoạt động 100% offline, in nhiệt K80 siêu sắc nét không vỡ hạt
// Hỗ trợ tự động chọn Version 1..10 (tối đa 271 byte UTF-8 URL)
// ============================================================================

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(function initGaloisField() {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecCount) {
  let poly = [1];
  for (let i = 0; i < ecCount; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ res[0];
    for (let j = 0; j < ecCount - 1; j += 1) {
      res[j] = res[j + 1] ^ gfMul(gen[j + 1], factor);
    }
    res[ecCount - 1] = gfMul(gen[ecCount], factor);
  }
  return res;
}

// Bảng thông số chuẩn ISO/IEC 18004 cho Error Correction Level L (Version 1..10)
// [totalCodewords, ecPerBlock, blocksGroup1, dataPerBlock1, blocksGroup2, dataPerBlock2, alignPositions]
const VERSION_TABLE_L = {
  1:  [26,  7,  1, 19, 0, 0,  []],
  2:  [44,  10, 1, 34, 0, 0,  [6, 18]],
  3:  [70,  15, 1, 55, 0, 0,  [6, 22]],
  4:  [100, 20, 1, 80, 0, 0,  [6, 26]],
  5:  [134, 26, 1, 108, 0, 0, [6, 30]],
  6:  [172, 18, 2, 68, 0, 0,  [6, 34]],
  7:  [196, 20, 2, 78, 0, 0,  [6, 22, 38]],
  8:  [242, 24, 2, 97, 0, 0,  [6, 24, 42]],
  9:  [292, 30, 2, 116, 0, 0, [6, 26, 46]],
  10: [346, 18, 2, 68, 2, 69, [6, 28, 50]]
};

function selectVersion(byteLen) {
  for (let v = 1; v <= 10; v += 1) {
    const [, , b1, d1, b2, d2] = VERSION_TABLE_L[v];
    const capacityBytes = b1 * d1 + b2 * d2;
    const headerBits = 4 + (v <= 9 ? 8 : 16);
    const neededBytes = Math.ceil((headerBits + byteLen * 8) / 8);
    if (neededBytes <= capacityBytes) return v;
  }
  throw new Error('Nội dung mã QR vượt quá dung lượng tối đa hỗ trợ (Version 10).');
}

function encodeDataCodewords(bytes, version) {
  const [, , b1, d1, b2, d2] = VERSION_TABLE_L[version];
  const totalDataCodewords = b1 * d1 + b2 * d2;
  const bits = [];

  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1);
    }
  };

  // Mode indicator: Byte mode (0100)
  pushBits(0b0100, 4);
  // Character count indicator
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  // Payload bytes
  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i], 8);
  }
  // Terminator (up to 4 zeros)
  const maxBits = totalDataCodewords * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  pushBits(0, termLen);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) b = (b << 1) | bits[i + j];
    codewords.push(b);
  }
  // Pad bytes alternating 0xEC, 0x11
  let padIdx = 0;
  while (codewords.length < totalDataCodewords) {
    codewords.push(padIdx % 2 === 0 ? 0xec : 0x11);
    padIdx += 1;
  }
  return codewords;
}

function buildFinalCodewords(dataCodewords, version) {
  const [, ecPerBlock, b1, d1, b2, d2] = VERSION_TABLE_L[version];
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;

  for (let i = 0; i < b1; i += 1) {
    const block = dataCodewords.slice(offset, offset + d1);
    offset += d1;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, ecPerBlock));
  }
  for (let i = 0; i < b2; i += 1) {
    const block = dataCodewords.slice(offset, offset + d2);
    offset += d2;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, ecPerBlock));
  }

  const out = [];
  const maxDataLen = Math.max(d1, d2);
  for (let i = 0; i < maxDataLen; i += 1) {
    for (let b = 0; b < dataBlocks.length; b += 1) {
      if (i < dataBlocks[b].length) out.push(dataBlocks[b][i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (let b = 0; b < ecBlocks.length; b += 1) {
      out.push(ecBlocks[b][i]);
    }
  }
  return out;
}

function computeFormatBits(maskPattern) {
  // EC Level L = 01 (2 bits) + maskPattern (3 bits)
  const data = (0b01 << 3) | maskPattern;
  let rem = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version) {
  let rem = version << 12;
  const poly = 0x1f25;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 12);
  }
  return (version << 12) | rem;
}

function createQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  const version = selectVersion(bytes.length);
  const size = version * 4 + 17;
  const [, , , , , , alignPos] = VERSION_TABLE_L[version];

  const dataCodewords = encodeDataCodewords(bytes, version);
  const finalCodewords = buildFinalCodewords(dataCodewords, version);

  const matrix = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const isFunction = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      matrix[r][c] = val ? 1 : 0;
      isFunction[r][c] = 1;
    }
  };

  // Finder patterns + separators
  const drawFinder = (top, left) => {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const rr = top + r;
        const cc = left + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r === 0 || r === 6 || c === 0 || c === 6);
        const inInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setFunc(rr, cc, inOuter || inInner);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  for (let i = 0; i < alignPos.length; i += 1) {
    for (let j = 0; j < alignPos.length; j += 1) {
      const rCenter = alignPos[i];
      const cCenter = alignPos[j];
      if (isFunction[rCenter][cCenter]) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(rCenter + dr, cCenter + dc, dist !== 1);
        }
      }
    }
  }

  // Dark module
  setFunc(size - 8, 8, 1);

  // Reserve format info areas
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      isFunction[8][i] = 1;
      isFunction[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    isFunction[8][size - 1 - i] = 1;
    isFunction[size - 1 - i][8] = 1;
  }

  // Version info areas (Version >= 7)
  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const bit = (vBits >>> i) & 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits (using Mask 0: (r + c) % 2 === 0)
  const maskPattern = 0;
  let bitIdx = 0;
  const totalBits = finalCodewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const c = right - j;
        if (isFunction[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (finalCodewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx += 1;
        }
        const masked = ((r + c) % 2 === 0) ? (bit ^ 1) : bit;
        matrix[r][c] = masked;
      }
    }
    upward = !upward;
  }

  // Write format info bits
  const fmt = computeFormatBits(maskPattern);
  for (let i = 0; i <= 5; i += 1) setFunc(8, i, (fmt >>> (14 - i)) & 1);
  setFunc(8, 7, (fmt >>> 8) & 1);
  setFunc(8, 8, (fmt >>> 7) & 1);
  setFunc(7, 8, (fmt >>> 6) & 1);
  for (let i = 0; i <= 5; i += 1) setFunc(5 - i, 8, (fmt >>> (5 - i)) & 1);

  for (let i = 0; i < 7; i += 1) setFunc(size - 1 - i, 8, (fmt >>> (14 - i)) & 1);
  for (let i = 0; i < 8; i += 1) setFunc(8, size - 8 + i, (fmt >>> (7 - i)) & 1);

  return matrix;
}

/**
 * Tạo chuỗi SVG mã QR sắc nét cho in nhiệt K80
 */
export function generateQrSvg(text, pixelSize = 76) {
  const matrix = createQrMatrix(text);
  const size = matrix.length;
  const quiet = 2;
  const total = size + quiet * 2;
  const rects = [];

  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (matrix[r][c] === 1) {
        rects.push(`<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1"/>`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pixelSize}" height="${pixelSize}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="Mã QR đánh giá dịch vụ"><rect width="${total}" height="${total}" fill="#ffffff"/><g fill="#000000">${rects.join('')}</g></svg>`;
}
