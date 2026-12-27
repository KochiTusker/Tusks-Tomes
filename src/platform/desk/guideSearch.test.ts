import { describe, expect, it } from "vitest";
import { linkedGuide, resolvePath } from "./guideLinks";
import { guideSearch, sameHeading, type Guide } from "./guideSearch";

const guide = (path: string, title: string, content: string, more: Partial<Guide> = {}): Guide => ({ path, slug: path, title, about: "", content: `# ${title}\n\n<sub>Last edited 1 January 2026</sub>\n\n${content}`, ...more });

const cost = guide("docs/cost.md", "What it costs", "Intro.\n\n## A month of play\n\nFour sessions are about a pound.\n\n## Setting a cap\n\nStop at an amount you choose.");
const bot = guide("docs/bot.md", "Discord", "Add the bot.\n\n<details>\n<summary>The bot never replies</summary>\n\nTurn on **Message Content**.\n\n</details>\n\n```\n# not a heading about dragons\n```");
const history = guide("docs/log.md", "Changelog", "## The bot never replies\n\nFixed.");
const search = guideSearch([
  { title: "Use it", about: "", guides: [cost, bot] },
  { title: "About", about: "", last: true, guides: [history] },
]);
const first = (asked: string) => search(asked)[0];

describe("the guide search", () => {
  it("finds the part that answers, not just the guide", () => {
    expect(first("stop at an amount")).toMatchObject({ guide: cost, section: "Setting a cap", text: "Stop at an amount you choose." });
  });

  it("knows everyday words a guide doesn't use", () => {
    expect(first("how expensive is it")?.guide).toBe(cost);
    expect(first("it is not answering")).toMatchObject({ guide: bot, section: "The bot never replies" });
    expect(guideSearch([{ title: "", about: "", guides: [{ ...cost, words: "budget" }, bot] }])("budget")[0].guide.path).toBe(cost.path);
  });

  it("starts at the guide itself for one word of its name", () => {
    expect(first("costs")).toMatchObject({ guide: cost, section: null });
  });

  it("puts a guide first for a question written in its words, and still lists others", () => {
    const listed = guideSearch([{ title: "", about: "", guides: [bot, { ...cost, words: "budget, does the bot reply" }] }]);
    expect(listed("does the bot reply").map(found => found.guide.path)).toEqual([cost.path, bot.path]);
    expect(listed("the bot")[0].guide.path).toBe(bot.path);
  });

  it("finds a heading that is what was typed, small words and all", () => {
    const moved = guide("docs/moved.md", "Moved", "## Where did my story go? Where is it now?\n\nLook here.\n\n## A story\n\nStory, story.");
    expect(guideSearch([{ title: "", about: "", guides: [moved] }])("where did my story go")[0].section).toContain("Where did my story go");
  });

  it("forgives a slip and finds a word still being typed", () => {
    expect(first("disocrd")?.guide).toBe(bot);
    expect(first("discor")?.guide).toBe(bot);
  });

  it("puts guides about the app after guides to using it", () => {
    expect(search("bot never replies").map(found => found.guide)).toEqual([bot, history]);
  });

  it("finds nothing rather than something unrelated", () => {
    expect(search("zxqv")).toEqual([]);
    expect(search("  ?! ")).toEqual([]);
  });

  it("reads no code as a heading", () => {
    expect(first("dragons")).toMatchObject({ guide: bot, section: "The bot never replies" });
  });
});

describe("links between guides", () => {
  it("reads a link from where the guide is", () => {
    expect(resolvePath("docs/lore/a.md", "../b/c.md#part")).toBe("docs/b/c.md");
    expect(resolvePath("docs/a.md", "../../../x.md")).toBeNull();
    expect(resolvePath("docs/a.md", "https://example.com/x.md")).toBeNull();
  });

  it("opens a guide at the heading the link names, in this guide or another", () => {
    expect(linkedGuide(bot, "cost.md#setting-a-cap", [cost, bot])).toEqual({ guide: cost, section: "setting-a-cap" });
    expect(linkedGuide(bot, "#the-bot-never-replies", [cost, bot])).toEqual({ guide: bot, section: "the-bot-never-replies" });
    expect(linkedGuide(bot, "../LICENSE", [cost, bot])).toBeNull();
  });

  it("knows a heading from the end of a link to it", () => {
    expect(sameHeading("4. What's coming, and why")).toBe(sameHeading("4-whats-coming-and-why"));
  });
});
