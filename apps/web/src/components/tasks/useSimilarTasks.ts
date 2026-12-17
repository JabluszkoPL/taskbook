import { useEffect, useMemo, useRef, useState } from "react";
import type { SimilarTask, SimilarTasksQuery } from "@taskbook/contracts";
import {
  attachmentHref,
  QUICK_ADD_MAX_LINES,
  type AttachmentData,
} from "@taskbook/core";
import { api } from "../../lib/api";
import { onInvalidate } from "../../lib/live";

/** How long typing must pause before the host is asked. */
export const SIMILAR_DEBOUNCE_MS = 250;

/** What a quick-add line is checked by: its title and its links. */
export function similarQuery(parsed: {
  title: string;
  attachments: readonly AttachmentData[];
}): SimilarTasksQuery {
  return {
    title: parsed.title,
    links: parsed.attachments
      .map((a) => (a.kind === "jira" && a.key ? a.key : attachmentHref(a)))
      .filter(Boolean),
  };
}

const keyOf = (q: SimilarTasksQuery) => JSON.stringify([q.title, q.links]);
const isEmpty = (q: SimilarTasksQuery) =>
  !q.title.trim() && !(q.links ?? []).length;

interface Answers {
  /** The task-change epoch they were asked in. */
  epoch: number;
  map: ReadonlyMap<string, SimilarTask[]>;
}

/**
 * Open tasks like the ones being typed (a duplicate warning), asked of the
 * host once typing pauses: one request for the rows without an answer yet
 * (all of them after tasks changed: one was completed, say). Returns the
 * matches for a query; a row whose text changed has none until the next
 * answer, the others keep theirs. An answer that arrives after the text
 * changed again is dropped. Errors only hide the warning: it never stands
 * in the way of adding.
 */
export function useSimilarTasks(
  queries: readonly SimilarTasksQuery[] | null,
): (query: SimilarTasksQuery) => SimilarTask[] {
  const keys = useMemo(
    () => (queries ?? []).filter((q) => !isEmpty(q)).map(keyOf),
    [queries],
  );
  const signature = JSON.stringify(keys);
  const [answers, setAnswers] = useState<Answers>(() => ({
    epoch: 0,
    map: new Map(),
  }));
  const answersRef = useRef(answers);
  answersRef.current = answers;
  // Bumped when tasks change anywhere, so every answer is asked again.
  const [epoch, setEpoch] = useState(0);
  useEffect(
    () =>
      onInvalidate((entities) => {
        if (entities.has("tasks")) setEpoch((e) => e + 1);
      }),
    [],
  );

  useEffect(() => {
    const unique = [...new Set(JSON.parse(signature) as string[])];
    if (unique.length === 0 || unique.length > QUICK_ADD_MAX_LINES) {
      if (answersRef.current.map.size > 0)
        setAnswers({ epoch, map: new Map() });
      return;
    }
    const known = answersRef.current;
    const missing =
      known.epoch === epoch ? unique.filter((k) => !known.map.has(k)) : unique;
    if (missing.length === 0) return;
    let live = true;
    const timer = setTimeout(() => {
      const items = missing.map((k) => {
        const [title, links] = JSON.parse(k) as [string, string[]];
        return { title, links };
      });
      api
        .similarTasks({ items })
        .then((res) => {
          if (!live) return;
          const current = answersRef.current;
          const next = new Map<string, SimilarTask[]>();
          if (current.epoch === epoch)
            for (const k of unique) {
              const kept = current.map.get(k);
              if (kept) next.set(k, kept);
            }
          missing.forEach((k, i) => next.set(k, res.items[i]?.similar ?? []));
          setAnswers({ epoch, map: next });
        })
        .catch(() => {
          // No warning then; adding goes on.
        });
    }, SIMILAR_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [signature, epoch]);

  return (query) => answers.map.get(keyOf(query)) ?? [];
}
