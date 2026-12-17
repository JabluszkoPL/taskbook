import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/layout/AppShell";
import { Button } from "./components/ui/Button";
import { ConfirmProvider } from "./components/ui/ConfirmDialog";
import { ToastHost, ToastProvider } from "./components/ui/Toast";
import { AppDataProvider } from "./lib/appData";
import { FocusProvider } from "./lib/focus";
import { SelectionProvider } from "./lib/selection";
import { AchievementsPage } from "./routes/AchievementsPage";
import { AllTasksPage } from "./routes/AllTasksPage";
import { ChecklistPage, ChecklistsPage } from "./routes/ChecklistsPage";
import { HistoryPage } from "./routes/HistoryPage";
import { MiniPage } from "./routes/MiniPage";
import { PeoplePage, PersonPage } from "./routes/PeoplePage";
import { ProjectPage } from "./routes/ProjectPage";
import { ProjectsPage } from "./routes/ProjectsPage";
import { SettingsPage } from "./routes/SettingsPage";
import { SomedayPage } from "./routes/SomedayPage";
import { TemplatePage, TemplatesPage } from "./routes/TemplatesPage";
import { TimelinePage } from "./routes/TimelinePage";
import { TodayPage } from "./routes/TodayPage";
import { TrashPage } from "./routes/TrashPage";
import { UpcomingPage } from "./routes/UpcomingPage";

export function AppRoutes() {
  return (
    <Routes>
      {/* The Mac app's menu-bar popover: no sidebar, no shell. */}
      <Route path="mini" element={<MiniPage />} />
      <Route element={<AppShell />}>
        <Route index element={<TodayPage />} />
        <Route path="today" element={<Navigate to="/" replace />} />
        <Route path="upcoming" element={<UpcomingPage />} />
        <Route path="someday" element={<SomedayPage />} />
        <Route path="tasks" element={<AllTasksPage />} />
        <Route path="projects" element={<ProjectsPage />} />
        <Route path="projects/:id" element={<ProjectPage />} />
        <Route path="projects/:id/:view" element={<ProjectPage />} />
        <Route path="timeline" element={<TimelinePage />} />
        <Route path="people" element={<PeoplePage />} />
        <Route path="people/:id" element={<PersonPage />} />
        <Route path="templates" element={<TemplatesPage />} />
        <Route path="templates/checklists" element={<ChecklistsPage />} />
        <Route path="templates/checklists/:id" element={<ChecklistPage />} />
        <Route path="templates/:id" element={<TemplatePage />} />
        <Route path="history" element={<HistoryPage />} />
        <Route path="trash" element={<TrashPage />} />
        <Route path="achievements" element={<AchievementsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="settings/:section" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

function Loading() {
  return (
    <div className="boot-screen" role="status">
      Loading Taskbook…
    </div>
  );
}

function HostDown({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="boot-screen" role="alert">
      <h1>Taskbook can't reach its host</h1>
      <p className="muted">{message}</p>
      <p className="muted">
        Start it with <code>pnpm dev:host</code> (or open the Mac app), then
        retry.
      </p>
      <Button variant="primary" icon="refresh" onClick={retry}>
        Retry
      </Button>
    </div>
  );
}

/**
 * Providers that need no router: data, toasts, confirmations, selection and
 * the focus session.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <AppDataProvider
          fallback={<Loading />}
          errorView={(message, retry) => (
            <HostDown message={message} retry={retry} />
          )}
        >
          <SelectionProvider>
            <FocusProvider>{children}</FocusProvider>
          </SelectionProvider>
        </AppDataProvider>
        <ToastHost />
      </ConfirmProvider>
    </ToastProvider>
  );
}

export default function App() {
  return (
    <BrowserRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AppProviders>
        <AppRoutes />
      </AppProviders>
    </BrowserRouter>
  );
}
