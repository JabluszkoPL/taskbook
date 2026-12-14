/**
 * Applying a Google Doc import plan (from core's parseGoogleDocMarkdown).
 *
 * Projects and stages merge by name (case-insensitive). A task is skipped
 * when its project already holds one with the same title and due date, so
 * importing the same document twice creates nothing the second time. The
 * dry run is the same code inside a transaction that is rolled back (see
 * Store.importMarkdown), so the preview counts are exactly what applying
 * would do.
 */
import type { ImportProjectReport, ImportReport } from "@taskbook/contracts";
import { normName, type ImportPlan } from "@taskbook/core";
import type { Tx } from "./context";
import {
  createProject,
  createStage,
  updateProject,
  updateStage,
} from "./projects";
import { allProjects, allTasks, stagesOf } from "./reads";
import { createTask } from "./tasks";

function count(tx: Tx, table: string): number {
  return Number(
    tx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)?.n ?? 0,
  );
}

export function applyImportPlan(
  tx: Tx,
  plan: ImportPlan,
  dryRun: boolean,
): ImportReport {
  const peopleBefore = count(tx, "people");
  const attachmentsBefore = count(tx, "attachments");
  const projects: ImportProjectReport[] = [];
  let stagesCreated = 0;
  let tasksCreated = 0;
  let existingTasks = 0;

  for (const p of plan.projects) {
    let project = allProjects(tx.db).find(
      (x) => normName(x.name) === normName(p.name),
    );
    const created = !project;
    if (!project) {
      project = createProject(
        tx,
        {
          name: p.name,
          description: p.description,
          status: p.archived ? "archived" : "active",
        },
        `Project "${p.name}" imported from the Google Doc`,
      );
    } else if (p.description && !project.description.includes(p.description)) {
      project = updateProject(tx, project.id, {
        description: project.description
          ? `${project.description}\n${p.description}`
          : p.description,
      });
    }

    let newStages = 0;
    const stageIds = new Map<string, string>();
    for (const s of p.stages) {
      const existing = stagesOf(tx.db, project.id).find(
        (x) => normName(x.name) === normName(s.name),
      );
      if (existing) {
        stageIds.set(normName(s.name), existing.id);
        if (s.note && !existing.note.includes(s.note)) {
          updateStage(tx, existing.id, {
            note: existing.note ? `${existing.note}\n${s.note}` : s.note,
          });
        }
      } else {
        const stage = createStage(tx, project.id, {
          name: s.name,
          note: s.note,
        });
        stageIds.set(normName(s.name), stage.id);
        newStages++;
      }
    }

    let newTasks = 0;
    let existing = 0;
    for (const t of p.tasks) {
      const projectId = project.id;
      const dup = allTasks(tx.db).some(
        (x) =>
          x.projectId === projectId &&
          normName(x.title) === normName(t.title) &&
          x.dueDate === t.dueDate,
      );
      if (dup) {
        existing++;
        continue;
      }
      createTask(
        tx,
        {
          title: t.title,
          notes: t.notes,
          projectId,
          stageId: t.stage ? (stageIds.get(normName(t.stage)) ?? null) : null,
          status: t.done ? "done" : "todo",
          dueDate: t.dueDate,
          dueTime: t.dueTime,
          attachments: t.attachments,
        },
        { summary: "Imported from the Google Doc", completedAt: t.completedAt },
      );
      newTasks++;
    }

    stagesCreated += newStages;
    tasksCreated += newTasks;
    existingTasks += existing;
    projects.push({
      name: project.name,
      created,
      archived: project.status === "archived",
      newStages,
      newTasks,
      existingTasks: existing,
    });
  }

  const report: ImportReport = {
    dryRun,
    parsed: plan.counts,
    created: {
      projects: projects.filter((p) => p.created).length,
      stages: stagesCreated,
      tasks: tasksCreated,
      attachments: count(tx, "attachments") - attachmentsBefore,
      people: count(tx, "people") - peopleBefore,
    },
    existingTasks,
    projects,
    skipped: plan.skipped,
  };
  tx.record({
    kind: "import_applied",
    entity: "system",
    summary: `Imported from the Google Doc: ${tasksCreated} new task${tasksCreated === 1 ? "" : "s"}, ${existingTasks} already there, ${plan.skipped.length} line${plan.skipped.length === 1 ? "" : "s"} skipped`,
    after: report.created,
  });
  return report;
}
