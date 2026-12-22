import { withCommas, type Summary } from "./summary";

/**
 * The picture shown when a rewind is shared: 1200 x 630 pixels, drawn as 240 x 126 blocks.
 * Blocks and a palette keep it cheap enough for the 10 ms of CPU time on the free plan.
 */
const WIDTH = 240, HEIGHT = 126, SCALE = 5;
const COLORS = {
  night: 0x090b14, blue: 0x1424c8, sticker: 0xf4efdc, ink: 0x15151a, yellow: 0xe6d92e, cyan: 0x2fcaca, green: 0x3cc458,
  magenta: 0xd94bbd, red: 0xdc4438, white: 0xf5f5f0, empty: 0x1d2030, low: 0x1c5a31, mid: 0x2a8f45,
} as const;
type Color = keyof typeof COLORS;
const NAMES = Object.keys(COLORS) as Color[];
const INDEX = Object.fromEntries(NAMES.map((name, i) => [name, i])) as Record<Color, number>;

/** 5 x 7 letters: one byte per column, lowest bit at the top. */
const FONT: Record<string, string> = {
  "!": "00005f0000", "#": "147f147f14", "'": "0008070300", "(": "001c224100", ")": "0041221c00", "*": "2a1c7f1c2a", "+": "08083e0808",
  ",": "0050300000", "-": "0808080808", ".": "0060600000", "/": "2010080402", _: "4040404040",
  "0": "3e5149453e", "1": "00427f4000", "2": "7249494946", "3": "2141494d33", "4": "1814127f10",
  "5": "2745454539", "6": "3c4a494931", "7": "4121110907", "8": "3649494936", "9": "464949291e",
  A: "7c1211127c", B: "7f49494936", C: "3e41414122", D: "7f4141413e", E: "7f49494941", F: "7f09090901", G: "3e41415173",
  H: "7f0808087f", I: "00417f4100", J: "2040413f01", K: "7f08142241", L: "7f40404040", M: "7f021c027f", N: "7f0408107f",
  O: "3e4141413e", P: "7f09090906", Q: "3e4151215e", R: "7f09192946", S: "2649494932", T: "03017f0103", U: "3f4040403f",
  V: "1f2040201f", W: "3f4038403f", X: "6314081463", Y: "0304780403", Z: "6159494d43",
};

const textWidth = (text: string, size: number) => text.length * 6 * size - size;

function canvas() {
  const pixels = new Uint8Array(WIDTH * HEIGHT);
  const rect = (x: number, y: number, w: number, h: number, color: Color) => {
    for (let row = Math.max(0, y); row < Math.min(HEIGHT, y + h); row++) {
      pixels.fill(INDEX[color], row * WIDTH + Math.max(0, x), row * WIDTH + Math.min(WIDTH, x + w));
    }
  };
  const text = (value: string, x: number, y: number, size: number, color: Color) => {
    [...value.toUpperCase()].forEach((letter, i) => {
      const glyph = FONT[letter];
      if (!glyph) return;
      for (let column = 0; column < 5; column++) {
        const bits = parseInt(glyph.slice(column * 2, column * 2 + 2), 16);
        for (let row = 0; row < 7; row++) {
          if (bits & (1 << row)) rect(x + (i * 6 + column) * size, y + row * size, size, size, color);
        }
      }
    });
  };
  return { pixels, rect, text };
}

function draw(s: Summary | null): Uint8Array {
  const { pixels, rect, text } = canvas();
  // The label on the tape
  rect(8, 7, 224, 27, "sticker");
  (["yellow", "cyan", "green", "magenta", "red", "blue"] as const).forEach((color, i) => rect(8 + Math.round((i * 224) / 6), 29, i === 5 ? 37 : 38, 6, color));
  const name = s ? s.login : "Your name";
  const size = textWidth(name, 2) <= 164 ? 2 : 1;
  // The longest names (39 letters) need two lines.
  const lines = size === 1 ? [name.slice(0, 29), name.slice(29)].filter(Boolean) : [name];
  lines.forEach((line, i) => text(line, 14, size === 2 ? 11 : lines.length > 1 ? 11 + i * 9 : 15, size, "ink"));
  if (s) text(String(s.year), 226 - textWidth(String(s.year), size), size === 2 ? 11 : 15, size, "ink");

  if (s) {
    const total = withCommas(s.total);
    const scale = Math.min(4, Math.floor(126 / (total.length * 6)));
    // Colours slightly apart, as on a worn tape
    text(total, 7, 44, scale, "red");
    text(total, 9, 44, scale, "cyan");
    text(total, 8, 44, scale, "yellow");
    const days = s.longestStreak?.days ?? 0;
    text(s.total === 1 ? "contribution" : "contributions", 138, 44, 1, "white");
    if (days) text(`${days}-day streak`, 138, 54, 1, "yellow");
    text((s.topLanguages[0]?.name ?? "").slice(0, 16), 138, 64, 1, "cyan");
    // The year, one block per day
    const firstDay = new Date(Date.UTC(s.year, 0, 1)).getUTCDay();
    const max = s.busiestDay?.count ?? 1;
    const length = Date.UTC(s.year + 1, 0, 1) / 86_400_000 - Date.UTC(s.year, 0, 1) / 86_400_000;
    for (let day = 0; day < length; day++) {
      const count = s.calendar[day] ?? 0;
      const level = Math.sqrt(count / max);
      rect(12 + Math.floor((day + firstDay) / 7) * 4, 79 + ((day + firstDay) % 7) * 4, 3, 3, count === 0 ? "empty" : level > 0.66 ? "green" : level > 0.33 ? "mid" : "low");
    }
  } else {
    text("Github Rewind", 4, 50, 3, "red");
    text("Github Rewind", 6, 50, 3, "cyan");
    text("Github Rewind", 5, 50, 3, "white");
    text("Your year, on tape", 13, 84, 2, "yellow");
  }
  rect(0, 111, WIDTH, 15, "blue");
  text("rewind.naschenweng.eu", 8, 115, 1, "white");
  text("Be kind, rewind", 232 - textWidth("Be kind, rewind", 1), 115, 1, "white");
  return pixels;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < data.length + 8; i++) crc = CRC_TABLE[(crc ^ out[i]!) & 0xff]! ^ (crc >>> 8);
  view.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0);
  return out;
}

/** The fixed Huffman codes, already reversed because they are stored highest bit first. */
const CODES = Uint16Array.from({ length: 288 }, (_, n) => {
  let [code, count] = n < 144 ? [0x30 + n, 8] : n < 256 ? [0x190 + n - 144, 9] : n < 280 ? [n - 256, 7] : [0xc0 + n - 280, 8];
  let reversed = 0;
  for (; count > 0; count--, code >>= 1) reversed = (reversed << 1) | (code & 1);
  return reversed;
});

/**
 * Compresses runs of equal bytes (zlib format, fixed codes, RFC 1950 and 1951).
 * The picture has 756,000 bytes but only a few thousand runs, so this is far cheaper than CompressionStream.
 */
function zlibRuns() {
  const out = [0x78, 0x01];
  let bits = 0, used = 0, a = 1, b = 0;
  const put = (value: number, count: number) => {
    bits |= value << used;
    for (used += count; used >= 8; used -= 8) {
      out.push(bits & 255);
      bits >>>= 8;
    }
  };
  const symbol = (n: number) => put(CODES[n]!, n < 144 ? 8 : n < 256 ? 9 : n < 280 ? 7 : 8);
  /** Repeats the previous byte 3 to 258 times. */
  const repeat = (length: number) => {
    const l = length - 3;
    if (length === 258) symbol(285);
    else if (l < 8) symbol(257 + l);
    else {
      const extra = 29 - Math.clz32(l);
      symbol(261 + 4 * extra + ((l >> extra) & 3));
      put(l & ((1 << extra) - 1), extra);
    }
    put(0, 5);
  };
  put(0b011, 3);
  return {
    run(value: number, length: number) {
      b = (b + length * a + (value * length * (length + 1)) / 2) % 65521;
      a = (a + length * value) % 65521;
      symbol(value);
      for (length--; length >= 3; ) {
        const part = Math.min(258, length);
        repeat(part);
        length -= part;
      }
      while (length-- > 0) symbol(value);
    },
    end() {
      symbol(256);
      if (used) put(0, 8 - used);
      out.push(b >> 8, b & 255, a >> 8, a & 255);
      return Uint8Array.from(out);
    },
  };
}

/** A PNG of the rewind, or a general one without a name. */
export function picture(summary: Summary | null): Uint8Array {
  const pixels = draw(summary);
  const dark = NAMES.length;
  const zlib = zlibRuns();
  // Every line stores the difference to the one above (PNG filter 2), so repeated lines are zeros.
  for (let y = 0; y < HEIGHT; y++) {
    const row0 = y * WIDTH;
    zlib.run(2, 1);
    let value = 0, start = 0;
    for (let x = 0; x <= WIDTH; x++) {
      const next = x === WIDTH ? -1 : (pixels[row0 + x]! - (y ? pixels[row0 - WIDTH + x]! + dark : 0)) & 255;
      if (x && next !== value) {
        zlib.run(value, (x - start) * SCALE);
        start = x;
      }
      value = next;
    }
    for (let row = 2; row <= SCALE; row++) {
      zlib.run(2, 1);
      // The last line of each block is darker, like the lines of a TV.
      zlib.run(row === SCALE ? dark : 0, WIDTH * SCALE);
    }
  }
  const palette = new Uint8Array(dark * 6);
  NAMES.forEach((name, i) => {
    [16, 8, 0].forEach((shift, c) => {
      const value = (COLORS[name] >> shift) & 0xff;
      palette[i * 3 + c] = value;
      palette[(i + dark) * 3 + c] = Math.round(value * 0.8);
    });
  });
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, WIDTH * SCALE);
  new DataView(header.buffer).setUint32(4, HEIGHT * SCALE);
  header.set([8, 3, 0, 0, 0], 8);
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk("IHDR", header), chunk("PLTE", palette), chunk("IDAT", zlib.end()), chunk("IEND", new Uint8Array())];
  const png = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}
