import { screen, within } from "@testing-library/react";
import { vi } from "vitest";
import { renderApp } from "../../test/render";

const sidebar = () => screen.getByRole("complementary", { name: "Sidebar" });
const collapseButton = () =>
  within(sidebar()).getByRole("button", { name: "Collapse sidebar" });

describe("collapsed sidebar", () => {
  it("shrinks to icons with its button and remembers it", async () => {
    const { user } = renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    expect(sidebar()).not.toHaveClass("collapsed");

    await user.click(collapseButton());
    expect(sidebar()).toHaveClass("collapsed");
    expect(collapseButton()).toHaveAttribute("aria-pressed", "true");
    expect(document.documentElement.dataset.sidebar).toBe("collapsed");
    expect(localStorage.getItem("taskbook_sidebar_collapsed_v1")).toBe("1");
    // Labels stay for screen readers; the bubble, not a native title,
    // shows them.
    const upcoming = within(sidebar()).getByRole("link", { name: "Upcoming" });
    expect(upcoming).toHaveAttribute("data-tip", "Upcoming");
    expect(upcoming).not.toHaveAttribute("title");

    await user.click(collapseButton());
    expect(sidebar()).not.toHaveClass("collapsed");
    expect(document.documentElement.dataset.sidebar).toBeUndefined();
    expect(localStorage.getItem("taskbook_sidebar_collapsed_v1")).toBe("0");
  });

  it("shows a name bubble on hover and keyboard focus, only collapsed", async () => {
    const { user } = renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    const tip = () => document.querySelector(".sidebar-tip");

    // Expanded, the label is on screen: no bubble, a plain title.
    const upcoming = within(sidebar()).getByRole("link", { name: "Upcoming" });
    await user.hover(upcoming);
    expect(tip()).toBeNull();
    expect(upcoming).toHaveAttribute("title", "Upcoming");

    await user.click(collapseButton());
    await user.hover(within(sidebar()).getByRole("link", { name: "History" }));
    expect(tip()).toHaveTextContent("History");
    expect(tip()).toHaveAttribute("aria-hidden", "true");
    await user.hover(within(sidebar()).getByRole("link", { name: "Trash" }));
    expect(tip()).toHaveTextContent("Trash");
    await user.unhover(within(sidebar()).getByRole("link", { name: "Trash" }));
    expect(tip()).toBeNull();

    // Projects show their name too.
    await user.hover(within(sidebar()).getByRole("link", { name: "Inbox" }));
    expect(tip()).toHaveTextContent("Inbox");
    await user.unhover(within(sidebar()).getByRole("link", { name: "Inbox" }));

    // Expanding again drops the bubble.
    await user.hover(collapseButton());
    expect(tip()).toHaveTextContent("Expand sidebar ([)");
    await user.click(collapseButton());
    expect(tip()).toBeNull();
  });

  it("toggles with [ and from the command palette", async () => {
    const { user } = renderApp("/");
    await screen.findByRole("heading", { name: "Today" });

    await user.keyboard("[[");
    expect(sidebar()).toHaveClass("collapsed");

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(
      await screen.findByRole("combobox", { name: /Search tasks/ }),
      "sidebar",
    );
    await user.click(
      await screen.findByRole("option", { name: /Collapse or expand/ }),
    );
    expect(sidebar()).not.toHaveClass("collapsed");
  });

  it("does not take [ typed into a field", async () => {
    const { user } = renderApp("/tasks");
    const search = await screen.findByRole("searchbox");
    await user.type(search, "[[");
    expect(sidebar()).not.toHaveClass("collapsed");
  });

  it("is always icons in a narrow window, with no button to expand", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(max-width: 760px)",
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    renderApp("/");
    await screen.findByRole("heading", { name: "Today" });
    expect(sidebar()).toHaveClass("collapsed");
    expect(
      within(sidebar()).queryByRole("button", { name: "Collapse sidebar" }),
    ).toBeNull();
  });
});
