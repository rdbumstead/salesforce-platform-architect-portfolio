/**
 * @description       : Turns an agent reply into blocks the Ask bubble draws with for:each. The
 *                      reply is plain text that may use a small slice of markdown: paragraphs,
 *                      bullet lines that start with "- " or "* ", numbered lines that start with
 *                      "1. ", and inside a line **bold** and [text](https://address) links.
 *                      Everything else shows as the plain text it is. Nothing here builds HTML,
 *                      so a reply can never add markup to the page.
 *
 *                      A link becomes an anchor only when its address is https, carries no
 *                      sign-in details or port, and its host is one of LINK_HOSTS. Any other
 *                      link shows its text and drops its address. A bare https address in plain
 *                      text follows the same rules. It ends at a space, and trailing
 *                      punctuation or an unmatched closing bracket stays outside the link.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/19/2026
 **/

/**
 * The hosts the agent's actions return links for: my site, my GitHub, my LinkedIn and my
 * Trailblazer profile, which lives on salesforce.com.
 */
export const LINK_HOSTS = [
  "ryanbumstead.com",
  "www.ryanbumstead.com",
  "github.com",
  "www.github.com",
  "linkedin.com",
  "www.linkedin.com",
  "salesforce.com",
  "www.salesforce.com"
];

const BULLET = /^[-*] +(.*)$/;
const NUMBER = /^\d+\. +(.*)$/;
const INLINE = /\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)/g;

/** The address, cleaned, when it is an https link to an allowed host. Otherwise null. */
export function safeHref(address) {
  try {
    const url = new URL(String(address));
    if (url.protocol !== "https:") return null;
    if (url.username || url.password || url.port) return null;
    if (!LINK_HOSTS.includes(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function segment(kind, text, href, key) {
  return {
    key,
    text,
    href: href || null,
    isText: kind === "text",
    isBold: kind === "bold",
    isLink: kind === "link"
  };
}

const BARE = /https:\/\/[^\s<>"`]+/g;
const CLOSERS = { ")": "(", "]": "[", "}": "{" };

/** Drops the punctuation and unmatched closers a sentence puts after an address. */
function trimAddress(raw) {
  let address = raw;
  while (address.length) {
    const last = address[address.length - 1];
    if (".,;:!?".includes(last)) {
      address = address.slice(0, -1);
    } else if (CLOSERS[last]) {
      const opens = address.split(CLOSERS[last]).length - 1;
      const closes = address.split(last).length - 1;
      if (closes <= opens) break;
      address = address.slice(0, -1);
    } else if (last === "'" && address.split("'").length === 2) {
      address = address.slice(0, -1);
    } else {
      break;
    }
  }
  return address;
}

/** Splits one line into text, bold and link segments. Broken markup stays as plain text. */
export function parseInline(line) {
  const parts = [];
  const add = (kind, text, href) => {
    if (!text) return;
    const last = parts[parts.length - 1];
    if (kind === "text" && last && last.isText) {
      last.text += text;
      return;
    }
    parts.push(segment(kind, text, href, `g${parts.length}`));
  };
  // Plain text between markup. A bare https address on an allowed host becomes a link.
  const addPlain = (text) => {
    let from = 0;
    for (const match of text.matchAll(BARE)) {
      const address = trimAddress(match[0]);
      const href = safeHref(address);
      if (!href) continue;
      add("text", text.slice(from, match.index));
      add("link", address, href);
      from = match.index + address.length;
    }
    add("text", text.slice(from));
  };
  let at = 0;
  INLINE.lastIndex = 0;
  let found = INLINE.exec(line);
  while (found) {
    addPlain(line.slice(at, found.index));
    if (found[1] !== undefined) {
      add("bold", found[1]);
    } else {
      const href = safeHref(found[3]);
      if (href) add("link", found[2], href);
      else add("text", found[2]);
    }
    at = found.index + found[0].length;
    found = INLINE.exec(line);
  }
  addPlain(line.slice(at));
  return parts;
}

/**
 * The blocks for one reply. Each block has a key, three flags (isParagraph, isBullets,
 * isNumbers) and either segments (a paragraph) or items, each with segments (a list).
 */
export function parseReply(text) {
  const blocks = [];
  let open = null;
  const start = (kind) => {
    open = { kind, lines: [] };
    blocks.push(open);
  };
  String(text || "")
    .split(/\r?\n/)
    .forEach((raw) => {
      const line = raw.trim();
      if (!line) {
        open = null;
        return;
      }
      const bullet = BULLET.exec(line);
      const number = bullet ? null : NUMBER.exec(line);
      const kind = bullet ? "bullets" : number ? "numbers" : "paragraph";
      if (!open || open.kind !== kind) start(kind);
      open.lines.push(bullet ? bullet[1] : number ? number[1] : line);
    });
  return blocks.map((block, index) => {
    const key = `b${index}`;
    const flags = {
      isParagraph: block.kind === "paragraph",
      isBullets: block.kind === "bullets",
      isNumbers: block.kind === "numbers"
    };
    if (flags.isParagraph)
      return {
        key,
        ...flags,
        segments: parseInline(block.lines.join(" "))
      };
    return {
      key,
      ...flags,
      items: block.lines.map((line, at) => ({
        key: `${key}i${at}`,
        segments: parseInline(line)
      }))
    };
  });
}
