/**
 * The Google Doc importer: reads the Markdown export of the old "To Do" doc
 * into projects, stages and tasks. Pure; the store applies the plan.
 *
 * Format:
 *  - `# Heading`  -> project (a name seen twice is the same project). The
 *                    heading "History" is special: its items go to an
 *                    archived project "History (imported)", and its
 *                    `▸ <year>` toggle lines are only group labels.
 *  - `## Heading` -> stage of the current project; a date on the heading
 *                    becomes the stage's note.
 *  - `☐` / `☑`    -> open / done task (also `☒`, `- [ ]`, `- [x]`).
 *  - due marker   -> any non-word marker (📅, or mojibake such as `ð`)
 *                    followed by `YYYY-MM-DD` and an optional `HH:MM`. Text
 *                    after the date stays in the title.
 *  - `[text](url)`, `<url>` and bare URLs -> attachments (kind detected),
 *                    removed from the title. `\#channel` -> `#channel`.
 *  - anything else (bold `▸ Title` toggles, paragraphs, `- ` / `• ` lines)
 *    -> notes of the preceding task; when no task precedes it since the last
 *    heading, the stage's note (under a `##`) or the project's description,
 *    and its links also become stage / project links.
 *  - a task repeating one already read (same project, stage, title and due
 *    date) is reported as skipped. Links whose scheme is not http, https,
 *    mailto or slack are left out and reported.
 *
 * Done items without a date are completed "now"; with a date, at that date
 * and time (09:00 when none), but never later than now. Lines before the first heading are skipped and
 * reported.
 */
import { isIsoDate, normalizeClockTime, warsawToInstant } from "./dates";
import {
  attachmentLabel,
  findUrls,
  isAllowedUrl,
  normalizeAttachment,
  urlScheme,
} from "./links";
import { normName } from "./match";
import type { AttachmentData, ClockTime, Instant, IsoDate } from "./types";
import { DEFAULT_DUE_TIME } from "./types";

export const HISTORY_PROJECT_NAME = "History (imported)";

export interface ImportedTask {
  title: string;
  notes: string;
  done: boolean;
  dueDate: IsoDate | null;
  dueTime: ClockTime | null;
  completedAt: Instant | null;
  /** Stage name within the project, or null. */
  stage: string | null;
  attachments: AttachmentData[];
  /** 1-based line in the source. */
  line: number;
}

export interface ImportedStage {
  name: string;
  note: string;
  /** Links on the stage's loose lines (they also stay in the note text). */
  links: AttachmentData[];
}

export interface ImportedProject {
  name: string;
  archived: boolean;
  description: string;
  /** Links on the project's loose lines (they also stay in the description). */
  links: AttachmentData[];
  stages: ImportedStage[];
  tasks: ImportedTask[];
}

export interface SkippedLine {
  line: number;
  text: string;
  reason: string;
}

export interface ImportPlan {
  projects: ImportedProject[];
  skipped: SkippedLine[];
  counts: {
    projects: number;
    stages: number;
    tasks: number;
    open: number;
    done: number;
    attachments: number;
  };
}

const HEADING = /^(#{1,6})\s+(.*)$/;
const TASK = /^(?:[-*+]\s+)?(☐|☑|☒|✅|✔|\[ \]|\[[xX]\])\uFE0F?\s*(.*)$/u;
const DONE_BOXES = new Set(["☑", "☒", "✅", "✔", "[x]", "[X]"]);
const TOGGLE = /^▸\s*(.*)$/u;
const DUE =
  /(^|[\s([])[^\w\s()[\]]{1,8}\s*(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}:\d{2}))?(?=[\s.,;:!?)\]]|$)/u;
const ANGLE_URL = /<([a-z][a-z0-9+.-]*:[^>\s]+)>/gi;
const ESCAPED = /\\([\\`*_{}[\]()#+\-.!|>~<])/g;

/** Remove `**` / `__` emphasis markers and Markdown backslash escapes. */
function clean(text: string): string {
  return text
    .replace(/\*\*|__/g, "")
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~<])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** Unescape but keep the line's own spacing and emphasis, for notes. */
function noteText(text: string): string {
  const unescaped = text.replace(/\\([\\`*_{}[\]()#+\-.!|>~<])/g, "$1").trim();
  // A whole-line bold (a toggle title) loses its markers.
  const m = /^\*\*(.*)\*\*$/.exec(unescaped);
  return m ? m[1].trim() : unescaped;
}

function extractDue(text: string): {
  rest: string;
  date: IsoDate | null;
  time: ClockTime | null;
} {
  const m = DUE.exec(text);
  if (!m || !isIsoDate(m[2])) return { rest: text, date: null, time: null };
  const time = m[3] ? normalizeClockTime(m[3]) : null;
  // An invalid time ("25:99") is not consumed: it stays in the title.
  const end = time
    ? m.index + m[0].length
    : m.index + m[0].indexOf(m[2]) + m[2].length;
  const rest = `${text.slice(0, m.index)}${m[1]} ${text.slice(end)}`;
  return { rest, date: m[2], time };
}

interface LinkScan {
  rest: string;
  attachments: AttachmentData[];
  /** URLs left out because their scheme is not allowed. */
  rejected: string[];
}

/** Markdown backslash escapes removed (Docs exports escape `_` in URLs). */
function unescapeMd(text: string): string {
  return text.replace(ESCAPED, "$1");
}

/**
 * `[text](url)` links, scanned by hand so URLs with balanced parentheses
 * (`.../Foo_(bar)`) and escaped characters survive. Returns null when there
 * is no link at `open`.
 */
function mdLinkAt(
  text: string,
  open: number,
): { end: number; label: string; url: string } | null {
  let i = open + 1;
  let label = "";
  while (i < text.length && text[i] !== "]") {
    if (text[i] === "\\" && i + 1 < text.length) {
      label += text[i] + text[i + 1];
      i += 2;
      continue;
    }
    label += text[i++];
  }
  if (text[i] !== "]" || text[i + 1] !== "(") return null;
  i += 2;
  let depth = 1;
  let url = "";
  while (i < text.length) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length) {
      url += c + text[i + 1];
      i += 2;
      continue;
    }
    if (/\s/.test(c)) return null;
    if (c === "(") depth++;
    if (c === ")" && --depth === 0) break;
    url += c;
    i++;
  }
  if (depth !== 0 || !/^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  return { end: i + 1, label, url: unescapeMd(url) };
}

function extractLinks(text: string, keepLabels = false): LinkScan {
  const attachments: AttachmentData[] = [];
  const rejected: string[] = [];
  const take = (url: string, title?: string): boolean => {
    if (!isAllowedUrl(url)) {
      rejected.push(url);
      return false;
    }
    const att = normalizeAttachment({ url, ...(title ? { title } : {}) });
    if (att) attachments.push(att);
    return true;
  };

  let rest = "";
  for (let i = 0; i < text.length;) {
    const link = text[i] === "[" ? mdLinkAt(text, i) : null;
    if (!link) {
      rest += text[i++];
      continue;
    }
    const label = clean(link.label);
    const ok = take(link.url, label);
    // A link leaves the title; a refused one leaves its label behind.
    rest += keepLabels || !ok ? ` ${label} ` : " ";
    i = link.end;
  }
  rest = rest.replace(ANGLE_URL, (_all, url: string) =>
    take(unescapeMd(url)) && !keepLabels ? " " : keepLabels ? ` ${url} ` : " ",
  );
  const bare = findUrls(rest);
  for (const found of bare) take(unescapeMd(found.url));
  if (!keepLabels) {
    for (const found of [...bare].reverse()) {
      rest = `${rest.slice(0, found.start)} ${rest.slice(found.end)}`;
    }
  }
  return { rest, attachments, rejected };
}

function appendNote(existing: string, line: string): string {
  return existing ? `${existing}\n${line}` : line;
}

export function parseGoogleDocMarkdown(
  markdown: string,
  options: { now: Date },
): ImportPlan {
  const nowIso = options.now.toISOString();
  const projects = new Map<string, ImportedProject>();
  const skipped: SkippedLine[] = [];

  let project: ImportedProject | null = null;
  let inHistory = false;
  let stage: ImportedStage | null = null;
  let task: ImportedTask | null = null;
  /** (project, stage, title, due) -> first line, to report duplicates. */
  const seen = new Map<string, number>();
  const reject = (lineNo: number, raw: string, urls: string[]) => {
    for (const url of urls) {
      skipped.push({
        line: lineNo,
        text: raw,
        reason: `link left out: ${urlScheme(url) ?? "this"} URLs are not allowed (${url})`,
      });
    }
  };

  const projectNamed = (name: string, archived: boolean): ImportedProject => {
    const key = normName(name);
    let p = projects.get(key);
    if (!p) {
      p = { name, archived, description: "", links: [], stages: [], tasks: [] };
      projects.set(key, p);
    }
    return p;
  };

  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((raw, index) => {
    const lineNo = index + 1;
    const line = raw.trim();
    if (!line) return;

    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1].length;
      const due = extractDue(clean(heading[2]));
      const title = clean(due.rest);
      if (!title) {
        skipped.push({ line: lineNo, text: raw, reason: "empty heading" });
        return;
      }
      task = null;
      if (level === 1) {
        inHistory = normName(title) === "history";
        project = inHistory
          ? projectNamed(HISTORY_PROJECT_NAME, true)
          : projectNamed(title, false);
        stage = null;
        if (due.date) {
          project.description = appendNote(project.description, due.date);
        }
        return;
      }
      if (!project) {
        skipped.push({
          line: lineNo,
          text: raw,
          reason: "stage heading before any project heading",
        });
        return;
      }
      const existing: ImportedStage | undefined = project.stages.find(
        (s) => normName(s.name) === normName(title),
      );
      stage = existing ?? { name: title, note: "", links: [] };
      if (!existing) project.stages.push(stage);
      if (due.date) {
        const note = due.time ? `${due.date} ${due.time}` : due.date;
        if (!stage.note.includes(note))
          stage.note = appendNote(stage.note, note);
      }
      return;
    }

    const box = TASK.exec(line);
    if (box) {
      if (!project) {
        skipped.push({
          line: lineNo,
          text: raw,
          reason: "task before any project heading",
        });
        return;
      }
      const done = DONE_BOXES.has(box[1]);
      const links = extractLinks(box[2]);
      reject(lineNo, raw, links.rejected);
      const due = extractDue(clean(links.rest));
      let title = clean(due.rest.replace(/\(\s*\)|\[\s*\]/g, " ")).replace(
        /\s+([:,.;])/g,
        "$1",
      );
      if (!title && links.attachments.length)
        title = attachmentLabel(links.attachments[0]);
      if (!title) {
        skipped.push({
          line: lineNo,
          text: raw,
          reason: "task without a title",
        });
        return;
      }
      let completedAt: Instant | null = null;
      if (done) {
        // At the due moment, but never in the future.
        const at = due.date
          ? warsawToInstant(
              due.date,
              due.time ?? DEFAULT_DUE_TIME,
            ).toISOString()
          : nowIso;
        completedAt = at < nowIso ? at : nowIso;
      }
      const key = [project.name, stage?.name ?? "", title, due.date ?? ""]
        .map(normName)
        .join("\u0000");
      const first = seen.get(key);
      task = {
        title,
        notes: "",
        done,
        dueDate: due.date,
        dueTime: due.date ? due.time : null,
        completedAt,
        stage: stage?.name ?? null,
        attachments: links.attachments,
        line: lineNo,
      };
      if (first !== undefined) {
        // Its notes are dropped with it.
        skipped.push({
          line: lineNo,
          text: raw,
          reason: `duplicate of line ${first}`,
        });
        return;
      }
      seen.set(key, lineNo);
      project.tasks.push(task);
      return;
    }

    const cleaned = noteText(line);
    const toggle = TOGGLE.exec(cleaned);
    if (inHistory && toggle && /^\d{4}$/.test(toggle[1].trim())) {
      // A year group in History: a label, not content.
      task = null;
      return;
    }
    if (task) {
      task.notes = appendNote(task.notes, cleaned);
    } else if (stage || project) {
      // Loose lines keep their text and also become links of the stage or project.
      const links = extractLinks(line, true);
      reject(lineNo, raw, links.rejected);
      if (stage) {
        stage.note = appendNote(stage.note, cleaned);
        stage.links.push(...links.attachments);
      } else {
        project!.description = appendNote(project!.description, cleaned);
        project!.links.push(...links.attachments);
      }
    } else {
      skipped.push({
        line: lineNo,
        text: raw,
        reason: "text before the first heading",
      });
    }
  });

  const list = [...projects.values()];
  const tasks = list.flatMap((p) => p.tasks);
  return {
    projects: list,
    skipped,
    counts: {
      projects: list.length,
      stages: list.reduce((n, p) => n + p.stages.length, 0),
      tasks: tasks.length,
      open: tasks.filter((t) => !t.done).length,
      done: tasks.filter((t) => t.done).length,
      attachments:
        tasks.reduce((n, t) => n + t.attachments.length, 0) +
        list.reduce(
          (n, p) =>
            n +
            p.links.length +
            p.stages.reduce((m, st) => m + st.links.length, 0),
          0,
        ),
    },
  };
}
