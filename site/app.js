import { loadRewind, loadStats, RewindError, shareLink } from "./api.js";
import { buildCards, dateOf, longDate, MONTHS, number, plural } from "./cards.js";
import { pixels } from "./icons.js";
import { drawPoster } from "./image.js";
import { sound } from "./sound.js";

const $ = (selector) => document.querySelector(selector);
const home = $("#home"), story = $("#story"), stage = $(".stage"), progress = $(".progress");
const form = $("#form"), status = $("#status"), pause = $("#pause"), menu = $("#menu");
const LOGIN = /^[a-z\d][a-z\d_-]{0,38}$/i;
const FIRST_YEAR = 2008;

/** All text goes in as text nodes: names from GitHub are never parsed as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  const { vars = {}, ...rest } = props;
  Object.assign(node, rest);
  for (const [name, value] of Object.entries(vars)) node.style.setProperty(name, value);
  node.append(...children);
  return node;
}

const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const CARD_SECONDS = 8;
const REWIND_MS = calm ? 0 : 2200;
let cards = [], index = 0, summary = null, avatar = null, loading = null;

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

/** Pixel icon as a single SVG path. */
function pixelIcon(name, className) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("shape-rendering", "crispEdges");
  path.setAttribute("d", pixels(name).map(([x, y]) => `M${x} ${y}h1v1h-1z`).join(""));
  svg.append(path);
  return svg;
}

/** The profile picture, or null. Loaded with CORS so it can also go into the image. */
async function loadAvatar(address) {
  try {
    const url = new URL(address);
    if (url.origin !== "https://avatars.githubusercontent.com") return null;
    url.searchParams.set("s", "320");
    const img = el("img", { crossOrigin: "anonymous", alt: "", className: "avatar", src: url.href });
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

/** On-screen display: what the recorder is doing, and the tape counter. */
const osd = {
  seconds: 0, speed: 0,
  set(name, label, speed) {
    $("#mode").replaceChildren(icon(name), label);
    sound.mode(name);
    this.speed = speed;
  },
  draw() {
    const t = Math.max(0, Math.floor(this.seconds));
    const pad = (n) => String(n).padStart(2, "0");
    $("#counter").textContent = `${Math.floor(t / 3600)}:${pad(Math.floor(t / 60) % 60)}:${pad(t % 60)}`;
  },
};
setInterval(() => {
  if (!osd.speed) return;
  osd.seconds += osd.speed / 10;
  osd.draw();
}, 100);

/** Counts up to the value. Screen readers get the final number only. */
function counting(value) {
  const text = number(value);
  const shown = el("span", { ariaHidden: "true" }, calm ? text : "0");
  if (!calm) {
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, Math.max(0, now - start) / 1300);
      shown.textContent = number(Math.round(value * (1 - (1 - t) ** 3)));
      if (t < 1 && shown.isConnected) requestAnimationFrame(tick);
    };
    setTimeout(() => requestAnimationFrame(tick));
  }
  return el("p", { className: "big", vars: { "--len": Math.max(text.length, 3) } }, shown, el("span", { className: "sr" }, text));
}

/** `lit` of `total` blocks, switched on one after another. */
const blocks = (total, lit, delay) => Array.from({ length: total }, (_, i) =>
  el("i", i < lit ? { className: "on", vars: { "--i": delay(i) } } : {}));

const views = {
  opening: (card) => [
    ...(avatar ? [el("div", { className: "still" }, avatar)] : []),
    el("p", { className: "sticker", vars: { "--len": Math.max(card.big.length, 6) } }, card.big),
    el("p", { className: "note" }, card.note),
    el("div", { className: "pattern", ariaHidden: "true" }, ...["#c8c8c0", "#d8cb2a", "#2fc4c4", "#3cc458", "#d94bbd", "#dc4438", "#090b14"].map((c) => el("i", { vars: { "--c": c } }))),
  ],
  number: (card) => [counting(card.count), el("p", { className: "note" }, card.note)],
  words: (card) => [pixelIcon(card.icon, "emblem"), el("p", { className: "big words", vars: { "--len": Math.max(...card.big.split(" ").map((word) => word.length), 8) } }, card.big), el("p", { className: "note" }, card.note),
    ...(card.traits.length ? [el("ul", { className: "traits" }, ...card.traits.map((trait, i) => el("li", { className: "pop", vars: { "--i": 600 + i * 220 } }, trait)))] : [])],
  scenes: (card) => [el("dl", { className: "scenes" }, ...card.scenes.map(([value, label], i) =>
    el("div", { className: "pop", vars: { "--i": 400 + i * 450 } }, el("dt", {}, value), el("dd", {}, label))))],
  badges: (card) => {
    const delay = (i) => 350 + i * 170;
    sound.chime(card.badges.flatMap((badge, i) => (badge.unlocked ? [delay(i)] : [])));
    return [el("ul", { className: "badges" }, ...card.badges.map((badge, i) => {
    const progress = badge.unlocked ? number(badge.value) : `${number(badge.value)} / ${number(badge.goal)}`;
    return el("li", { className: badge.unlocked ? "unlocked" : "", vars: { "--i": delay(i) } },
      pixelIcon(badge.icon, "badge"),
      el("div", {}, el("strong", {}, badge.name), el("span", { className: "sr" }, badge.unlocked ? " (unlocked): " : " (locked): "),
        el("p", {}, `${progress} ${badge.unit}`),
        ...(badge.unlocked ? [] : [el("div", { className: "track", ariaHidden: "true" }, el("i", { vars: { width: `${(badge.value / badge.goal) * 100}%` } }))])));
    }))];
  },
  streak: (card) => [
    counting(card.count),
    el("div", { className: "frames", ariaHidden: "true", vars: { "--size": card.count <= 14 ? "2.6rem" : card.count <= 60 ? "1.5rem" : card.count <= 150 ? "1rem" : ".68rem" } },
      ...Array.from({ length: card.count }, (_, i) => el("i", { vars: { "--i": Math.round((i / card.count) * 1300) } }))),
    el("p", { className: "note" }, card.note),
  ],
  calendar(card) {
    const readout = el("p", { className: "readout", ariaHidden: "true" }, card.note);
    const max = Math.max(...card.days);
    const grid = el("div", { className: "year", ariaHidden: "true" });
    let month = -1;
    card.days.forEach((count, i) => {
      const date = dateOf(card.year, i);
      if (Number(date.slice(5, 7)) - 1 !== month) {
        month++;
        grid.append(el("b", { vars: { "grid-column": "1" } }, MONTHS[month].slice(0, 3)));
      }
      // Four steps on a square-root scale, so one huge day doesn't flatten the rest.
      const level = count ? 40 + 20 * (Math.ceil(Math.sqrt(count / max) * 4) - 1) : 0;
      grid.append(el("i", { vars: { "--level": `${level}%`, "--i": 400 + i * 6 }, onpointerenter: () => { readout.textContent = `${longDate(date)}: ${plural(count, "contribution")}`; } }));
    });
    grid.onpointerleave = () => { readout.textContent = card.note; };
    return [grid, readout, el("p", { className: "sr" }, card.note)];
  },
  meter(card) {
    const max = Math.max(...card.months), steps = 16;
    return [
      el("div", { className: "meter", ariaHidden: "true" }, ...card.months.map((count, m) => {
        const lit = count ? Math.max(1, Math.round((count / max) * steps)) : 0;
        return el("div", { className: m === card.peak ? "peak" : "", title: `${MONTHS[m]}: ${plural(count, "contribution")}` },
          el("span", {}, m === card.peak ? number(count) : ""), ...blocks(steps, lit, (i) => 400 + m * 60 + i * 45).reverse(), el("span", {}, MONTHS[m][0]));
      })),
      el("p", { className: "sr" }, card.months.map((count, i) => `${MONTHS[i]} ${number(count)}`).join(", ")),
      el("p", { className: "note" }, card.note),
    ];
  },
  shelf: (card) => [
    el("ol", { className: "shelf" }, ...card.rows.map((row, i) => el("li", { title: row.name, vars: { "--i": 300 + i * 130 } },
      el("div", { className: "spine" }, el("span", {}, row.name), el("span", {}, row.value)),
      el("div", { className: "amount", vars: { "--w": `${Math.max(row.size * 100, 1)}%` } })))),
    el("p", { className: "note" }, card.note),
  ],
  levels: (card) => [
    el("ol", { className: "levels" }, ...card.rows.map((row, r) => el("li", {},
      el("p", {}, el("span", {}, row.name), el("span", {}, row.value)),
      el("div", { ariaHidden: "true" }, ...blocks(20, Math.max(1, Math.round(row.size * 20)), (i) => 400 + r * 180 + i * 40))))),
    el("p", { className: "note" }, card.note),
  ],
  menu: (card) => [el("dl", { className: "menu" }, ...card.stats.map(([label, value], i) =>
    el("div", { className: "pop", vars: { "--i": 450 + i * 280 } }, el("dt", {}, label), el("dd", {}, value))))],
  poster() {
    const slot = el("div");
    poster().then((canvas) => slot.append(canvas));
    return [slot];
  },
};

/** The summary image. Drawn once per rewind, when it's first needed. */
let drawn = null;
function poster() {
  const s = summary;
  return (drawn ??= drawPoster(s, avatar).then((canvas) => {
    canvas.className = "poster";
    canvas.role = "img";
    canvas.ariaLabel = `Summary image: ${s.login}, ${s.year}, ${plural(s.total, "contribution")}`;
    return canvas;
  }));
}

function show(next) {
  if (next < 0 || next >= cards.length) return;
  index = next;
  sound.skip();
  const card = cards[index];
  document.body.dataset.screen = card.screen;
  stage.replaceChildren(el("article", { className: "card" }, el("h2", {}, card.title), ...views[card.kind](card)));
  stage.scrollTop = 0;
  const last = index === cards.length - 1;
  progress.replaceChildren(...cards.map((_, i) => el("span", { className: i < index || (last && i === index) ? "done" : i === index ? "now" : "" })));
  $("#prev").disabled = index === 0;
  $("#next").disabled = last;
  story.classList.toggle("ended", last);
  showPause();
  osd.seconds = index * CARD_SECONDS;
  osd.draw();
  updateMode();
}

function updateMode() {
  if (index === cards.length - 1) osd.set("stop", "Stop", 0);
  else if (calm) osd.set("play", "Play", 0);
  else if (story.classList.contains("paused")) osd.set("pause", "Pause", 0);
  else osd.set("play", "Play", 1);
}

/** One key: pauses, plays, and at the end of the tape starts it again. */
function showPause() {
  const ended = story.classList.contains("ended"), paused = story.classList.contains("paused");
  pause.replaceChildren(icon(ended || paused ? "play" : "pause"), ended ? "Replay" : paused ? "Play" : "Pause");
}

function setPaused(paused) {
  story.classList.toggle("paused", paused);
  showPause();
  if (cards.length) updateMode();
}

function goHome(message = "") {
  if (menu.matches(":popover-open")) menu.hidePopover();
  cards = [];
  story.hidden = true;
  home.hidden = false;
  document.body.classList.remove("rewinding");
  $("#go").disabled = false;
  $("#go span").textContent = "Rewind";
  status.textContent = message;
  document.body.dataset.screen = "blue";
  osd.seconds = 0;
  osd.draw();
  osd.set("stop", "Stop", 0);
  document.title = "Github Rewind";
}

async function play(login, year) {
  loading?.abort();
  const mine = (loading = new AbortController());
  goHome();
  document.body.classList.add("rewinding");
  osd.seconds = 7200;
  osd.set("rew", "Rew", calm ? 0 : -900);
  $("#go").disabled = true;
  $("#go span").textContent = "Rewinding…";
  try {
    const [[result, picture]] = await Promise.all([
      loadRewind(login, year, mine.signal).then(async (s) => [s, await Promise.race([loadAvatar(s.avatarUrl), new Promise((resolve) => setTimeout(resolve, 3000, null))])]),
      new Promise((resolve) => setTimeout(resolve, REWIND_MS)),
    ]);
    if (mine.signal.aborted) return;
    summary = result;
    avatar = picture;
    drawn = null;
    cards = buildCards(summary);
    document.body.classList.remove("rewinding");
    home.hidden = true;
    story.hidden = false;
    document.title = `${summary.login}'s ${year} · Github Rewind`;
    show(0);
    setPaused(false);
    $("#next").focus({ focusVisible: false });
  } catch (error) {
    if (mine.signal.aborted) return;
    if (!(error instanceof RewindError)) console.error(error);
    goHome((error instanceof RewindError ? error : new RewindError("error")).message);
    $("#login").focus();
  }
}

/** The address is the state: ?u=name&y=2026 */
function route() {
  const params = new URLSearchParams(location.search);
  const login = (params.get("u") ?? "").trim().replace(/^@/, "");
  const year = Number(params.get("y") ?? $("#year").value);
  if (!login) { loading?.abort(); return goHome(); }
  document.head.append(el("meta", { name: "robots", content: "noindex" }));
  $("#login").value = login;
  if (!LOGIN.test(login)) return goHome("That isn't a valid GitHub username.");
  if (![...$("#year").options].some((o) => Number(o.value) === year)) return goHome(`Pick a year from ${FIRST_YEAR} on.`);
  $("#year").value = String(year);
  play(login, year);
}

const now = new Date();
for (let y = now.getUTCFullYear(); y >= FIRST_YEAR; y--) $("#year").append(el("option", { value: y }, String(y)));
if (now.getUTCMonth() === 0) $("#year").value = String(now.getUTCFullYear() - 1);

form.onsubmit = (event) => {
  event.preventDefault();
  const login = $("#login").value.trim().replace(/^@/, "");
  history.pushState(null, "", `?${new URLSearchParams({ u: login, y: $("#year").value })}`);
  route();
};
$("#prev").onclick = () => show(index - 1);
$("#next").onclick = () => show(index + 1);
$("#exit").onclick = () => { history.pushState(null, "", location.pathname); route(); $("#login").focus(); };
pause.onclick = () => {
  if (!story.classList.contains("ended")) return setPaused(!story.classList.contains("paused"));
  setPaused(false);
  show(0);
};
progress.addEventListener("animationend", () => show(index + 1));

// Sound starts with the first click or key press. Anything else would be blocked anyway.
function showSound() {
  $("#sound").replaceChildren(icon(sound.muted ? "muted" : "sound"), sound.muted ? "Unmute" : "Mute");
}
$("#sound").onclick = () => { sound.setMuted(!sound.muted); showSound(); };
for (const type of ["pointerup", "keydown"]) addEventListener(type, (event) => { if (!event.target.closest?.("#sound")) sound.unlock(); }, { capture: true });
showSound();
if (!sound.muted) setTimeout(() => sound.prepare().catch(() => {}), 300);

// Share menu: the tape waits while it's open.
let resume = false, closedByTap = false;
menu.addEventListener("toggle", (event) => {
  if (event.newState === "open") {
    resume = !story.classList.contains("paused");
    setPaused(true);
    const text = `${summary.login}'s ${summary.year} on GitHub: ${plural(summary.total, "contribution")}. Be kind, rewind.`;
    $("#share-x").href = `https://x.com/intent/post?${new URLSearchParams({ text, url: shareLink(summary) })}`;
    $("#share-linkedin").href = `https://www.linkedin.com/sharing/share-offsite/?${new URLSearchParams({ url: shareLink(summary) })}`;
    $("#copy").textContent = "Copy link";
  } else if (resume && !story.hidden) setPaused(false);
});
$("#save").onclick = async () => {
  const { login, year } = summary;
  (await poster()).toBlob((blob) => {
    const url = URL.createObjectURL(blob);
    el("a", { href: url, download: `github-rewind-${login}-${year}.png` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
};
$("#copy").onclick = async () => {
  try { await navigator.clipboard.writeText(shareLink(summary)); $("#copy").textContent = "Link copied"; }
  catch { $("#copy").textContent = "Couldn't copy"; }
};

stage.onpointerdown = () => { closedByTap = menu.matches(":popover-open"); };
stage.onclick = (event) => {
  if (closedByTap) { closedByTap = false; return; }
  if (event.target.closest("button, a, canvas")) return;
  show(index + (event.clientX < innerWidth * 0.35 ? -1 : 1));
};
addEventListener("keydown", (event) => {
  if (story.hidden || menu.matches(":popover-open") || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === "ArrowRight") show(index + 1);
  else if (event.key === "ArrowLeft") show(index - 1);
  else if (event.key === "Escape") $("#exit").click();
  else if (event.key.toLowerCase() === "m") $("#sound").click();
});
addEventListener("visibilitychange", () => { if (document.hidden && !story.hidden) setPaused(true); });
addEventListener("popstate", route);
route();

loadStats().then((stats) => {
  if (stats?.rewinds) $("#stats").textContent = `Tapes so far: ${plural(stats.rewinds, "rewind")} for ${stats.people === 1 ? "1 person" : `${number(stats.people)} people`}.`;
});
