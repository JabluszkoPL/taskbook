import {
  isQuickAddBatch,
  quickAddLineDone,
  readQuickAddLine,
  splitQuickAddLines,
} from "./quickAddLines";

describe("quick add lines: markers", () => {
  it.each([
    ["- Send deck @jess tomorrow", "Send deck @jess tomorrow"],
    ["* Call the bank", "Call the bank"],
    ["+ Call the bank", "Call the bank"],
    ["• Call the bank", "Call the bank"],
    ["\u2013 Call the bank", "Call the bank"],
    ["\u2014 Call the bank", "Call the bank"],
    ["1. Book flights", "Book flights"],
    ["12) Book flights", "Book flights"],
    ["[ ] Pack", "Pack"],
    ["- [ ] Pack", "Pack"],
    ["☐ Pack", "Pack"],
    ["   -   Indented   ", "Indented"],
  ])("strips the marker of %j", (line, title) => {
    expect(readQuickAddLine(line)).toEqual({
      text: title,
      done: false,
      index: 0,
    });
  });

  it.each([
    ["[x] Pay rent"],
    ["[X] Pay rent"],
    ["- [x] Pay rent"],
    ["1. [x] Pay rent"],
    ["☑ Pay rent"],
    ["☒ Pay rent"],
    ["✅ Pay rent"],
    ["✔️ Pay rent"],
    ["✓ Pay rent"],
  ])("reads %j as a done task", (line) => {
    expect(readQuickAddLine(line)).toMatchObject({
      text: "Pay rent",
      done: true,
    });
  });

  it.each([
    ["Send deck", "Send deck"],
    ["12.12 review", "12.12 review"],
    ["-5 degrees outside", "-5 degrees outside"],
    ["#alpha kickoff", "#alpha kickoff"],
    ["[link] in title", "[link] in title"],
    ["*important* thing", "*important* thing"],
  ])("keeps %j as typed", (line, title) => {
    expect(readQuickAddLine(line).text).toBe(title);
  });

  it("leaves nothing of a bare marker", () => {
    expect(readQuickAddLine("-").text).toBe("");
    expect(readQuickAddLine("- [ ]").text).toBe("");
    expect(readQuickAddLine("1.").text).toBe("");
  });

  it.each([["---"], ["* * *"], ["___"], ["==="], ["- - - -"]])(
    "skips the rule %j",
    (line) => {
      expect(readQuickAddLine(line).text).toBe("");
    },
  );

  it("keeps a tick only on a line that does not repeat", () => {
    expect(quickAddLineDone({ done: true }, { recurrence: null })).toBe(true);
    expect(
      quickAddLineDone({ done: true }, { recurrence: { kind: "daily" } }),
    ).toBe(false);
    expect(quickAddLineDone({ done: false }, { recurrence: null })).toBe(false);
  });
});

describe("quick add lines: splitting", () => {
  it("keeps non-empty lines with their place in the text", () => {
    const text = "- One\r\n\n  \n* Two #alpha\r[x] Three\n";
    expect(splitQuickAddLines(text)).toEqual([
      { text: "One", done: false, index: 0 },
      { text: "Two #alpha", done: false, index: 3 },
      { text: "Three", done: true, index: 4 },
    ]);
  });

  it("is a batch only with a line break and something to add", () => {
    expect(isQuickAddBatch("One")).toBe(false);
    expect(isQuickAddBatch("- One")).toBe(false);
    expect(isQuickAddBatch("One\nTwo")).toBe(true);
    expect(isQuickAddBatch("One\n")).toBe(true);
    expect(isQuickAddBatch("\n \n")).toBe(false);
    expect(isQuickAddBatch("-\n-")).toBe(false);
    expect(isQuickAddBatch("---\n* * *")).toBe(false);
  });
});
