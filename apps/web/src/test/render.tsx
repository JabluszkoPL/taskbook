import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AppProviders, AppRoutes } from "../App";
import type { Bootstrap } from "@taskbook/contracts";
import { bootstrap } from "./fixtures";
import { fakeServer, type Handler } from "./server";

/**
 * Render the whole app at `path` against a fake host. Bootstrap and the
 * agenda have harmless defaults; pass routes to add or override.
 */
export function renderApp(
  path: string,
  routes: Record<string, Handler> = {},
  boot: Bootstrap = bootstrap(),
) {
  const server = fakeServer({
    "GET /api/bootstrap": () => boot,
    "GET /api/agenda": () => ({
      today: boot.today,
      overdue: [],
      dueToday: [],
      upcoming: [],
      waiting: [],
      days: 7,
    }),
    "GET /api/tasks": () => [],
    "GET /api/history": () => ({ events: [], nextBefore: null }),
    "GET /api/search": () => ({ tasks: [], projects: [], people: [] }),
    "POST /api/tasks/similar": () => ({ items: [] }),
    "GET /api/focus": () => ({
      active: null,
      finished: null,
      at: "2026-12-14T10:00:00.000Z",
    }),
    ...routes,
  });
  const user = userEvent.setup();
  const utils = render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AppProviders>
        <AppRoutes />
      </AppProviders>
    </MemoryRouter>,
  );
  return { ...utils, server, user };
}
