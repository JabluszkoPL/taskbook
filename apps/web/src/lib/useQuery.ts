import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEntity } from "@taskbook/contracts";
import { errorMessage } from "./api";
import { onInvalidate } from "./live";

export interface QueryResult<T> {
  data: T | undefined;
  /** The last load failed; `data` still holds the previous result. */
  error: string | null;
  /** True until the first result for the current key arrives. */
  loading: boolean;
  reload: () => void;
}

/**
 * Load something from the host and keep it fresh.
 *
 * `key` identifies what is loaded (a new key loads again, dropping the old
 * data); `entities` are the kinds of data it depends on: when any of them is
 * invalidated (a write here, or a live `change` from the host) it reloads in
 * the background, keeping what is on screen until the answer comes. A late
 * answer for an older request never overwrites a newer one.
 */
export function useQuery<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  entities: readonly ChangeEntity[],
): QueryResult<T> {
  const [state, setState] = useState<{
    key: string | null;
    data: T | undefined;
    error: string | null;
  }>({ key: null, data: undefined, error: null });
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const seq = useRef(0);
  const entityKey = entities.join(",");

  const load = useCallback(() => {
    if (key === null) return;
    const mine = ++seq.current;
    fetcherRef.current().then(
      (data) => {
        if (mine === seq.current) setState({ key, data, error: null });
      },
      (err: unknown) => {
        if (mine === seq.current)
          setState((s) => ({
            key,
            data: s.key === key ? s.data : undefined,
            error: errorMessage(err),
          }));
      },
    );
  }, [key]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const wanted = new Set(entityKey.split(","));
    return onInvalidate((changed) => {
      for (const e of changed) {
        if (wanted.has(e)) {
          load();
          return;
        }
      }
    });
  }, [load, entityKey]);

  const current = state.key === key;
  return {
    data: current ? state.data : undefined,
    error: current ? state.error : null,
    loading:
      key !== null &&
      (!current || state.data === undefined) &&
      !(current && state.error),
    reload: load,
  };
}
