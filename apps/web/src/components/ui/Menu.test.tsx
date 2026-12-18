import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Menu } from "./Menu";

/** Puts a 24px trigger at (`left`, `top`) in a 1000x800 window. */
function placeTrigger(left: number, top = 100) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1000,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: 800,
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(left, top, 24, 24),
  );
}

async function openMenu() {
  const user = userEvent.setup();
  render(
    <Menu
      label="Row actions"
      items={[{ label: "Open", onSelect: () => {} }]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Row actions" }));
  return screen.getByRole("menu");
}

describe("Menu", () => {
  afterEach(() => vi.restoreAllMocks());

  it("opens left-aligned with its trigger when there is room", async () => {
    placeTrigger(200);
    const menu = await openMenu();
    expect(menu.style.left).toBe("200px");
  });

  it("opens right-aligned with a trigger near the window's right edge", async () => {
    placeTrigger(960);
    const menu = await openMenu();
    // The trigger's right edge (984) minus the menu's 190px width.
    expect(menu.style.left).toBe("794px");
  });

  it("opens below with a cap of the room there", async () => {
    placeTrigger(200, 100);
    const menu = await openMenu();
    expect(menu.style.top).toBe("126px");
    expect(menu.style.maxHeight).toBe("320px");
  });

  it("opens above a trigger near the window's bottom, capped by the room", async () => {
    placeTrigger(200, 700);
    const menu = await openMenu();
    // 800 - 700 + 2 from the bottom; 700 - 2 - 8 above, capped at 320.
    expect(menu.style.bottom).toBe("102px");
    expect(menu.style.maxHeight).toBe("320px");
  });

  it("shrinks to the room on the larger side when neither fits a full menu", async () => {
    placeTrigger(200, 150);
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 400,
    });
    const menu = await openMenu();
    // Below: 400 - 174 - 2 - 8 = 216; above: 150 - 2 - 8 = 140.
    expect(menu.style.top).toBe("176px");
    expect(menu.style.maxHeight).toBe("216px");
  });
});
