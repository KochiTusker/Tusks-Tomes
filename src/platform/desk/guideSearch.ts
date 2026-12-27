// Finds the right part of the right guide from the words a person would use.
// Everything happens here in the page: the guides are already loaded, and what
// is typed goes nowhere.

/** One user guide, as the app's server lists it. */
export interface Guide {
  slug: string;
  title: string;
  /** Where it is in the repository, which is what its links are written from. */
  path: string;
  /** What it helps with, in one line. */
  about: string;
  /** Everyday words for it that the guide itself doesn't use. Between commas, a
   *  whole question: typed just so, it finds this guide first. */
  words?: string;
  /** The day its writing last changed, such as "22 December 2026". */
  edited?: string;
  /** The app version it was last checked against. */
  checked?: string;
  /** The whole guide, in Markdown. */
  content: string;
}

/** Guides for one thing someone is trying to do. */
export interface GuideGroup {
  title: string;
  about: string;
  /** Guides about the app rather than using it: found last. */
  last?: boolean;
  guides: Guide[];
}

export interface Found {
  guide: Guide;
  /** The heading to open it at, or null for its start. */
  section: string | null;
  /** The passage that matched. */
  text: string;
}

/** Words that mean the same to someone asking. Typing any one also looks for
 *  the others. Only what is true of both apps; a guide's own go in `words`. */
const SAME = [
  "cost price pay money bill expensive cheap cheapest spend",
  "free|no cost",
  "graphics card|gpu|video card|nvidia|amd|vram",
  "install setup|set up|download|get started",
  "uninstall remove|get rid|delete",
  "update upgrade|newest version|latest version|new version",
  "ai|llm|model|provider|chatbot",
  "chatgpt|openai|gpt|codex",
  "claude|anthropic",
  "gemini|google ai",
  "api key|key|password|token",
  "offline|without internet|no internet|local",
  "slow|speed|fast|long time|forever",
  "stopped|stuck|froze|frozen|stalled|paused|halfway|hang",
  "crash|error|broken|fail|wrong|problem|doesn't work|not working|won't start|won't open|isn't working|troubleshooting",
  "computer|laptop|pc|machine",
  "new computer|new laptop|new pc|another computer|move it",
  "phone|tablet|mobile|ipad|another device|wi-fi|network|lan",
  "speaking|talking|speaker|who said",
  "private|privacy|safe|security|secure|leaves|uploaded",
  "secret|spoiler|hidden|hide",
  "notes|lore|documents|obsidian",
  "save|saved|stored|kept|location",
  "folder|directory",
  "back up|backup",
  "disappeared|vanished|gone|missing|lost|lose",
  "restore|bring back|get back|recover",
  "edit|fix a mistake|correct|rewrite|change what",
  "share|send|show my players",
  "limit|cap|quota|rate limit",
  "made up|makes up|making up|invented|hallucinate|isn't real|not real|not true|wrong answer|guess",
  "turn off|turn it off|switch off|switch it off|pause|for a while|for a bit",
  "from home|from their own house|own house|somewhere else|other people|friends",
  "story|chronicle",
  "shorter|too long|condense",
  "personality|persona|voice|tone",
  "isn't answering|not answering|never replies|no reply|ignores|doesn't respond|not responding|silent",
  "bug report|report a bug|send feedback|ask for help",
  "command line|terminal|command prompt|powershell",
  "dm|gm|dungeon master|game master",
].map(line => (line.includes("|") ? line.split("|").flatMap(p => (p.includes(" ") && /^(install|uninstall|update)/.test(p) ? p.split(" ") : [p])) : line.split(" ")));

const SMALL = new Set(
  "a an and are as at be been but by can could did do does doing for from get go had has have how i if in into instead is isnt it its just know let like make me my of on or our out please really so than that the their them then there these they this to too tusk up us use using want was we what when where which who why will with wont would you your dont doesnt im".split(" ").map(word => stem(word)),
);

/** Small words that turn the next one round. */
const NOT = new Set(["wont", "dont", "doesnt", "isnt", "not", "no"].map(word => stem(word)));

function stem(word: string): string {
  if (word.length < 4) return word;
  const w = word.replace(/ies$/, "y").replace(/(?<=[^s])s$/, "").replace(/(?<=\w{3})(ing|ed)$/, "");
  return w.replace(/(.)\1$/, "$1").replace(/e$/, "");
}

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/\bhalf way\b/g, "halfway")
    .match(/[\p{L}\p{N}]+/gu)
    ?.map(stem) ?? [];

/** Parts that only point elsewhere: whatever they mention is answered in the
 *  guide they link to. */
const POINTERS = /^(next( steps)?|where to go next|see also)$/i;

const inOrder = (all: readonly string[]) => ` ${all.join(" ")} `;

/** Markdown as someone reads it. */
const plain = (md: string) =>
  md
    .replace(/<[^>]+>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/^[\s>]+(\[!\w+\])?|^\|[\s:|-]+$/gm, " ")
    .replace(/[*`]/g, "")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** A heading's letters and digits, which is all that its words on the page and
 *  the end of a link to it have in common. */
export const sameHeading = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

interface Section {
  guide: Guide;
  heading: string | null;
  text: string;
  /** How much each word counts here. */
  weight: Map<string, number>;
  /** How much it counts anywhere in this guide, from what the guide is about. */
  whole: Map<string, number>;
  length: number;
  /** The words in order, to tell "won't start" from "start". */
  headingLine: string;
  textLine: string;
}

function sectionsOf(guide: Guide): Section[] {
  const parts: Array<{ level: number; heading: string | null; lines: string[] }> = [{ level: 1, heading: null, lines: [] }];
  let fenced = false;
  let titled = false;
  for (const line of guide.content.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      continue;
    }
    const md = !fenced && line.match(/^(#{1,4})\s+(.+)/);
    const summary = !fenced && !md && line.match(/<summary>(.*?)<\/summary>/);
    if (md && md[1] === "#" && !titled) titled = true;
    else if (md) parts.push({ level: md[1].length, heading: plain(md[2]), lines: [] });
    else if (summary) parts.push({ level: 2, heading: plain(summary[1]), lines: [] });
    else if (!/^<sub>Last /.test(line)) parts[parts.length - 1].lines.push(line);
  }
  const tally = (from: ReadonlyArray<readonly [text: string, times: number]>) => {
    const weight = new Map<string, number>();
    for (const [text, times] of from) for (const word of words(text)) weight.set(word, (weight.get(word) ?? 0) + times);
    return weight;
  };
  const whole = new Map([...words(`${guide.about} ${guide.words ?? ""}`).map(word => [word, 0.7] as const), ...words(guide.title).map(word => [word, 1] as const)]);
  const above: string[] = [];
  return parts.filter(({ heading }) => !POINTERS.test(heading ?? "")).map(({ level, heading, lines }) => {
    above.length = Math.min(above.length, level);
    const text = plain(lines.map(line => line.replace(/^[ >]*([-+*]|\d+\.) /, "")).join("\n"));
    const weight = tally([[text, 1], [heading ?? guide.title, 6], [above.filter(Boolean).join(" "), 1]]);
    above[level] = heading ?? "";
    return { guide, heading, text, weight, whole, length: words(text).length, headingLine: inOrder(words(heading ?? guide.title)), textLine: inOrder(words(text)) };
  });
}

/** Everything a word that was typed could stand for, and how closely. */
function meanings(asked: string, known: Map<string, number>): Array<Map<string, number>> {
  const typed = words(asked);
  const kept = typed.filter(word => !SMALL.has(word));
  const terms = (kept.length ? kept : typed).map(word => new Map([[word, 1]]));
  const line = inOrder(typed);
  for (const group of SAME) {
    for (const phrase of group) {
      const said = words(phrase);
      if (!line.includes(inOrder(said))) continue;
      // "graphics card" is one idea: its words share what they could mean.
      const mine = terms.filter(term => said.includes([...term.keys()][0]));
      for (const other of group) {
        if (other === phrase) continue;
        const parts = words(other).filter(word => !SMALL.has(word));
        for (const term of mine) for (const word of parts) if (!term.has(word)) term.set(word, 0.6 / parts.length);
      }
    }
  }
  for (const term of terms) {
    const word = [...term.keys()][0];
    if (known.has(word) || word.length < 3) continue;
    for (const candidate of known.keys()) {
      if (candidate.startsWith(word)) term.set(candidate, 0.8);
      else if (word.length > 4 && oneSlip(word, candidate)) term.set(candidate, 0.7);
    }
  }
  return terms;
}

/** Whether two words are one letter missed, added, changed or swapped apart. */
function oneSlip(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y || x === y.slice(1) || x.slice(1) === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

function snippet(text: string, terms: Array<Map<string, number>>): string {
  const sentences = text.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$|[.!?]+)/g) ?? [text];
  let best = 0;
  let from = 0;
  sentences.forEach((sentence, i) => {
    const here = new Set(words(sentence));
    const score = terms.reduce((sum, term) => sum + Math.max(0, ...[...term].map(([w, v]) => (here.has(w) ? v : 0))), 0);
    if (score > best) [best, from] = [score, i];
  });
  const out = sentences.slice(from).join("").trim();
  return out.length > 180 ? `${out.slice(0, 180).replace(/\s+\S*$/, "")}…` : out;
}

/** A search over these guides. Reading them once is most of the work, so keep
 *  what this returns. */
export function guideSearch(groups: readonly GuideGroup[]): (asked: string) => Found[] {
  const sections = groups.flatMap(group => group.guides).flatMap(sectionsOf);
  const last = new Set(groups.filter(group => group.last).flatMap(group => group.guides));
  const known = new Map<string, number>();
  for (const { weight, whole } of sections) {
    for (const word of whole.keys()) if (!known.has(word)) known.set(word, 0);
    for (const word of weight.keys()) known.set(word, (known.get(word) ?? 0) + 1);
  }
  const usual = sections.reduce((sum, s) => sum + s.length, 0) / Math.max(1, sections.length);

  return asked => {
    const terms = meanings(asked, known);
    if (!terms.length) return [];
    const typed = words(asked);
    const pairs = typed.slice(1).flatMap((word, i) => ([typed[i], word].every(w => NOT.has(w) || !SMALL.has(w)) ? [inOrder([typed[i], word])] : []));
    const best = new Map<string, { score: number; section: Section }>();
    for (const section of sections) {
      let score = 0;
      let met = 0;
      for (const term of terms) {
        let most = 0;
        for (const [word, close] of term) {
          const times = section.weight.get(word) ?? 0;
          const whole = section.whole.get(word) ?? 0;
          if (!times && !whole) continue;
          const rare = Math.log(1 + sections.length / Math.max(1, known.get(word)!));
          const here = (times * 2.2) / (times + 1.2 * (0.4 + (0.6 * section.length) / usual));
          most = Math.max(most, close * rare * (here + whole));
        }
        score += most;
        if (most) met++;
      }
      for (const pair of pairs) score += section.headingLine.includes(pair) ? 3 : section.textLine.includes(pair) ? 1 : 0;
      if (section.headingLine === inOrder(typed) || (typed.length > 2 && typed.some(word => !SMALL.has(word)) && section.headingLine.includes(inOrder(typed)))) score += 12;
      // One word that is in the guide's name asks for the guide, from its start.
      if (terms.length === 1 && section.heading === null && [...terms[0].keys()].some(word => (section.whole.get(word) ?? 0) >= 1)) score += 5;
      // A part that answers all of what was asked beats one that repeats a word.
      score *= (met / terms.length) ** 1.5 * (last.has(section.guide) ? 0.5 : 1);
      const so = best.get(section.guide.slug);
      if (score > 0 && (!so || score > so.score)) best.set(section.guide.slug, { score, section });
    }
    const ranked = [...best.values()].sort((a, b) => b.score - a.score);
    const top = ranked[0]?.score ?? 0;
    const listed = ({ words: own = "" }: Guide) => own.includes(",") && own.split(",").some(asks => inOrder(words(asks)) === inOrder(typed));
    ranked.sort((a, b) => Number(listed(b.section.guide)) - Number(listed(a.section.guide)));
    return ranked
      .filter(({ score, section }) => listed(section.guide) || score > top * 0.35)
      .slice(0, 8)
      .map(({ section }) => ({ guide: section.guide, section: section.heading, text: snippet(section.text || section.guide.about, terms) }));
  };
}
