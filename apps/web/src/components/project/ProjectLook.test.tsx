import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../test/render";
import { ALPHA, bootstrap, INBOX, project } from "../../test/fixtures";
import { projectColor, projectIcon } from "../../lib/projectLook";
import { projectLabel } from "../../lib/appData";

const BETA = project({ id: "beta", name: "Beta Ops", sortOrder: 2 });
const GAMMA = project({
  id: "gamma",
  name: "Gamma",
  emoji: "rocket",
  color: "#123456",
  sortOrder: 3,
});

const sidebarLink = (name: string | RegExp) =>
  within(screen.getByRole("list", { name: "Projects" })).getByRole("link", {
    name,
  });

describe("project colours", () => {
  it("gives a project with no colour a steady theme colour", () => {
    const auto = projectColor({ id: "beta", color: "" });
    expect(auto).toMatch(/^var\(--cat-\d\)$/);
    expect(projectColor({ id: "beta", color: "" })).toBe(auto);
    expect(projectColor({ id: "beta", color: "#123456" })).toBe("#123456");
  });

  it("colours every sidebar dot, and draws an icon in the project's colour", async () => {
    renderApp("/", {}, bootstrap({ projects: [INBOX, ALPHA, BETA, GAMMA] }));
    await screen.findByRole("heading", { name: "Today" });

    const dot = sidebarLink("Beta Ops").querySelector(".sidebar-mark-dot");
    expect(dot).toHaveStyle({
      "--mark": projectColor({ id: "beta", color: "" }),
    });

    const icon = sidebarLink("Gamma").querySelector(".sidebar-mark-icon");
    expect(icon).toHaveStyle({ "--mark": "#123456" });
    expect(icon?.querySelector("svg")).not.toBeNull();

    // An emoji still shows as itself.
    expect(sidebarLink(/^Alpha Launch/)).toHaveTextContent("🚀");
  });

  it("labels a project with an icon by its name alone", () => {
    expect(projectIcon("rocket")).toEqual({ name: "rocket", style: "duo" });
    expect(projectIcon("🚀")).toBeNull();
    expect(projectLabel(GAMMA)).toBe("Gamma");
    expect(projectLabel(ALPHA)).toBe("🚀 Alpha Launch");
  });
});

describe("colour and icon in project settings", () => {
  function setup() {
    return renderApp("/projects/alpha/settings", {
      "PATCH /api/projects/:id": (req) => ({
        ...ALPHA,
        ...(req.body as object),
      }),
    });
  }

  it("sets a line icon, an emoji or none", async () => {
    const { user, server } = setup();
    const icons = await screen.findByRole("group", { name: "Icon" });
    await user.click(within(icons).getByRole("button", { name: "Map pin" }));
    await waitFor(() =>
      expect(server.called("PATCH /api/projects/alpha")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/projects/alpha")[0]!.body).toEqual({
      emoji: "mapPin",
    });

    await user.click(within(icons).getByRole("button", { name: "No icon" }));
    await waitFor(() =>
      expect(server.called("PATCH /api/projects/alpha")).toHaveLength(2),
    );
    expect(server.called("PATCH /api/projects/alpha")[1]!.body).toEqual({
      emoji: "",
    });
  });

  it("sets an icon in the outline style", async () => {
    const { user, server } = setup();
    await user.click(await screen.findByRole("radio", { name: "Outline" }));
    // No icon chosen yet (Alpha has an emoji): the switch saves nothing.
    expect(server.called("PATCH /api/projects/alpha")).toHaveLength(0);
    const icons = screen.getByRole("group", { name: "Icon" });
    await user.click(within(icons).getByRole("button", { name: "Map pin" }));
    await waitFor(() =>
      expect(server.called("PATCH /api/projects/alpha")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/projects/alpha")[0]!.body).toEqual({
      emoji: "line:mapPin",
    });
  });

  it("shows the current emoji in the emoji box, and saves a new one", async () => {
    const { user, server } = setup();
    const box = await screen.findByLabelText("Emoji");
    expect(box).toHaveValue("🚀");
    await user.clear(box);
    await user.type(box, "🎯");
    await user.tab();
    await waitFor(() =>
      expect(server.called("PATCH /api/projects/alpha")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/projects/alpha")[0]!.body).toEqual({
      emoji: "🎯",
    });
  });

  it("saves a custom colour when the system picker closes", async () => {
    const { server } = setup();
    const input = await screen.findByLabelText("Custom color");
    // Dragging in the picker previews only.
    fireEvent.input(input, { target: { value: "#ff00aa" } });
    expect(server.called("PATCH /api/projects/alpha")).toHaveLength(0);
    fireEvent.change(input, { target: { value: "#ff00aa" } });
    await waitFor(() =>
      expect(server.called("PATCH /api/projects/alpha")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/projects/alpha")[0]!.body).toEqual({
      color: "#ff00aa",
    });
  });

  it("goes back to the automatic colour", async () => {
    const { user, server } = setup();
    await user.click(
      await screen.findByRole("radio", { name: "Automatic color" }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/projects/alpha")).toHaveLength(1),
    );
    expect(server.called("PATCH /api/projects/alpha")[0]!.body).toEqual({
      color: "",
    });
  });
});
