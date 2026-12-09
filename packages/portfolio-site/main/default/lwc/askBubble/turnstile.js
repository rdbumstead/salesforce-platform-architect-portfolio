/**
 * @description       : The Turnstile check before a chat starts. The widget renders into a
 *                      holder inside the open dialog, because a modal dialog makes the rest of
 *                      the page inert and a check that needs a click must stay reachable. Each
 *                      start gets a fresh token, because a token is good once. The site key is
 *                      the public one the static build writes into the page's site data.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/07/2026
 **/

export const API_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
export const TIMEOUT_MS = 20000;

let loading = null;

/** Test seam. */
export function resetTurnstile() {
  loading = null;
}

/** The public Turnstile site key from the page's site data, or null. */
export function siteKey(doc = document) {
  try {
    const node = doc.getElementById("site-data");
    const data = node ? JSON.parse(node.textContent) : null;
    const key = data && data.build ? data.build.turnstileSiteKey : null;
    return typeof key === "string" && key ? key : null;
  } catch {
    return null;
  }
}

function load(doc) {
  const win = doc.defaultView;
  if (win && win.turnstile) return Promise.resolve(win.turnstile);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = doc.createElement("script");
      script.src = API_URL;
      script.async = true;
      script.onload = () => resolve(doc.defaultView.turnstile);
      script.onerror = () => {
        loading = null;
        reject(new Error("Turnstile did not load"));
      };
      doc.head.appendChild(script);
    });
  }
  return loading;
}

/**
 * A fresh token, or null when there is no key, the script fails, the check fails or it takes
 * longer than TIMEOUT_MS.
 * @param {HTMLElement} holder where the widget may show itself
 * @returns {Promise<string|null>}
 */
export function turnstileToken(holder, doc = document) {
  const key = siteKey(doc);
  if (!key || !holder) return Promise.resolve(null);
  return load(doc)
    .then(
      (turnstile) =>
        new Promise((resolve) => {
          let widget;
          let timer;
          const finish = (token) => {
            clearTimeout(timer);
            try {
              if (widget !== undefined) turnstile.remove(widget);
            } catch {
              // A widget that is already gone needs nothing more.
            }
            resolve(typeof token === "string" && token ? token : null);
          };
          timer = setTimeout(() => finish(null), TIMEOUT_MS);
          widget = turnstile.render(holder, {
            sitekey: key,
            execution: "execute",
            appearance: "interaction-only",
            callback: (token) => finish(token),
            "error-callback": () => finish(null),
            "expired-callback": () => finish(null)
          });
          turnstile.execute(widget);
        })
    )
    .catch(() => null);
}
