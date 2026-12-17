import { QUICK_ADD_LINK_MAX } from "@taskbook/core";
import { NAVIGATE_EVENT, QUICK_ADD_EVENT, SEARCH_EVENT } from "./ipc";
import {
  deepLinkFromArgv,
  dispatchScript,
  launchWindow,
  parseDeepLink,
  planDeepLink,
  quickAddUrl,
  registerProtocolClient,
  searchUrl,
  silentAddNotice,
  type DeepLinkParse,
} from "./logic";

const BASE = "http://127.0.0.1:5291";
const ID = "3f9c2a71-0b4e-4c1d-9a2b-123456789abc";

const link = (raw: string) => {
  const p = parseDeepLink(raw);
  if (p.kind !== "link") throw new Error(`ignored: ${p.reason}`);
  return p.link;
};

describe("taskbook:// links", () => {
  it("reads add with its quick-add line", () => {
    expect(
      link("taskbook://add?text=Send%20deck%20%40jess%20%23alpha%20tomorrow"),
    ).toEqual({
      kind: "add",
      text: "Send deck @jess #alpha tomorrow",
      silent: false,
    });
  });

  it("reads silent=1 (and other yes values) as silent", () => {
    expect(link("taskbook://add?text=Call&silent=1")).toMatchObject({
      silent: true,
    });
    expect(link("taskbook://add?text=Call&silent=true")).toMatchObject({
      silent: true,
    });
    expect(link("taskbook://add?text=Call&silent=0")).toMatchObject({
      silent: false,
    });
  });

  it("opens an empty quick add, but never saves an empty task", () => {
    expect(link("taskbook://add")).toEqual({
      kind: "add",
      text: "",
      silent: false,
    });
    expect(parseDeepLink("taskbook://add?silent=1&text=%20%0A")).toMatchObject({
      kind: "ignore",
      route: "add",
    });
  });

  it("makes one task of a multi-line text", () => {
    expect(link("taskbook://add?text=Read%0Athis%0D%0Apage")).toMatchObject({
      text: "Read this page",
    });
  });

  it("refuses text over the limit instead of cutting it", () => {
    const over = "x".repeat(QUICK_ADD_LINK_MAX + 1);
    expect(parseDeepLink(`taskbook://add?text=${over}`)).toMatchObject({
      kind: "ignore",
      route: "add",
    });
    expect(
      link(`taskbook://add?text=${"x".repeat(QUICK_ADD_LINK_MAX)}`),
    ).toMatchObject({ kind: "add" });
  });

  it("reads a 1000-character line however long its encoding", () => {
    // Nine encoded characters each (%E4%BB%BB): the worst case.
    const cjk = "\u4efb".repeat(QUICK_ADD_LINK_MAX);
    const raw = `taskbook://add?silent=1&text=${encodeURIComponent(cjk)}`;
    expect(raw.length).toBeGreaterThan(9000);
    expect(link(raw)).toEqual({ kind: "add", text: cjk, silent: true });
    const emoji = "\u{1F600}".repeat(QUICK_ADD_LINK_MAX / 2);
    expect(
      link(`taskbook://add?text=${encodeURIComponent(emoji)}`),
    ).toMatchObject({ text: emoji });
  });

  it("names the add route of a link too long to read, so it can say so", () => {
    expect(
      parseDeepLink(`taskbook://add?silent=1&text=${"x".repeat(20000)}`),
    ).toEqual({ kind: "ignore", route: "add", reason: "the link is too long" });
    expect(
      parseDeepLink(`taskbook://nope?x=${"x".repeat(20000)}`),
    ).toMatchObject({ kind: "ignore", route: null });
  });

  it("reads a task link", () => {
    expect(link(`taskbook://task/${ID}`)).toEqual({ kind: "task", taskId: ID });
    expect(link(`taskbook://task/${ID}/`)).toEqual({
      kind: "task",
      taskId: ID,
    });
  });

  it("refuses a task link without one plain id", () => {
    for (const raw of [
      "taskbook://task",
      "taskbook://task/",
      `taskbook://task/${ID}/extra`,
      "taskbook://task/a%20b",
      "taskbook://task/%3Cscript%3E",
      "taskbook://task/%E0%A4%A",
    ])
      expect(parseDeepLink(raw)).toMatchObject({
        kind: "ignore",
        route: "task",
      });
  });

  it("reads today and search", () => {
    expect(link("taskbook://today")).toEqual({ kind: "today" });
    expect(link("taskbook://search?q=deck%20review")).toEqual({
      kind: "search",
      query: "deck review",
    });
    expect(link("taskbook://search")).toEqual({ kind: "search", query: "" });
  });

  it("accepts the other spellings of a route", () => {
    expect(link("taskbook:today")).toEqual({ kind: "today" });
    expect(link("taskbook:///today")).toEqual({ kind: "today" });
    expect(link("TASKBOOK://Today/")).toEqual({ kind: "today" });
    expect(link(`taskbook:task/${ID}`)).toEqual({ kind: "task", taskId: ID });
  });

  it("ignores unknown routes and other links, with a reason", () => {
    expect(parseDeepLink("taskbook://delete-everything")).toEqual({
      kind: "ignore",
      route: null,
      reason: 'unknown route "delete-everything"',
    });
    expect(parseDeepLink("taskbook://")).toMatchObject({ kind: "ignore" });
    expect(parseDeepLink("https://example.com/add")).toMatchObject({
      kind: "ignore",
    });
    expect(parseDeepLink("not a url")).toMatchObject({ kind: "ignore" });
    expect(parseDeepLink("taskbook://today/x")).toMatchObject({
      kind: "ignore",
    });
    expect(
      parseDeepLink(`taskbook://today?x=${"x".repeat(17000)}`),
    ).toMatchObject({ kind: "ignore" });
  });

  it("finds a link among command-line arguments", () => {
    expect(deepLinkFromArgv(["/Applications/Taskbook.app", "--hidden"])).toBe(
      null,
    );
    expect(deepLinkFromArgv(["electron", ".", "taskbook://today"])).toBe(
      "taskbook://today",
    );
  });
});

describe("carrying out a link", () => {
  it("prefills quick add in the page, or loads it with the text", () => {
    expect(
      planDeepLink({ kind: "add", text: "Call Maya fri", silent: false }, BASE),
    ).toEqual({
      kind: "page",
      event: { name: QUICK_ADD_EVENT, detail: { text: "Call Maya fri" } },
      url: "http://127.0.0.1:5291/?quickadd=1&text=Call+Maya+fri",
    });
  });

  it("saves a silent add through the host", () => {
    expect(
      planDeepLink({ kind: "add", text: "Call Maya", silent: true }, BASE),
    ).toEqual({ kind: "silent-add", text: "Call Maya" });
  });

  it("opens a task the way a notification click does", () => {
    expect(planDeepLink({ kind: "task", taskId: ID }, BASE)).toEqual({
      kind: "open-task",
      taskId: ID,
    });
  });

  it("goes to Today and opens the palette", () => {
    expect(planDeepLink({ kind: "today" }, BASE)).toEqual({
      kind: "page",
      event: { name: NAVIGATE_EVENT, detail: { path: "/" } },
      url: "http://127.0.0.1:5291/",
    });
    expect(planDeepLink({ kind: "search", query: "a&b" }, BASE)).toEqual({
      kind: "page",
      event: { name: SEARCH_EVENT, detail: { query: "a&b" } },
      url: "http://127.0.0.1:5291/?search=a%26b",
    });
  });

  it("builds the URLs on the app's root", () => {
    expect(quickAddUrl(`${BASE}/projects/p1?x=1`, "a b")).toBe(
      `${BASE}/?quickadd=1&text=a+b`,
    );
    expect(searchUrl(`${BASE}/people`, "deck")).toBe(`${BASE}/?search=deck`);
  });

  it("dispatches a cancelable event whose detail is plain data", () => {
    const script = dispatchScript({
      name: QUICK_ADD_EVENT,
      detail: { text: `"); alert(1); ("` },
    });
    expect(script).toBe(
      `!window.dispatchEvent(new CustomEvent("taskbook:quick-add", { cancelable: true, detail: {"text":"\\"); alert(1); (\\""} }))`,
    );
  });

  it("says what a silent add saved, or why not", () => {
    expect(silentAddNotice({ ok: true, title: "Call Maya" })).toEqual({
      title: "Added: Call Maya",
      body: "Click to open the task.",
    });
    expect(
      silentAddNotice({ ok: false, message: "Nothing left for a title." }),
    ).toEqual({
      title: "Taskbook could not add the task",
      body: "Nothing left for a title.",
    });
  });
});

describe("the window at a launch with links", () => {
  const p = (raw: string): DeepLinkParse => parseDeepLink(raw);

  it("opens the root as usual without links", () => {
    expect(launchWindow({ hidden: false, links: [] })).toBe("window");
    expect(launchWindow({ hidden: true, links: [] })).toBe("none");
  });

  it("lets a link open the window itself", () => {
    expect(
      launchWindow({ hidden: false, links: [p("taskbook://add?text=x")] }),
    ).toBe("links");
    expect(launchWindow({ hidden: true, links: [p("taskbook://today")] })).toBe(
      "links",
    );
  });

  it("stays in the menu bar for silent adds only", () => {
    expect(
      launchWindow({
        hidden: false,
        links: [p("taskbook://add?text=x&silent=1")],
      }),
    ).toBe("none");
  });

  it("still opens the window when the link was ignored", () => {
    expect(launchWindow({ hidden: false, links: [p("taskbook://nope")] })).toBe(
      "window",
    );
  });
});

describe("registering the scheme", () => {
  it("registers only the packaged app on its real data", () => {
    expect(registerProtocolClient({ packaged: true, env: {} })).toBe(true);
    expect(registerProtocolClient({ packaged: false, env: {} })).toBe(false);
    expect(
      registerProtocolClient({
        packaged: true,
        env: { TASKBOOK_DATA_DIR: "/tmp/x" },
      }),
    ).toBe(false);
    expect(
      registerProtocolClient({
        packaged: true,
        env: { TASKBOOK_PORT: "5391" },
      }),
    ).toBe(false);
  });
});
