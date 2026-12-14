import {
  attachmentHref,
  attachmentLabel,
  detectAttachment,
  findUrls,
  normalizeAttachment,
  sameAttachment,
} from "./links";

describe("detectAttachment", () => {
  it("detects Slack messages and channels", () => {
    const msg = detectAttachment(
      "https://acme.slack.com/archives/C0C1SBQSPC4/p1796813696961559",
    );
    expect(msg?.kind).toBe("slack_message");
    expect(msg?.url).toContain("/p1796813696961559");
    const chan = detectAttachment(
      "https://acme.slack.com/archives/C0C1SBQSPC4",
    );
    expect(chan?.kind).toBe("slack_channel");
    expect(detectAttachment("#alpha-squad")).toMatchObject({
      kind: "slack_channel",
      channel: "#alpha-squad",
    });
  });

  it("detects Jira URLs and bare keys", () => {
    expect(detectAttachment("ABC-123")).toMatchObject({
      kind: "jira",
      key: "ABC-123",
      url: "https://huuugegames.atlassian.net/browse/ABC-123",
    });
    expect(
      detectAttachment("https://example.atlassian.net/browse/XYZ-9"),
    ).toMatchObject({
      kind: "jira",
      key: "XYZ-9",
      url: "https://example.atlassian.net/browse/XYZ-9",
    });
    expect(
      detectAttachment(
        "https://example.atlassian.net/jira/software/projects/X/boards/1?selectedIssue=XY-77",
      ),
    ).toMatchObject({ kind: "jira", key: "XY-77" });
    expect(detectAttachment("abc-123")).toBeNull();
  });

  it("falls back to a link for other URLs, and null for text", () => {
    expect(
      detectAttachment("https://docs.google.com/presentation/d/abc/edit")?.kind,
    ).toBe("link");
    expect(detectAttachment("https://example.atlassian.net/wiki/x")?.kind).toBe(
      "link",
    );
    expect(detectAttachment("hello world")).toBeNull();
    expect(detectAttachment("ftp://x.y")).toBeNull();
    expect(detectAttachment("")).toBeNull();
  });
});

describe("normalizeAttachment", () => {
  it("derives the Jira URL from a key and the key from a URL", () => {
    expect(normalizeAttachment({ kind: "jira", key: "hcbc-1" })?.url).toBe(
      "https://huuugegames.atlassian.net/browse/HCBC-1",
    );
    expect(
      normalizeAttachment({
        kind: "jira",
        url: "https://example.atlassian.net/browse/AB-1",
      })?.key,
    ).toBe("AB-1");
  });

  it("detects the kind when missing and refuses empty input", () => {
    expect(
      normalizeAttachment({
        url: "https://x.slack.com/archives/C1/p2",
        title: "thread",
      }),
    ).toMatchObject({
      kind: "slack_message",
      title: "thread",
    });
    expect(normalizeAttachment({ channel: "general" })).toMatchObject({
      kind: "slack_channel",
      channel: "#general",
    });
    expect(normalizeAttachment({})).toBeNull();
    expect(normalizeAttachment({ kind: "link" })).toBeNull();
  });

  it("keeps slack message details", () => {
    const a = normalizeAttachment({
      kind: "slack_message",
      url: "https://x.slack.com/archives/C1/p2",
      channel: "#beta",
      author: "Jess",
      quote: "ship it",
    });
    expect(a).toMatchObject({
      channel: "#beta",
      author: "Jess",
      quote: "ship it",
    });
    expect(attachmentLabel(a!)).toBe("Message in #beta");
  });
});

describe("labels and hrefs", () => {
  it("labels chips", () => {
    expect(attachmentLabel(detectAttachment("ABC-1")!)).toBe("ABC-1");
    expect(attachmentLabel(detectAttachment("https://example.com/a/b")!)).toBe(
      "example.com/a/b",
    );
    expect(attachmentLabel(detectAttachment("#beta")!)).toBe("#beta");
    expect(attachmentHref(detectAttachment("#beta")!)).toBe("");
  });

  it("compares attachments", () => {
    expect(
      sameAttachment(
        detectAttachment("ABC-1")!,
        detectAttachment("https://x.atlassian.net/browse/ABC-1")!,
      ),
    ).toBe(true);
    expect(
      sameAttachment(
        detectAttachment("https://a.com")!,
        detectAttachment("https://b.com")!,
      ),
    ).toBe(false);
  });
});

describe("findUrls", () => {
  it("finds URLs and trims trailing punctuation", () => {
    const text =
      "See https://a.com/x, and (https://b.com/y). Also https://w.org/wiki/F_(x)!";
    expect(findUrls(text).map((u) => u.url)).toEqual([
      "https://a.com/x",
      "https://b.com/y",
      "https://w.org/wiki/F_(x)",
    ]);
  });

  it("reports positions", () => {
    const [u] = findUrls("go https://a.com now");
    expect(u).toEqual({ url: "https://a.com", start: 3, end: 16 });
  });
});
