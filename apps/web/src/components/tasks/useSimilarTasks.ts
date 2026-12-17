import { useEffect, useMemo, useState } from "react";
import type { SimilarTask, SimilarTasksQuery } from "@taskbook/contracts";
import {
  attachmentHref,
  QUICK_ADD_MAX_LINES,
  type AttachmentData,
} from "@taskbook/core";
import { api } from "../../lib/api";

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

/**
 * Open tasks like the ones being typed (a duplicate warning), asked of the
 * host once typing pauses: one request for every row. Returns the matches
 * for a query; a row whose text changed since the last answer has none
 * until the next one, the others keep theirs. Errors only hide the
 * warning: it never stands in the way of adding.
 */
export function useSimilarTasks(
  queries: readonly SimilarTasksQuery[] | null,
): (query: SimilarTasksQuery) => SimilarTask[] {
  const keys = useMemo(
    () => (queries ?? []).filter((q) => !isEmpty(q)).map(keyOf),
    [queries],
  );
  const signature = JSON.stringify(keys);
  const [answers, setAnswers] = useState<ReadonlyMap<string, SimilarTask[]>>(
    () => new Map(),
  );

  useEffect(() => {
    const unique = [...new Set(JSON.parse(signature) as string[])];
    if (unique.length === 0 || unique.length > QUICK_ADD_MAX_LINES) {
      setAnswers(new Map());
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      const items = unique.map((k) => {
        const [title, links] = JSON.parse(k) as [string, string[]];
        return { title, links };
      });
      api
        .similarTasks({ items })
        .then((res) => {
          if (!live) return;
          setAnswers(
            new Map(unique.map((k, i) => [k, res.items[i]?.similar ?? []])),
          );
        })
        .catch(() => {
          if (live) setAnswers(new Map());
        });
    }, SIMILAR_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [signature]);

  return (query) => answers.get(keyOf(query)) ?? [];
}
