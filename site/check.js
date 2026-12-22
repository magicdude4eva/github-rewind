// Cloudflare Turnstile: a bot check that most people never see. Off while the key is empty.
const SITE_KEY = "";
const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let ready;
let widget;
let settle = () => {};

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
      settle = resolve;
      setTimeout(resolve, 30_000, null);
      widget ??= turnstile.render("#check", {
        sitekey: SITE_KEY, action: "rewind", theme: "dark", appearance: "interaction-only", execution: "execute", retry: "never",
        callback: (token) => settle(token),
        "error-callback": () => { settle(null); return true; },
      });
      turnstile.reset(widget);
      turnstile.execute(widget);
    });
  } catch {
    return null;
  }
}
