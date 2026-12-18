/**
 * The app-wide data every screen needs: projects (with stages and counts),
 * people, template summaries, settings, today's date and how many tasks
 * the user finished today.
 * Loaded from `GET /api/bootstrap` and kept fresh by lib/live.ts.
 */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  Bootstrap,
  PersonView,
  ProjectView,
  TemplateSummary,
} from "@taskbook/contracts";
import {
  warsawToday,
  type ID,
  type IsoDate,
  type QuickAddContext,
  type Settings,
  type Stage,
} from "@taskbook/core";
import { api } from "./api";
import type { DoneToday } from "./celebrate";
import { doneSound } from "./doneSound";
import { applyTheme } from "./theme";
import { useQuery } from "./useQuery";
import { projectIcon } from "./projectLook";

export interface AppData {
  version: string;
  today: IsoDate;
  projects: ProjectView[];
  people: PersonView[];
  templates: TemplateSummary[];
  settings: Settings;
  /**
   * Tasks the user completed today, with the day the host counted them
   * for: both from one bootstrap answer, not this page's clock.
   */
  doneToday: DoneToday;
  project(id: ID | null | undefined): ProjectView | undefined;
  person(id: ID): PersonView | undefined;
  stage(id: ID | null | undefined): Stage | undefined;
  inbox: ProjectView | undefined;
  /** What the quick-add parser needs to resolve `#project`, `/stage`, `@person`. */
  quickAddContext(defaultProjectId?: ID | null): QuickAddContext;
  reload(): void;
}

const AppDataContext = createContext<AppData | null>(null);

export function buildAppData(
  boot: Bootstrap,
  today: IsoDate,
  reload: () => void,
): AppData {
  const projectMap = new Map(boot.projects.map((p) => [p.id, p]));
  const personMap = new Map(boot.people.map((p) => [p.id, p]));
  const stageMap = new Map<ID, Stage>();
  for (const p of boot.projects)
    for (const s of p.stages) stageMap.set(s.id, s);
  const stages = [...stageMap.values()];
  return {
    version: boot.version,
    today,
    projects: boot.projects,
    people: boot.people,
    templates: boot.templates,
    settings: boot.settings,
    doneToday: { day: boot.today, count: boot.doneToday },
    project: (id) => (id ? projectMap.get(id) : undefined),
    person: (id) => personMap.get(id),
    stage: (id) => (id ? stageMap.get(id) : undefined),
    inbox: boot.projects.find((p) => p.isInbox),
    quickAddContext: (defaultProjectId) => ({
      today,
      projects: boot.projects.map((p) => ({
        id: p.id,
        name: p.name,
        status: p.status,
      })),
      stages,
      people: boot.people,
      defaultProjectId: defaultProjectId ?? null,
    }),
    reload,
  };
}

/** Warsaw's date, re-read every minute so the app rolls over at midnight. */
function useToday(): IsoDate {
  const [today, setToday] = useState(() => warsawToday(new Date()));
  useEffect(() => {
    const t = setInterval(() => setToday(warsawToday(new Date())), 60_000);
    return () => clearInterval(t);
  }, []);
  return today;
}

export function AppDataProvider({
  children,
  fallback,
  errorView,
}: {
  children: ReactNode;
  fallback?: ReactNode;
  errorView?: (message: string, retry: () => void) => ReactNode;
}) {
  const today = useToday();
  const { data, error, reload } = useQuery<Bootstrap>(
    "bootstrap",
    api.bootstrap,
    [
      "projects",
      "tasks",
      "people",
      "talkingPoints",
      "templates",
      "settings",
      "notifications",
    ],
  );
  // A new day changes counts (overdue, due today): refetch in the background.
  const firstDay = useRef(today);
  useEffect(() => {
    if (today !== firstDay.current) reload();
  }, [today, reload]);
  const value = useMemo(
    () => (data ? buildAppData(data, today, reload) : null),
    [data, today, reload],
  );

  const appearance = data?.settings.appearance;
  useEffect(() => {
    if (appearance) applyTheme(appearance);
  }, [appearance]);

  // lib/api.ts plays the done sound; it reads the setting from there.
  const doneSoundOn = data?.settings.doneTasks.sound;
  useEffect(() => {
    if (doneSoundOn !== undefined) doneSound.configure(doneSoundOn);
  }, [doneSoundOn]);

  if (!value) {
    if (error && errorView) return <>{errorView(error, reload)}</>;
    return <>{fallback ?? null}</>;
  }
  return (
    <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>
  );
}

export function useAppData(): AppData {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error("useAppData must be used within <AppDataProvider>");
  return ctx;
}

/**
 * Project label with its emoji, for selects and chips. A project with a
 * line icon instead (lib/projectLook) is its name alone: text cannot show it.
 */
export function projectLabel(p: Pick<ProjectView, "name" | "emoji">): string {
  return p.emoji && !projectIcon(p.emoji) ? `${p.emoji} ${p.name}` : p.name;
}
