/**
 * Multi-select of task rows for bulk actions. Cmd/Ctrl-click toggles a row,
 * Shift-click selects the range from the last clicked row, in the order the
 * rows appear on screen (any list on the page: rows carry `data-task-id`).
 */
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ID } from "@taskbook/core";

export interface Selection {
  ids: ID[];
  has(id: ID): boolean;
  /** Apply a click with modifiers; returns true when it changed the selection. */
  click(id: ID, mods: { shift?: boolean; meta?: boolean }): boolean;
  toggle(id: ID): void;
  clear(): void;
  /** Drop selected ids that are no longer on screen (a filter changed). */
  retain(visible: readonly ID[]): void;
}

const SelectionContext = createContext<Selection | null>(null);

function rowOrder(): ID[] {
  return [...document.querySelectorAll<HTMLElement>("[data-task-id]")]
    .map((el) => el.dataset.taskId!)
    .filter((id, i, all) => all.indexOf(id) === i);
}

export function SelectionProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<ID[]>([]);
  const anchor = useRef<ID | null>(null);

  const toggle = useCallback((id: ID) => {
    anchor.current = id;
    setIds((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
    );
  }, []);

  const click = useCallback(
    (id: ID, mods: { shift?: boolean; meta?: boolean }) => {
      if (mods.shift && anchor.current) {
        const order = rowOrder();
        const a = order.indexOf(anchor.current);
        const b = order.indexOf(id);
        if (a >= 0 && b >= 0) {
          const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
          setIds((cur) => [...new Set([...cur, ...range])]);
          return true;
        }
      }
      if (mods.meta || mods.shift) {
        toggle(id);
        return true;
      }
      return false;
    },
    [toggle],
  );

  const clear = useCallback(() => {
    anchor.current = null;
    setIds([]);
  }, []);

  const retain = useCallback((visible: readonly ID[]) => {
    const keep = new Set(visible);
    setIds((cur) =>
      cur.every((id) => keep.has(id)) ? cur : cur.filter((id) => keep.has(id)),
    );
  }, []);

  const value = useMemo<Selection>(
    () => ({
      ids,
      has: (id) => ids.includes(id),
      click,
      toggle,
      clear,
      retain,
    }),
    [ids, click, toggle, clear, retain],
  );
  return (
    <SelectionContext.Provider value={value}>
      {children}
    </SelectionContext.Provider>
  );
}

const NO_SELECTION: Selection = {
  ids: [],
  has: () => false,
  click: () => false,
  toggle: () => {},
  clear: () => {},
  retain: () => {},
};

export function useSelection(): Selection {
  return useContext(SelectionContext) ?? NO_SELECTION;
}
