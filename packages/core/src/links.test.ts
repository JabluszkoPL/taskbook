import {
  attachmentHref,
  attachmentLabel,
  detectAttachment,
  findUrls,
  isConfluenceUrl,
  isJiraDone,
  jiraAllDone,
  jiraDoneSuggested,
  jiraSiteOf,
  jiraUrl,
  JIRA_STATUS_MAX,
  jiraStatusTone,
  normalizeJiraSite,
  normalizeJiraStatus,
  isAllowedUrl,
  urlScheme,
  normalizeAttachment,
  sameAttachment,
  takeLinks,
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
    expect(
      detectAttachment("ABC-123", "https://acme.atlassian.net"),
    ).toMatchObject({
      kind: "jira",
      key: "ABC-123",
      url: "https://acme.atlassian.net/browse/ABC-123",
    });
    // No Jira site set: a key without a URL.
    expect(detectAttachment("ABC-123")).toMatchObject({
      kind: "jira",
      key: "ABC-123",
      url: "",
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
    expect(
      normalizeAttachment(
        { kind: "jira", key: "abc-1" },
        "https://acme.atlassian.net/",
      )?.url,
    ).toBe("https://acme.atlassian.net/browse/ABC-1");
    expect(normalizeAttachment({ kind: "jira", key: "abc-1" })).toMatchObject({
      key: "ABC-1",
      url: "",
    });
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

describe("takeLinks", () => {
  it("cuts the links out and keeps the words", () => {
    expect(
      takeLinks("Write to Economy in https://docs.google.com/d/abc, today"),
    ).toEqual({
      text: "Write to Economy in , today",
      urls: ["https://docs.google.com/d/abc"],
    });
  });

  it("returns empty text for a bare link and nothing for plain text", () => {
    expect(takeLinks(" https://a.com/x ")).toEqual({
      text: "",
      urls: ["https://a.com/x"],
    });
    expect(takeLinks("Plan  the launch")).toEqual({
      text: "Plan the launch",
      urls: [],
    });
  });
});

describe("URL schemes", () => {
  it("accepts http, https, mailto and slack only", () => {
    expect(isAllowedUrl("https://example.com")).toBe(true);
    expect(isAllowedUrl("mailto:jess@example.com")).toBe(true);
    expect(isAllowedUrl("slack://channel?team=T1&id=C1")).toBe(true);
    expect(isAllowedUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedUrl("file:///etc/passwd")).toBe(false);
    expect(isAllowedUrl("data:text/html,x")).toBe(false);
    expect(isAllowedUrl("https://")).toBe(false);
    expect(urlScheme("JavaScript:alert(1)")).toBe("javascript:");
  });

  it("detects mailto and slack links, and refuses other schemes", () => {
    expect(detectAttachment("mailto:jess@example.com")?.kind).toBe("link");
    expect(detectAttachment("slack://open")?.kind).toBe("link");
    expect(detectAttachment("javascript:alert(1)")).toBeNull();
    expect(
      normalizeAttachment({ kind: "link", url: "javascript:alert(1)" }),
    ).toBeNull();
    expect(normalizeAttachment({ url: "file:///x", title: "x" })).toBeNull();
  });
});

describe("Jira statuses", () => {
  it("normalizes: trimmed, whitespace collapsed, capped", () => {
    expect(normalizeJiraStatus("  In \n Progress ")).toBe("In Progress");
    expect(normalizeJiraStatus("   ")).toBe("");
    expect(normalizeJiraStatus("x".repeat(100))).toHaveLength(JIRA_STATUS_MAX);
  });

  it.each([
    ["Done", "done"],
    ["Closed", "done"],
    ["RESOLVED", "done"],
    ["Released", "done"],
    ["Testing Done", "done"],
    ["In Progress", "active"],
    ["Code Review", "active"],
    ["In QA", "active"],
    ["In Development", "active"],
    ["Ready for QA", "active"],
    ["Blocked", "blocked"],
    ["On Hold", "blocked"],
    ["Waiting for customer", "blocked"],
    ["To Do", "other"],
    ["Backlog", "other"],
    ["Selected for Development", "other"],
    ["Won't Do", "other"],
    ["Cancelled", "other"],
    ["Reopened", "other"],
    ["Something custom", "other"],
  ] as const)("%s reads as %s", (status, tone) => {
    expect(jiraStatusTone(status)).toBe(tone);
  });
});

describe("normalizeJiraSite", () => {
  it.each([
    ["https://acme.atlassian.net", "https://acme.atlassian.net"],
    ["acme.atlassian.net", "https://acme.atlassian.net"],
    ["https://acme.atlassian.net/browse/QA-1", "https://acme.atlassian.net"],
    ["  https://jira.example.com:8443/ ", "https://jira.example.com:8443"],
    ["http://acme.atlassian.net", null],
    ["https://user:pw@acme.atlassian.net", null],
    ["javascript:alert(1)", null],
    ["localhost", null],
    ["", null],
  ])("%s -> %s", (input, out) => {
    expect(normalizeJiraSite(input)).toBe(out);
  });
});

describe("Jira site and Confluence links", () => {
  it("builds a ticket URL only when a site is set", () => {
    expect(jiraUrl("ABC-1", "https://acme.atlassian.net")).toBe(
      "https://acme.atlassian.net/browse/ABC-1",
    );
    expect(jiraUrl("ABC-1")).toBe("");
    expect(
      attachmentHref(
        { ...detectAttachment("ABC-2")! },
        "https://acme.atlassian.net",
      ),
    ).toBe("https://acme.atlassian.net/browse/ABC-2");
    expect(attachmentHref(detectAttachment("ABC-2")!)).toBe("");
  });

  it("reads the site from a ticket URL", () => {
    expect(jiraSiteOf("https://acme.atlassian.net/browse/ABC-1")).toBe(
      "https://acme.atlassian.net",
    );
    expect(jiraSiteOf("https://jira.example.com/browse/QA-12/")).toBe(
      "https://jira.example.com",
    );
    expect(jiraSiteOf("https://acme.atlassian.net/wiki/spaces/X")).toBeNull();
    expect(jiraSiteOf("http://acme.atlassian.net/browse/ABC-1")).toBeNull();
  });

  it("knows a Confluence page", () => {
    expect(
      isConfluenceUrl("https://acme.atlassian.net/wiki/spaces/X/pages/1"),
    ).toBe(true);
    expect(isConfluenceUrl("https://confluence.example.com/display/X")).toBe(
      true,
    );
    expect(isConfluenceUrl("https://acme.atlassian.net/browse/ABC-1")).toBe(
      false,
    );
    expect(isConfluenceUrl("https://example.com/wiki/Page")).toBe(false);
  });
});

describe("Jira done", () => {
  const link = (status: string, doneSuggestedFor = "", kind = "jira") =>
    ({ kind, status, doneSuggestedFor }) as {
      kind: "jira" | "link";
      status: string;
      doneSuggestedFor: string;
    };

  it("reads done-like statuses from the tone words", () => {
    expect(isJiraDone("Done")).toBe(true);
    expect(isJiraDone("Closed")).toBe(true);
    expect(isJiraDone("Resolved")).toBe(true);
    expect(isJiraDone("In Progress")).toBe(false);
    expect(isJiraDone("Won't Do")).toBe(false);
    expect(isJiraDone("")).toBe(false);
  });

  it("needs every Jira link done, and at least one", () => {
    expect(jiraAllDone([])).toBe(false);
    expect(jiraAllDone([link("", "", "link")])).toBe(false);
    expect(jiraAllDone([link("Done"), link("", "", "link")])).toBe(true);
    expect(jiraAllDone([link("Done"), link("In Progress")])).toBe(false);
    expect(jiraAllDone([link("Done"), link("Closed")])).toBe(true);
  });

  it("suggests only for an open task whose links were suggested at their status", () => {
    const open = { status: "todo" as const };
    expect(jiraDoneSuggested(open, [link("Done", "Done")])).toBe(true);
    expect(jiraDoneSuggested({ status: "done" }, [link("Done", "Done")])).toBe(
      false,
    );
    // Dismissed (or never suggested): nothing.
    expect(jiraDoneSuggested(open, [link("Done")])).toBe(false);
    // The status moved on since the suggestion.
    expect(jiraDoneSuggested(open, [link("Closed", "Done")])).toBe(false);
    expect(
      jiraDoneSuggested(open, [link("Done", "Done"), link("In Review")]),
    ).toBe(false);
  });
});
