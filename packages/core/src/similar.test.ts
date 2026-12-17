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

  it("drops URLs, mentions, tags, stage words and times, keeps dates", () => {
    expect(
      titleWords(
        "Send deck to @jess #alpha /beta 15:00 https://acme.example/x",
      ),
    ).toEqual(["send", "deck", "to"]);
    expect(titleWords("Call bank at 9am")).toEqual(["call", "bank"]);
    // A typed line's date is read out by the parser; a stored one stays.
    expect(titleWords("Monday standup")).toEqual(["monday", "standup"]);
  });

  it("keeps a Jira key as one word and repeated words once", () => {
    expect(titleWords("Review ABC-12 review")).toEqual(["review", "abc-12"]);
  });

  it("is empty for a title of tokens only", () => {
    expect(titleWords("@jess #alpha 15:00")).toEqual([]);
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
      titleKeys: ["jira:ABC-1"],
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
      titleSimilarity(["call", "bank", "now"], ["call", "bank"]),
    ).toBeCloseTo(0.8);
    expect(titleSimilarity(["code", "review"], ["review"])).toBe(0);
    expect(
      titleSimilarity(
        ["prepare", "q1", "budget"],
        ["prepare", "q1", "budget", "draft", "board"],
      ),
    ).toBeCloseTo(0.75);
    // Two words are too few for containment.
    expect(titleSimilarity(["pay", "rent"], ["pay", "rent", "jo", "now"])).toBe(
      0,
    );
  });

  it("leaves small words out, unless nothing else is left", () => {
    expect(titleSimilarity(["call", "the", "bank"], ["call", "bank"])).toBe(1);
    expect(titleSimilarity(["to", "do"], ["to", "do"])).toBe(1);
    expect(titleSimilarity(["to", "do"], ["the", "do"])).toBe(0);
  });

  const alike = (a: string, b: string) =>
    compareProbes(duplicateProbe(a), duplicateProbe(b));

  it.each([
    ["Send the deck to @jess", "send deck to @ola"],
    ["Water the plants", "Water plants"],
    ["Zapłać za prąd", "zaplac za prad"],
    ["Kupić łóżko", "kupic lozko"],
    ["Gym", "Gym"],
  ])("still matches %j and %j", (a, b) => {
    expect(alike(a, b)?.reason).toBe("title");
  });

  it.each([
    ["Email John about the contract", "Email Anna about the contract"],
    ["Call mom about the weekend", "Call dad about the weekend"],
    [
      "Prepare slides for the team meeting",
      "Prepare notes for the team meeting",
    ],
    ["Fix bug on page 12", "Fix bug on page 13"],
    ["Read chapter 5", "Read chapter 6"],
    ["Buy 2 tickets", "Buy 3 tickets"],
    ["Release v1.2", "Release v1.3"],
    ["Check PR 1234", "Check PR 1235"],
    ["Monday standup", "Tuesday standup"],
    ["Pay March rent", "Pay April rent"],
    ["Do it", "Do it now"],
    ["Plan the trip to Rome", "Plan the trip to Paris in May"],
  ])("does not match %j and %j", (a, b) => {
    expect(alike(a, b)).toBeNull();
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

  it("reads a key in two titles as a ticket only for a known Jira project", () => {
    const utf = duplicateProbe("Fix UTF-8 encoding in export");
    const utf2 = duplicateProbe("Check UTF-8 in emails");
    expect(compareProbes(utf, utf2)).toBeNull();
    expect(
      compareProbes(
        duplicateProbe("Book COVID-19 test"),
        duplicateProbe("Read COVID-19 news"),
      ),
    ).toBeNull();
    expect(
      compareProbes(
        duplicateProbe("Order MP3-128 cable"),
        duplicateProbe("Sell MP3-128 player"),
        { jiraProjects: new Set(["ABC"]) },
      ),
    ).toBeNull();
    // A project stored Jira links use: the same ticket.
    expect(
      compareProbes(
        duplicateProbe("Look at ABC-7"),
        duplicateProbe("Deploy ABC-7"),
        { jiraProjects: new Set(["ABC"]) },
      ),
    ).toEqual({ reason: "jira", score: 1 });
    // A key in one title and on the other's Jira link: the same ticket.
    expect(
      compareProbes(
        duplicateProbe("Deploy", [jira("UTF-8")]),
        duplicateProbe("Check UTF-8 in emails"),
      ),
    ).toEqual({ reason: "jira", score: 1 });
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
      [1, "title"],
      [3, "title"],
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
    const keyed = ["Look at ABC-7", "Deploy ABC-7"].map((t) =>
      duplicateProbe(t),
    );
    expect(similarWithin(keyed)).toEqual([[], []]);
    expect(similarWithin(keyed, { jiraProjects: new Set(["ABC"]) })).toEqual([
      [],
      [0],
    ]);
  });
});
