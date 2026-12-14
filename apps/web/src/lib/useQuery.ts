import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEntity } from "@taskbook/contracts";
import { ApiRequestError, errorMessage } from "./api";
import { onInvalidate } from "./live";

export interface QueryResult<T> {
  data: T | undefined;
  /** The last load failed; `data` still holds the previous result. */
  error: string | null;
  /** HTTP status of that failure (404 = gone), or null. */
  errorStatus: number | null;
  /** True until the first result for the current key arrives. */
  loading: boolean;
  /** `data` belongs to an earlier key (only with `keepPrevious`). */
  stale: boolean;
  reload: () => void;
}

export interface QueryOptions {
  /**
   * When the key changes, keep showing the previous result until the new
   * one arrives (a list being filtered stays on screen instead of blanking).
   */
  keepPrevious?: boolean;
}

/**
 * Load something from the host and keep it fresh.
 *
 * `key` identifies what is loaded (a new key loads again); `entities` are
 * the kinds of data it depends on: when any of them is invalidated (a write
 * here, or a live `change` from the host) it reloads in the background,
 * keeping what is on screen until the answer comes. A late answer for an
 * older request never overwrites a newer one.
 */
export function useQuery<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  entities: readonly ChangeEntity[],
  options: QueryOptions = {},
): QueryResult<T> {
  const [state, setState] = useState<{
    key: string | null;
    data: T | undefined;
    error: string | null;
    errorStatus: number | null;
  }>({ key: null, data: undefined, error: null, errorStatus: null });
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const seq = useRef(0);
  const entityKey = entities.join(",");

  const load = useCallback(() => {
    if (key === null) return;
    const mine = ++seq.current;
    fetcherRef.current().then(
      (data) => {
        if (mine === seq.current)
          setState({ key, data, error: null, errorStatus: null });
      },
      (err: unknown) => {
        if (mine === seq.current)
          setState((s) => ({
            key,
            data: s.key === key ? s.data : undefined,
            error: errorMessage(err),
            errorStatus: err instanceof ApiRequestError ? err.status : null,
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
  const keep = !current && !!options.keepPrevious && state.data !== undefined;
  return {
    data: current || keep ? state.data : undefined,
    error: current ? state.error : null,
    errorStatus: current ? state.errorStatus : null,
    loading:
      key !== null &&
      !keep &&
      (!current || state.data === undefined) &&
      !(current && state.error),
    stale: keep,
    reload: load,
  };
}
