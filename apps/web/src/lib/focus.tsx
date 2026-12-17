/**
 * The focus session, as the host keeps it (`/api/focus`): one at a time,
 * shared by every window and the Mac app's menu bar. The provider loads it
 * once per page and refetches on a `focus` (or `tasks`) change, so a start
 * in another window or over MCP shows here at once.
 *
 * Only what ticks re-renders every second: {@link useFocusSecondsLeft} runs
 * its own clock, so rows that only ask "is this task in focus?" stay still.
 */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type {
  ActiveFocus,
  FinishedFocus,
  FocusState,
} from "@taskbook/contracts";
import type { ID } from "@taskbook/core";
import { useToast } from "../components/ui/Toast";
import { api, errorMessage } from "./api";
import { useAppData } from "./appData";
import { useQuery } from "./useQuery";

export interface FocusApi {
  active: ActiveFocus | null;
  finished: FinishedFocus | null;
  /** The length a session gets when none is picked (Settings). */
  defaultMinutes: number;
  /** Each resolves to whether the host took it; a refusal shows as a toast. */
  start(taskId: ID, minutes?: number): Promise<boolean>;
  pause(): Promise<boolean>;
  resume(): Promise<boolean>;
  stop(): Promise<boolean>;
  extend(minutes?: number): Promise<boolean>;
  dismiss(): Promise<boolean>;
}

const FocusContext = createContext<FocusApi | null>(null);

export function FocusProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const { settings } = useAppData();
  const { data } = useQuery<FocusState>("focus", api.focus, ["focus", "tasks"]);
  const defaultMinutes = settings.focus.defaultMinutes;
  const value = useMemo<FocusApi>(() => {
    const run = async (p: Promise<unknown>, ok?: string) => {
      try {
        await p;
        if (ok) toast(ok);
        return true;
      } catch (err) {
        toast(errorMessage(err), { isError: true });
        return false;
      }
    };
    return {
      active: data?.active ?? null,
      finished: data?.finished ?? null,
      defaultMinutes,
      start: (taskId, minutes) => run(api.startFocus(taskId, minutes)),
      pause: () => run(api.pauseFocus()),
      resume: () => run(api.resumeFocus()),
      stop: () => run(api.stopFocus(), "Focus stopped"),
      extend: (minutes) => run(api.extendFocus(minutes)),
      dismiss: () => run(api.dismissFocus()),
    };
  }, [data, defaultMinutes, toast]);
  return (
    <FocusContext.Provider value={value}>{children}</FocusContext.Provider>
  );
}

export function useFocus(): FocusApi {
  const ctx = useContext(FocusContext);
  if (!ctx) throw new Error("useFocus must be used within <FocusProvider>");
  return ctx;
}

/** Seconds left of a session now: from `endsAt` while running. */
export function secondsLeft(active: ActiveFocus, nowMs: number): number {
  if (active.running && active.endsAt)
    return Math.max(0, Math.ceil((Date.parse(active.endsAt) - nowMs) / 1000));
  return Math.max(0, active.remainingSeconds);
}

/** {@link secondsLeft}, re-read every second while the session runs. */
export function useFocusSecondsLeft(active: ActiveFocus | null): number {
  const [now, setNow] = useState(() => Date.now());
  const running = !!active?.running;
  useEffect(() => {
    setNow(Date.now());
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running, active?.endsAt]);
  return active ? secondsLeft(active, now) : 0;
}
