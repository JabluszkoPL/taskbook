import { idPrefix, idStartsWith, shortId } from "./ids";

describe("short ids", () => {
  it("shortId takes the first 8 characters of the id", () => {
    expect(shortId("3F9C2A71-0b4e-4c1d-9a2b-123456789abc")).toBe("3f9c2a71");
    expect(shortId("3f9c-2a71-0b4e")).toBe("3f9c2a71");
  });

  it("idPrefix accepts # and dashes, and needs 6+ characters with a digit", () => {
    expect(idPrefix("#3f9c2a71")).toBe("3f9c2a71");
    expect(idPrefix(" 3F9C-2A ")).toBe("3f9c2a");
    expect(idPrefix("3f9c2")).toBeNull();
    expect(idPrefix("review")).toBeNull();
    expect(idPrefix("send mail 2")).toBeNull();
  });

  it("idStartsWith ignores dashes and case", () => {
    expect(idStartsWith("3F9C-2A71-0b4e", "3f9c2a71")).toBe(true);
    expect(idStartsWith("3f9c2a71", "3f9c2b")).toBe(false);
  });
});
