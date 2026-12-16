import { DEFAULT_SETTINGS } from "@taskbook/core";
import { makeTestStore } from "./testing";

describe("taskRows setting", () => {
  it("defaults to compact and saves two lines", () => {
    const { store } = makeTestStore();
    expect(DEFAULT_SETTINGS.taskRows).toBe("compact");
    expect(store.settings().taskRows).toBe("compact");
    store.updateSettings({ taskRows: "twoLine" });
    expect(store.settings().taskRows).toBe("twoLine");
  });

  it("refuses an unknown size", () => {
    const { store } = makeTestStore();
    expect(() =>
      store.updateSettings({ taskRows: "huge" as "compact" }),
    ).toThrow(/taskRows must be compact or twoLine/);
    expect(store.settings().taskRows).toBe("compact");
  });
});
