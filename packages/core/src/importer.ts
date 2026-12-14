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
 *    heading, the stage's note (under a `##`) or the project's description.
 *
 * Done items without a date are completed "now"; with a date, at that date
 * and time (09:00 when none). Lines before the first heading are skipped and
 * reported.
 */
import { isIsoDate, normalizeClockTime, warsawToInstant } from "./dates";
import { attachmentLabel, findUrls, normalizeAttachment } from "./links";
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
}

export interface ImportedProject {
  name: string;
  archived: boolean;
  description: string;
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
const TASK = /^(?:[-*+]\s+)?(☐|☑|☒|✅|✔|\[ \]|\[[xX]\])\s*(.*)$/u;
const DONE_BOXES = new Set(["☑", "☒", "✅", "✔", "[x]", "[X]"]);
const TOGGLE = /^▸\s*(.*)$/u;
const DUE =
  /(^|\s)[^\w\s]{1,8}\s*(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}:\d{2}))?(?=\s|$)/u;
const MD_LINK = /\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g;
const ANGLE_URL = /<(https?:\/\/[^>\s]+)>/g;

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
  const rest = `${text.slice(0, m.index)}${m[1]} ${text.slice(m.index + m[0].length)}`;
  return { rest, date: m[2], time };
}

function extractLinks(text: string): {
  rest: string;
  attachments: AttachmentData[];
} {
  const attachments: AttachmentData[] = [];
  let rest = text.replace(MD_LINK, (_all, label: string, url: string) => {
    const att = normalizeAttachment({ url, title: clean(label) });
    if (att) attachments.push(att);
    return " ";
  });
  rest = rest.replace(ANGLE_URL, (_all, url: string) => {
    const att = normalizeAttachment({ url });
    if (att) attachments.push(att);
    return " ";
  });
  const bare = findUrls(rest);
  for (const found of bare) {
    const att = normalizeAttachment({ url: found.url });
    if (att) attachments.push(att);
  }
  for (const found of [...bare].reverse()) {
    rest = `${rest.slice(0, found.start)} ${rest.slice(found.end)}`;
  }
  return { rest, attachments };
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

  const projectNamed = (name: string, archived: boolean): ImportedProject => {
    const key = normName(name);
    let p = projects.get(key);
    if (!p) {
      p = { name, archived, description: "", stages: [], tasks: [] };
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
      stage = existing ?? { name: title, note: "" };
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
      const due = extractDue(clean(links.rest));
      let title = clean(due.rest).replace(/\s+([:,.;])/g, "$1");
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
        completedAt = due.date
          ? warsawToInstant(
              due.date,
              due.time ?? DEFAULT_DUE_TIME,
            ).toISOString()
          : nowIso;
      }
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
    } else if (stage) {
      stage.note = appendNote(stage.note, cleaned);
    } else if (project) {
      project.description = appendNote(project.description, cleaned);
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
      attachments: tasks.reduce((n, t) => n + t.attachments.length, 0),
    },
  };
}
