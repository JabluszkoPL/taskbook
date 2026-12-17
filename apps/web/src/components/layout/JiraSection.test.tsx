import { screen, waitFor, within } from "@testing-library/react";
import type { JiraInfo } from "@taskbook/contracts";
import { DEFAULT_SETTINGS } from "@taskbook/core";
import { bootstrap } from "../../test/fixtures";
import { renderApp } from "../../test/render";

function info(over: Partial<JiraInfo> = {}): JiraInfo {
  return {
    ...DEFAULT_SETTINGS.jira,
    hasToken: false,
    active: false,
    syncing: false,
    lastSync: null,
    nextSyncAt: null,
    ...over,
  };
}

const ACTIVE = info({
  email: "me@example.com",
  hasToken: true,
  active: true,
  nextSyncAt: "2026-12-14T10:30:00.000Z",
  lastSync: {
    at: "2026-12-14T09:00:00.000Z",
    ok: true,
    message: "Checked 3 tickets, 1 status changed.",
    checked: 3,
    changed: 1,
    missing: [],
  },
});

describe("Settings > Jira", () => {
  it("saves the token without showing it again, and sets the interval", async () => {
    let current = info();
    const { user, server } = renderApp("/settings/jira", {
      "GET /api/jira": () => current,
      "POST /api/jira/token": () => {
        current = { ...current, hasToken: true };
        return current;
      },
      "PATCH /api/settings": (req) => ({
        ...DEFAULT_SETTINGS,
        jira: {
          ...DEFAULT_SETTINGS.jira,
          ...(req.body as { jira: object }).jira,
        },
      }),
    });
    expect(await screen.findByText("Not set up")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "id.atlassian.com" }),
    ).toHaveAttribute(
      "href",
      "https://id.atlassian.com/manage-profile/security/api-tokens",
    );

    const token = screen.getByLabelText("API token");
    expect(token).toHaveAttribute("type", "password");
    await user.type(token, "abc123{Enter}");
    await waitFor(() =>
      expect(server.called("POST /api/jira/token")[0]?.body).toEqual({
        token: "abc123",
      }),
    );
    await waitFor(() => expect(token).toHaveValue(""));
    expect(
      await screen.findByText(/A token is saved on this Mac/),
    ).toBeInTheDocument();

    await user.click(
      within(
        screen.getByRole("radiogroup", { name: "Refresh every" }),
      ).getByRole("radio", { name: "1 hour" }),
    );
    await waitFor(() =>
      expect(server.called("PATCH /api/settings")[0]?.body).toEqual({
        jira: { refreshMinutes: 60 },
      }),
    );
  });

  it("tests the connection with the typed token, then the saved one", async () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      jira: {
        ...DEFAULT_SETTINGS.jira,
        site: "https://acme.atlassian.net",
        email: "me@example.com",
      },
    };
    let ok = false;
    const { user, server } = renderApp(
      "/settings/jira",
      {
        "GET /api/jira": () => ({ ...ACTIVE, ...settings.jira }),
        "POST /api/jira/test": () =>
          ok
            ? {
                ok: true,
                message: "Connected as Ada Lovelace (me@example.com).",
                displayName: "Ada Lovelace",
                emailAddress: "me@example.com",
              }
            : {
                ok: false,
                message: "Jira refused the email and API token (401).",
                displayName: null,
                emailAddress: null,
              },
      },
      bootstrap({ settings }),
    );
    const button = await screen.findByRole("button", {
      name: "Test connection",
    });
    await user.click(button);
    expect(
      await screen.findByText("Jira refused the email and API token (401)."),
    ).toBeInTheDocument();
    expect(server.called("POST /api/jira/test")[0]?.body).toEqual({});

    ok = true;
    await user.type(screen.getByLabelText("API token"), "new-token");
    expect(
      screen.queryByText(/Jira refused the email/),
    ).not.toBeInTheDocument();
    await user.click(button);
    expect(
      await screen.findByText("Connected as Ada Lovelace (me@example.com)."),
    ).toBeInTheDocument();
    expect(server.called("POST /api/jira/test")[1]?.body).toEqual({
      token: "new-token",
    });
    expect(server.called("POST /api/jira/token")).toHaveLength(0);
  });

  it("shows the last refresh and refreshes on demand", async () => {
    const { user, server } = renderApp("/settings/jira", {
      "GET /api/jira": () => ACTIVE,
      "POST /api/jira/refresh": () => ACTIVE,
    });
    expect(await screen.findByText("Refreshed 1 h ago")).toBeInTheDocument();
    expect(
      screen.getByText(/Checked 3 tickets, 1 status changed\. Next: /),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Refresh now" }));
    await waitFor(() =>
      expect(server.called("POST /api/jira/refresh")).toHaveLength(1),
    );
  });
});
