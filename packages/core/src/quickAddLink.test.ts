import { QUICK_ADD_LINK_MAX, quickAddLinkText } from "./quickAddLink";

describe("quick-add link text", () => {
  it("keeps a plain line", () => {
    expect(quickAddLinkText("Send deck @jess #alpha tomorrow")).toEqual({
      ok: true,
      text: "Send deck @jess #alpha tomorrow",
    });
  });

  it("makes one line of several, so a link is one task", () => {
    expect(quickAddLinkText("  Read\r\nthis\tpage  \n")).toEqual({
      ok: true,
      text: "Read this page",
    });
  });

  it("drops other control characters", () => {
    expect(quickAddLinkText("a\u0000b\u007fc\u0085d")).toEqual({
      ok: true,
      text: "abcd",
    });
  });

  it("reads a missing text as empty", () => {
    expect(quickAddLinkText(null)).toEqual({ ok: true, text: "" });
    expect(quickAddLinkText(undefined)).toEqual({ ok: true, text: "" });
  });

  it("accepts exactly the limit and refuses one more", () => {
    const max = "x".repeat(QUICK_ADD_LINK_MAX);
    expect(quickAddLinkText(max)).toEqual({ ok: true, text: max });
    const over = quickAddLinkText(max + "y");
    expect(over.ok).toBe(false);
    expect(over).toMatchObject({ reason: expect.stringContaining("1000") });
  });
});
