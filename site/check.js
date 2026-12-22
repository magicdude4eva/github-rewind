// Cloudflare Turnstile: a bot check that most people never see. Off while the key is empty.
const SITE_KEY = "0x4AAAAAAG8gK0B2ImlKmcVc";
const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let ready;
let widget;
let settle = () => {};
let timer;

/** Some visitors have to tick a box: show it, and give them time. */
function askVisitor() {
  clearTimeout(timer);
  document.querySelector("#status").textContent = "Please tick the box above, so we know you're not a bot.";
  document.querySelector("#check").scrollIntoView({ block: "center" });
}

const load = () =>
  (ready ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.onload = resolve;
    script.onerror = () => { ready = undefined; script.remove(); reject(new Error("Turnstile didn't load")); };
    document.head.append(script);
  }));

/** A new token for each request, because each works only once. Null if the check is off or fails. */
export async function checkToken() {
  if (!SITE_KEY) return null;
  try {
    await load();
    return await new Promise((resolve) => {
      settle(null);
      settle = resolve;
      clearTimeout(timer);
      timer = setTimeout(resolve, 30_000, null);
      widget ??= turnstile.render("#check", {
        sitekey: SITE_KEY, action: "rewind", theme: "dark", appearance: "interaction-only", execution: "execute", retry: "never",
        callback: (token) => settle(token),
        "before-interactive-callback": askVisitor,
        "after-interactive-callback": () => { document.querySelector("#status").textContent = ""; },
        "timeout-callback": () => settle(null),
        "error-callback": () => { settle(null); return true; },
      });
      turnstile.reset(widget);
      turnstile.execute(widget);
    });
  } catch {
    return null;
  }
}
