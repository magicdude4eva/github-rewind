import { badges, number, plural, TYPES, MONTHS } from "./cards.js";
import { pixels } from "./icons.js";

const W = 1080, H = 1350, PAD = 72;
const NIGHT = "#090b14", BLUE = "#1424c8", WHITE = "#f4f4ec", STICKER = "#f3efe2", SHELL = "#17171c", YELLOW = "#f4e83c", GREEN = [82, 229, 110];
const SANS = "Archivo, system-ui, sans-serif", VCR = "VCR, monospace";

/** Draws the shareable summary as the cover of a video tape. */
export async function drawPoster(s, avatar) {
  await Promise.all(["900 40px Archivo", "40px Marker", "40px VCR"].map((font) => document.fonts.load(font))).catch(() => {});
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d");
  const rect = (x, y, w, h, fill) => { c.fillStyle = fill; c.fillRect(x, y, w, h); };
  const text = (value, x, y, size, { font = VCR, weight = 400, max = W - PAD - x, fill = WHITE, stretch = "normal", align = "left", fringe = 0 } = {}) => {
    c.fontStretch = stretch;
    c.textAlign = align;
    c.font = `${weight} ${size}px ${font}`;
    const width = c.measureText(value).width;
    if (width > max) c.font = `${weight} ${(size * max) / width}px ${font}`;
    if (fringe) {
      c.globalCompositeOperation = "lighter";
      c.fillStyle = "rgb(255 30 80 / .7)"; c.fillText(value, x + fringe, y);
      c.fillStyle = "rgb(0 225 255 / .7)"; c.fillText(value, x - fringe, y);
      c.globalCompositeOperation = "source-over";
    }
    c.fillStyle = fill;
    c.fillText(value, x, y);
  };

  rect(0, 0, W, H, NIGHT);

  // Test pattern with the handwritten label across it
  ["#c8c8c0", "#d8cb2a", "#2fc4c4", "#3cc458", "#d94bbd", "#dc4438", BLUE].forEach((color, i) => rect(Math.floor((i * W) / 7), 0, Math.ceil(W / 7), 330, color));
  c.save();
  c.translate(W / 2, 170);
  c.rotate(-0.035);
  rect(-436, -92, 880, 196, "rgb(0 0 0 / .45)");
  rect(-448, -104, 880, 196, STICKER);
  if (avatar) c.drawImage(avatar, -432, -88, 164, 164);
  const start = avatar ? -240 : -412;
  text(s.login, start, 40, 116, { font: "Marker, cursive", max: 190 - start, fill: SHELL });
  text(String(s.year), 400, 38, 104, { max: 160, fill: SHELL, align: "right" });
  c.restore();

  text(number(s.total), PAD, 560, 216, { font: SANS, weight: 900, stretch: "expanded", fill: YELLOW, fringe: 6 });
  text(s.total === 1 ? "contribution" : "contributions", PAD, 636, 64);

  // The year, one block per day
  const max = Math.max(1, ...s.calendar), columns = 61, size = (W - 2 * PAD) / columns;
  s.calendar.forEach((count, i) => {
    const level = count ? 0.4 + 0.2 * (Math.ceil(Math.sqrt(count / max) * 4) - 1) : 0;
    const mix = GREEN.map((value, k) => Math.round(value * level + [27, 32, 48][k] * (1 - level)));
    rect(PAD + (i % columns) * size, 680 + Math.floor(i / columns) * 30, size - 2, 27, `rgb(${mix})`);
  });

  const stats = [
    [s.longestStreak ? plural(s.longestStreak.days, "day") : "none", "Longest streak"],
    [s.busiestMonth ? MONTHS[s.busiestMonth - 1] : "none", "Loudest month"],
    [s.topLanguages[0]?.name ?? "none", "Top language"],
    [`${badges(s).filter((b) => b.unlocked).length} of ${badges(s).length}`, "Badges unlocked"],
  ];
  stats.forEach(([value, label], i) => {
    const y = 938 + i * 62;
    text(label, PAD, y, 58);
    text(value, W - PAD, y, 58, { fill: YELLOW, align: "right", max: 430 });
  });

  rect(0, 1172, W, H - 1172, BLUE);
  const [type, icon] = TYPES[s.type] ?? TYPES.builder;
  pixels(icon).forEach(([x, y]) => rect(PAD + x * 7, 1194 + y * 7, 7, 7, YELLOW));
  text(type, PAD + 108, 1258, 74, { font: SANS, weight: 900, stretch: "expanded", fringe: 3 });
  text("rewind.naschenweng.eu", PAD, 1318, 46);
  text("Be kind, rewind", W - PAD, 1318, 46, { align: "right", max: 400 });

  for (let y = 0; y < H; y += 4) rect(0, y, W, 1, "rgb(0 0 0 / .2)");
  return canvas;
}
