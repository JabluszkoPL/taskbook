import {
  compareProbes,
  diceSimilarity,
  duplicateProbe,
  findSimilar,
  linkKey,
  similarWithin,
  titleKeys,
  titleSimilarity,
  titleWords,
} from "./similar";
import { emptyAttachment } from "./links";

const link = (url: string) => ({ ...emptyAttachment("link"), url });
const jira = (key: string, url = "") => ({
  ...emptyAttachment("jira"),
  key,
  url,
});

describe("titleWords", () => {
  it("folds case and accents and drops punctuation", () => {
    expect(titleWords("Zażółć GĘŚLĄ jaźń!")).toEqual([
      "zazolc",
      "gesla",
      "jazn",
    ]);
    expect(titleWords("Send the deck, please.")).toEqual([
      "send",
      "the",
      "deck",
      "please",
    ]);
  });

  it("drops URLs, mentions, tags, stage words, dates and times", () => {
    expect(
      titleWords(
        "Send deck to @jess #alpha /beta tomorrow 15:00 https://acme.example/x",
      ),
    ).toEqual(["send", "deck", "to"]);
    expect(titleWords("Call bank 20.12 at 9am")).toEqual(["call", "bank"]);
    expect(titleWords("Call bank on friday and 2026-12-20")).toEqual([
      "call",
      "bank",
      "and",
    ]);
  });

  it("keeps a Jira key as one word and repeated words once", () => {
    expect(titleWords("Review ABC-12 review")).toEqual(["review", "abc-12"]);
  });

  it("is empty for a title of tokens only", () => {
    expect(titleWords("@jess tomorrow")).toEqual([]);
  });
});

describe("keys", () => {
  it("reads Jira keys, links and Slack messages, never channels", () => {
    expect(linkKey(jira("abc-1"))).toBe("jira:ABC-1");
    expect(linkKey(link("HTTPS://Acme.Example/Path/"))).toBe(
      "url:https://acme.example/Path",
    );
    expect(
      linkKey({
        ...emptyAttachment("slack_message"),
        url: "https://x.slack.com/archives/C1/p2",
      }),
    ).toBe("url:https://x.slack.com/archives/C1/p2");
    const channel = { ...emptyAttachment("slack_channel"), channel: "#alpha" };
    expect(linkKey(channel)).toBeNull();
    expect(linkKey(link("mailto:Jess@Example.com"))).toBe(
      "url:mailto:jess@example.com",
    );
  });

  it("finds Jira keys in a title", () => {
    expect(titleKeys("Review ABC-12 and XY-3, not abc-4")).toEqual([
      "jira:ABC-12",
      "jira:XY-3",
    ]);
  });

  it("probes a task by its title and links", () => {
    expect(
      duplicateProbe("Fix ABC-1", [jira("ABC-1"), link("https://a.example")]),
    ).toEqual({
      words: ["fix", "abc-1"],
      keys: ["jira:ABC-1", "url:https://a.example"],
    });
  });
});

describe("title similarity", () => {
  it("is the Dice coefficient of the word sets", () => {
    expect(diceSimilarity(["a", "b"], ["a", "b"])).toBe(1);
    expect(diceSimilarity(["a", "b", "c"], ["a", "b"])).toBe(0.8);
    expect(diceSimilarity(["a"], [])).toBe(0);
  });

  it("matches at 0.8 or more, or by containment of 3+ words", () => {
    expect(titleSimilarity(["call", "bank"], ["call", "bank"])).toBe(1);
    expect(
      titleSimilarity(["call", "the", "bank"], ["call", "bank"]),
    ).toBeCloseTo(0.8);
    expect(titleSimilarity(["code", "review"], ["review"])).toBe(0);
    expect(
      titleSimilarity(
        ["prepare", "q1", "budget"],
        ["prepare", "q1", "budget", "for", "the", "board"],
      ),
    ).toBeCloseTo(2 / 3);
    // Two words are too few for containment.
    expect(titleSimilarity(["pay", "rent"], ["pay", "rent", "to", "jo"])).toBe(
      0,
    );
  });

  it("tells ABC-12 from ABC-13 and invoice 2 from invoice 3", () => {
    const a = duplicateProbe("Review ABC-12");
    const b = duplicateProbe("Review ABC-13");
    expect(compareProbes(a, b)).toBeNull();
    expect(
      compareProbes(duplicateProbe("Invoice 2"), duplicateProbe("Invoice 3")),
    ).toBeNull();
  });
});

describe("compareProbes", () => {
  it("prefers a shared Jira key, then a shared link, then the title", () => {
    expect(
      compareProbes(
        duplicateProbe("Anything", [jira("ABC-1")]),
        duplicateProbe("Look at ABC-1"),
      ),
    ).toEqual({ reason: "jira", score: 1 });
    expect(
      compareProbes(
        duplicateProbe("One", [link("https://a.example/doc/")]),
        duplicateProbe("Two", [link("https://a.example/doc")]),
      ),
    ).toEqual({ reason: "link", score: 1 });
    expect(
      compareProbes(
        duplicateProbe("Send deck to @jess"),
        duplicateProbe("send DECK to @ola!"),
      ),
    ).toEqual({ reason: "title", score: 1 });
    expect(
      compareProbes(duplicateProbe("Gym"), duplicateProbe("Groceries")),
    ).toBeNull();
  });
});

describe("findSimilar", () => {
  const candidates = [
    { title: "Call the bank about fees" },
    { title: "Call the bank" },
    { title: "Unrelated", links: [jira("ABC-9")] },
    { title: "Call bank" },
    { title: "Call bank" },
  ].map((c, i) => ({
    item: i,
    probe: duplicateProbe(c.title, c.links ?? []),
  }));

  it("ranks keys first, then title score, at most `limit`", () => {
    const res = findSimilar(duplicateProbe("Call bank ABC-9"), candidates);
    expect(res.map((r) => [r.item, r.reason])).toEqual([
      [2, "jira"],
      [3, "title"],
      [4, "title"],
    ]);
    expect(
      findSimilar(duplicateProbe("Call the bank"), candidates, 10).map(
        (r) => r.item,
      ),
    ).toEqual([1, 3, 4, 0]);
    expect(findSimilar(duplicateProbe("x"), candidates, 0)).toEqual([]);
  });
});

describe("similarWithin", () => {
  it("points each row at the earlier rows it repeats", () => {
    expect(
      similarWithin(
        ["Buy milk", "Call mum", "buy MILK!", "Buy milk"].map((t) =>
          duplicateProbe(t),
        ),
      ),
    ).toEqual([[], [], [0], [0, 2]]);
  });
});
