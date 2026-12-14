import {
  extractMentions,
  fold,
  handleFromName,
  isValidHandle,
  nameFromHandle,
  normalizeHandle,
} from "./mentions";

describe("mentions", () => {
  it("finds mentions in order without duplicates", () => {
    expect(
      extractMentions("Ask @jess and @Maya about it, then @jess again"),
    ).toEqual(["jess", "maya"]);
  });

  it("ignores Slack broadcasts", () => {
    expect(extractMentions("@here @channel @Everyone ping @jess")).toEqual([
      "jess",
    ]);
  });

  it("ignores emails and trailing punctuation", () => {
    expect(extractMentions("mail jess@example.com")).toEqual([]);
    expect(extractMentions("ping @anna.k.")).toEqual(["anna.k"]);
    expect(extractMentions("(@bob)")).toEqual(["bob"]);
    expect(extractMentions("@łukasz")).toEqual(["lukasz"]);
  });

  it("normalizes handles", () => {
    expect(normalizeHandle("@Zoë")).toBe("zoe");
    expect(normalizeHandle("  @@Ann-Marie_ ")).toBe("ann-marie");
    expect(isValidHandle("ann.k")).toBe(true);
    expect(isValidHandle("ann.")).toBe(false);
    expect(isValidHandle("")).toBe(false);
  });

  it("folds Polish letters", () => {
    expect(fold("Łódź Żółć")).toBe("lodz zolc");
  });
});

describe("names and handles", () => {
  it("makes a name from a handle", () => {
    expect(nameFromHandle("jess")).toBe("Jess");
    expect(nameFromHandle("anna.k")).toBe("Anna K");
  });

  it("makes a unique handle from a name", () => {
    expect(handleFromName("Jess", [])).toBe("jess");
    expect(handleFromName("Jess Smith", ["jess"])).toBe("jesss");
    expect(handleFromName("Jess Smith", ["jess", "jesss"])).toBe("jess.smith");
    expect(handleFromName("Jess Smith", ["jess", "jesss", "jess.smith"])).toBe(
      "jess.smith2",
    );
    expect(handleFromName("Jess", ["jess"])).toBe("jess2");
    expect(handleFromName("Paweł", [])).toBe("pawel");
    expect(handleFromName("!!!", [])).toBe("person");
  });
});
