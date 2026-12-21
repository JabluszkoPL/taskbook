import { useEffect, useId, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type {
  Appearance,
  TaskRowSize,
  CelebrationSettings,
  CelebrationVolume,
  DoneHighlight,
  DoneTasksMode,
  DoneTasksSettings,
  NotificationSettings,
} from "@taskbook/core";
import {
  CELEBRATION_EVERY_MAX,
  CELEBRATION_EVERY_MIN,
  DONE_HIDE_SECONDS,
  DONE_SECONDS_CHOICES,
} from "@taskbook/core";
import { api } from "../lib/api";
import { useAppData } from "../lib/appData";
import {
  CELEBRATION_VARIANTS,
  VARIANT_LABEL,
  celebrate,
  useCelebration,
} from "../lib/celebrate";
import { doneSound } from "../lib/doneSound";
import { undoKeyLabel } from "../lib/dom";
import { hostBridge, setOpenAtLogin } from "../lib/hostBridge";
import {
  browserNotificationPermission,
  requestBrowserNotifications,
} from "../lib/notify";
import { useTaskActions } from "../lib/taskActions";
import { BackupSection } from "../components/layout/BackupSection";
import { ImportSection } from "../components/layout/ImportSection";
import { JiraSection } from "../components/layout/JiraSection";
import { McpSection } from "../components/layout/McpSection";
import { SettingsGroup, SettingsRow } from "../components/layout/SettingsRows";
import { UpdatesRow } from "../components/layout/UpdatesRow";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { DraftInput } from "../components/ui/DraftField";
import { Icon, type IconName } from "../components/ui/Icon";
import { Page, PageHeader } from "../components/ui/Page";
import { Segmented } from "../components/ui/Segmented";
import { Stepper } from "../components/ui/Stepper";

type SectionId =
  | "general"
  | "notifications"
  | "celebrations"
  | "mcp"
  | "jira"
  | "backup"
  | "import"
  | "about";

const SECTIONS: { id: SectionId; label: string; icon: IconName }[] = [
  { id: "general", label: "General", icon: "sliders" },
  { id: "notifications", label: "Notifications", icon: "bell" },
  { id: "celebrations", label: "Celebrations", icon: "rocket" },
  { id: "mcp", label: "AI assistants", icon: "sparkle" },
  { id: "jira", label: "Jira", icon: "jira" },
  { id: "backup", label: "Backup", icon: "download" },
  { id: "import", label: "Import", icon: "upload" },
  { id: "about", label: "About", icon: "info" },
];

export function SettingsPage() {
  const { section } = useParams();
  const current: SectionId = SECTIONS.some((s) => s.id === section)
    ? (section as SectionId)
    : "general";
  return (
    <Page>
      <PageHeader title="Settings" />
      <div className="settings-layout settings-page">
        <nav className="settings-tabs" aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <Link
              key={s.id}
              to={s.id === "general" ? "/settings" : `/settings/${s.id}`}
              className={"settings-tab" + (s.id === current ? " active" : "")}
              aria-current={s.id === current ? "page" : undefined}
            >
              <Icon name={s.icon} size={15} />
              {s.label}
            </Link>
          ))}
        </nav>
        <div className="settings-panel">
          {current === "general" && <GeneralSection />}
          {current === "notifications" && <NotificationsSection />}
          {current === "celebrations" && <CelebrationsSection />}
          {current === "mcp" && <McpSection />}
          {current === "jira" && <JiraSection />}
          {current === "backup" && <BackupSection />}
          {current === "import" && <ImportSection />}
          {current === "about" && <AboutSection />}
        </div>
      </div>
    </Page>
  );
}

function GeneralSection() {
  const id = useId();
  const app = useAppData();
  const act = useTaskActions();
  const desktop = hostBridge();
  const [busy, setBusy] = useState(false);
  return (
    <SettingsGroup title="General" icon="sliders">
      <SettingsRow
        label="Appearance"
        hint={
          <p className="settings-hint">
            System follows your Mac's light or dark mode.
          </p>
        }
      >
        <Segmented<Appearance>
          label="Appearance"
          size="sm"
          value={app.settings.appearance}
          onChange={(appearance) =>
            void act.run(api.patchSettings({ appearance }))
          }
          options={[
            {
              value: "system",
              label: (
                <>
                  <Icon name="monitor" size={13} />
                  System
                </>
              ),
              ariaLabel: "System",
            },
            {
              value: "light",
              label: (
                <>
                  <Icon name="sun" size={13} />
                  Light
                </>
              ),
              ariaLabel: "Light",
            },
            {
              value: "dark",
              label: (
                <>
                  <Icon name="moon" size={13} />
                  Dark
                </>
              ),
              ariaLabel: "Dark",
            },
          ]}
        />
      </SettingsRow>
      <SettingsRow
        label="Task rows"
        hint={
          <p className="settings-hint">
            {app.settings.taskRows === "twoLine"
              ? "Project, attachments and counts sit on a second line under every title."
              : "Project, attachments and counts follow the title on one line when they fit."}
          </p>
        }
      >
        <Segmented<TaskRowSize>
          label="Task rows"
          size="sm"
          value={app.settings.taskRows}
          onChange={(taskRows) => void act.run(api.patchSettings({ taskRows }))}
          options={[
            { value: "compact", label: "Compact" },
            { value: "twoLine", label: "Two lines" },
          ]}
        />
      </SettingsRow>
      <DoneTasksRows />
      <SettingsRow
        label="Focus length"
        hint={
          <p className="settings-hint">
            What "Start focus" in a row's menu and the palette sets. The task
            panel offers 25 and 50 minutes and a custom length. The chime at the
            end plays when celebration sound is on.
          </p>
        }
      >
        <Segmented<"25" | "50">
          label="Focus length"
          size="sm"
          value={String(app.settings.focus.defaultMinutes) as "25" | "50"}
          onChange={(v) =>
            void act.run(
              api.patchSettings({
                focus: { defaultMinutes: v === "50" ? 50 : 25 },
              }),
            )
          }
          options={[
            { value: "25", label: "25 min" },
            { value: "50", label: "50 min" },
          ]}
        />
      </SettingsRow>
      <SettingsRow
        label="Open at login"
        htmlFor={`${id}-login`}
        hint={
          <p className="settings-hint">
            {desktop
              ? "Start Taskbook when you log in to your Mac, so reminders always fire."
              : "Applies to the Mac app; this browser tab can only store the choice."}
          </p>
        }
      >
        <input
          id={`${id}-login`}
          type="checkbox"
          className="settings-switch"
          checked={app.settings.openAtLogin}
          disabled={busy}
          onChange={async (e) => {
            const want = e.target.checked;
            setBusy(true);
            const applied = await setOpenAtLogin(want);
            await act.run(api.patchSettings({ openAtLogin: applied ?? want }));
            setBusy(false);
          }}
        />
      </SettingsRow>
      <SettingsRow label="Keyboard shortcuts" stacked hint={<ShortcutList />} />
    </SettingsGroup>
  );
}

/** "0.5 s" / "1 second" style labels for the done-task timings. */
const shortSeconds = (n: number) => `${n} s`;
const longSeconds = (n: number) => `${n} ${n === 1 ? "second" : "seconds"}`;

/** What a list does with a task marked done there (lib/lingering.ts). */
function DoneTasksRows() {
  const id = useId();
  const app = useAppData();
  const act = useTaskActions();
  const done = app.settings.doneTasks;
  const kept = done.mode === "untilTomorrow";
  const patch = (p: Partial<DoneTasksSettings>) =>
    void act.run(api.patchSettings({ doneTasks: p }));
  return (
    <>
      <SettingsRow
        label="Done tasks"
        hint={
          <p className="settings-hint">
            {kept
              ? "A task you mark done stays in its list, checked, until midnight."
              : `A task you mark done stays in its list for ${shortSeconds(done.seconds)}, with a countdown, then ${done.hideSeconds > 0 ? `slides away over ${shortSeconds(done.hideSeconds)}` : "disappears at once"}.`}
          </p>
        }
      >
        <Segmented<DoneTasksMode>
          label="Done tasks"
          size="sm"
          value={done.mode}
          onChange={(mode) => patch({ mode })}
          options={[
            { value: "countdown", label: "Hide after a countdown" },
            { value: "untilTomorrow", label: "Keep until tomorrow" },
          ]}
        />
      </SettingsRow>
      <SettingsRow
        label="Countdown"
        hint={
          <p className="settings-hint">
            {kept
              ? "Choose Hide after a countdown to set it."
              : `How long a done task stays before it hides: now ${longSeconds(done.seconds)}.`}
          </p>
        }
      >
        <Segmented<string>
          label="Countdown"
          size="sm"
          value={String(done.seconds)}
          onChange={(v) => patch({ seconds: Number(v) })}
          options={DONE_SECONDS_CHOICES.map((n) => ({
            value: String(n),
            label: shortSeconds(n),
            ariaLabel: longSeconds(n),
            disabled: kept,
          }))}
        />
      </SettingsRow>
      <SettingsRow
        label="Hide animation"
        hint={
          <p className="settings-hint">
            {kept
              ? "Choose Hide after a countdown to set it."
              : done.hideSeconds > 0
                ? `How long the row takes to slide away: now ${longSeconds(done.hideSeconds)}.`
                : "How long the row takes to slide away: now instant, it just disappears."}
          </p>
        }
      >
        <Segmented<string>
          label="Hide animation"
          size="sm"
          value={String(done.hideSeconds)}
          onChange={(v) => patch({ hideSeconds: Number(v) })}
          options={DONE_HIDE_SECONDS.map((n) => ({
            value: String(n),
            label: n === 0 ? "Instant" : shortSeconds(n),
            ariaLabel: n === 0 ? "Instant" : `Hide over ${longSeconds(n)}`,
            disabled: kept,
          }))}
        />
      </SettingsRow>
      <SettingsRow
        label="Highlight"
        hint={
          <p className="settings-hint">
            The colour behind a done row, shrinking as the countdown runs.
          </p>
        }
      >
        <Segmented<DoneHighlight>
          label="Highlight"
          size="sm"
          value={done.highlight}
          onChange={(highlight) => patch({ highlight })}
          options={[
            { value: "subtle", label: "Subtle", disabled: kept },
            { value: "medium", label: "Medium", disabled: kept },
            { value: "strong", label: "Strong", disabled: kept },
          ]}
        />
      </SettingsRow>
      <SettingsRow
        label="Sound"
        htmlFor={`${id}-sound`}
        hint={
          <p className="settings-hint">
            A short sound, one of five at random, when you mark a task done in
            this window. Not for tasks done elsewhere or by your AI assistant.
          </p>
        }
      >
        <input
          id={`${id}-sound`}
          type="checkbox"
          className="settings-switch"
          checked={done.sound}
          onChange={(e) => patch({ sound: e.target.checked })}
        />
        <Button
          small
          variant="ghost"
          icon="play"
          aria-label="Play a done sound"
          onClick={() => doneSound.preview()}
        >
          Play
        </Button>
      </SettingsRow>
    </>
  );
}

function ShortcutList() {
  const rows: [string, string][] = [
    ["N", "New task (quick add)"],
    ["⌘K or /", "Search and commands"],
    ["Enter", "Open the focused task"],
    ["X", "Mark the focused (or open) task done / not done"],
    ["*", "Star or unstar the selected, focused (or open) task"],
    ["↑ ↓", "Move between tasks"],
    ["Space, ⌘-click, ⇧-click", "Select tasks for bulk actions"],
    ["F2 or double-click", "Rename a task in place"],
    ["Esc", "Clear the selection, then close the panel"],
    [
      undoKeyLabel(),
      "Undo the last change (done, status, move, date, delete, bulk)",
    ],
    ["[", "Collapse or expand the sidebar"],
  ];
  return (
    <dl className="shortcut-list">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>
            <kbd>{k}</kbd>
          </dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function NotificationsSection() {
  const id = useId();
  const app = useAppData();
  const act = useTaskActions();
  const n = app.settings.notifications;
  const [permission, setPermission] = useState(browserNotificationPermission());
  const patch = (p: Partial<NotificationSettings>) =>
    void act.run(api.patchSettings({ notifications: p }));

  const sw = (
    key:
      | "due"
      | "reminder"
      | "digest"
      | "quietWeekends"
      | "jiraDone"
      | "somedayReview"
      | "focusEnd",
    label: string,
    hint: string,
  ) => (
    <SettingsRow
      label={label}
      htmlFor={`${id}-${key}`}
      hint={<p className="settings-hint">{hint}</p>}
    >
      <input
        id={`${id}-${key}`}
        type="checkbox"
        className="settings-switch"
        checked={n[key]}
        onChange={(e) => patch({ [key]: e.target.checked })}
      />
    </SettingsRow>
  );

  return (
    <>
      <SettingsGroup title="Notifications" icon="bell">
        {sw(
          "due",
          "Due dates",
          "At the due time, or 09:00 when a task has no time.",
        )}
        {sw("reminder", "Reminders", "At a task's reminder time.")}
        {sw(
          "digest",
          "Daily digest",
          "On weekdays: what is overdue and due today.",
        )}
        <SettingsRow label="Digest time" htmlFor={`${id}-time`}>
          <DraftInput
            id={`${id}-time`}
            type="time"
            value={n.digestTime}
            // The Someday review goes out at the digest time too.
            disabled={!n.digest && !n.somedayReview}
            validate={(v) => (v ? null : "The digest needs a time.")}
            onCommit={(digestTime) => patch({ digestTime })}
          />
        </SettingsRow>
        {sw(
          "quietWeekends",
          "Quiet weekends",
          "No due notifications on Saturdays and Sundays.",
        )}
        {sw(
          "jiraDone",
          "Jira done",
          "When every Jira ticket of an open task turns done: complete it? The task still shows a Complete button when this is off.",
        )}
        {sw(
          "somedayReview",
          "Someday review",
          "On the first Monday of each month at the digest time: how many tasks wait in Someday (nothing when it is empty).",
        )}
        {sw(
          "focusEnd",
          "Focus done",
          'When a focus session\'s time is up: "Focus done: <title>". The window still asks what next when this is off.',
        )}
      </SettingsGroup>
      {!hostBridge() && (
        <SettingsGroup
          title="In this browser"
          icon="monitor"
          status={
            <Badge
              tone={
                permission === "granted"
                  ? "success"
                  : permission === "denied"
                    ? "danger"
                    : "neutral"
              }
              dot
            >
              {permission === "granted"
                ? "Allowed"
                : permission === "denied"
                  ? "Blocked"
                  : permission === "unsupported"
                    ? "Not supported"
                    : "Not asked"}
            </Badge>
          }
          description={
            <p>
              Without the Mac app, notifications show in this tab's browser
              while it is open. They are always in the bell, too.
            </p>
          }
        >
          {permission !== "granted" && permission !== "unsupported" && (
            <div className="settings-actions">
              <Button
                icon="bell"
                onClick={async () =>
                  setPermission(await requestBrowserNotifications())
                }
              >
                Allow browser notifications
              </Button>
            </div>
          )}
        </SettingsGroup>
      )}
    </>
  );
}

const tasksWord = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;

/** "3, 6, 9, ..." for the stepper's hint. */
const milestonesText = (n: number) =>
  `${[1, 2, 3].map((i) => i * n).join(", ")}, ...`;

const VOLUME_OPTIONS: { value: CelebrationVolume; label: string }[] = [
  { value: "low", label: "Quiet" },
  { value: "medium", label: "Normal" },
  { value: "high", label: "Loud" },
];

/**
 * The full-window celebration on every Nth task of the day
 * (lib/celebrate.ts), N set here with a stepper. Previews play here whether it is on or off, and only
 * here: leaving the section ends them.
 *
 * Stop sits in the group's heading, clear of the banner a preview puts over
 * the middle of the window. It is always there, so nothing moves when a
 * preview starts and focus has somewhere to stay when one ends; while no
 * preview plays it is only marked as disabled.
 */
function CelebrationsSection() {
  const id = useId();
  const app = useAppData();
  const act = useTaskActions();
  const c = app.settings.celebrations;
  const previewing = useCelebration()?.preview === true;
  const patch = (p: Partial<CelebrationSettings>) =>
    void act.run(api.patchSettings({ celebrations: p }));
  // The stepper moves at once; the host's answer catches up.
  const [every, setEvery] = useState(c.every);
  useEffect(() => setEvery(c.every), [c.every]);

  // The previews go with their controls. An earned celebration stays. Under
  // StrictMode the extra cleanup at mount finds no preview to end.
  useEffect(
    () => () => {
      if (celebrate.current()?.preview) celebrate.stop();
    },
    [],
  );

  return (
    <SettingsGroup
      title="Celebrations"
      icon="rocket"
      status={
        <Button
          small
          variant="ghost"
          aria-label="Stop preview"
          aria-disabled={!previewing}
          onClick={() => {
            // Not an earned one: that is not this button's to end.
            if (celebrate.current()?.preview) celebrate.stop();
          }}
        >
          Stop
        </Button>
      }
    >
      <SettingsRow
        label="Celebrate milestones"
        htmlFor={`${id}-enabled`}
        hint={
          <p className="settings-hint">
            A full-window celebration every{" "}
            {every === 1 ? "task" : tasksWord(every)} you finish in a day.
          </p>
        }
      >
        <input
          id={`${id}-enabled`}
          type="checkbox"
          className="settings-switch"
          checked={c.enabled}
          onChange={(e) => patch({ enabled: e.target.checked })}
        />
      </SettingsRow>
      <SettingsRow
        label="Tasks per celebration"
        hint={
          <p className="settings-hint">
            {c.enabled
              ? `Celebrates at ${milestonesText(every)} tasks done in a day. 3 by default.`
              : "Turn Celebrate milestones on to set it."}
          </p>
        }
      >
        <Stepper
          label="Tasks per celebration"
          value={every}
          min={CELEBRATION_EVERY_MIN}
          max={CELEBRATION_EVERY_MAX}
          format={tasksWord}
          disabled={!c.enabled}
          onChange={(n) => {
            setEvery(n);
            patch({ every: n });
          }}
        />
      </SettingsRow>
      <SettingsRow
        label="Sound"
        htmlFor={`${id}-sound`}
        hint={
          <p className="settings-hint">
            Off by default. Sounds are quiet and last a few seconds.
          </p>
        }
      >
        <input
          id={`${id}-sound`}
          type="checkbox"
          className="settings-switch"
          checked={c.sound}
          onChange={(e) => patch({ sound: e.target.checked })}
        />
      </SettingsRow>
      <SettingsRow
        label="Volume"
        hint={
          !c.sound && (
            <p className="settings-hint">Turn Sound on to set the volume.</p>
          )
        }
      >
        <Segmented<CelebrationVolume>
          label="Volume"
          size="sm"
          value={c.volume}
          onChange={(volume) => patch({ volume })}
          options={VOLUME_OPTIONS.map((o) => ({ ...o, disabled: !c.sound }))}
        />
      </SettingsRow>
      <SettingsRow
        label="Preview"
        stacked
        hint={
          <p className="settings-hint">
            Previews play sound only when Sound is on. If your system reduces
            motion, only the banner shows.
          </p>
        }
      >
        {CELEBRATION_VARIANTS.map((variant) => (
          <Button
            key={variant}
            small
            onClick={() => celebrate.preview(variant, c)}
          >
            {VARIANT_LABEL[variant]}
          </Button>
        ))}
        <Button
          small
          variant="primary"
          icon="play"
          onClick={() => celebrate.previewAll(c)}
        >
          Play all
        </Button>
      </SettingsRow>
    </SettingsGroup>
  );
}

function AboutSection() {
  const app = useAppData();
  const desktop = hostBridge();
  return (
    <SettingsGroup
      title="About Taskbook"
      icon="book"
      description={
        <p>
          A personal, local-first to-do app: projects, stages, people,
          templates, reminders and an MCP endpoint. Your data stays on this Mac.
        </p>
      }
    >
      <SettingsRow label="Version">
        <span className="settings-value">v{app.version}</span>
      </SettingsRow>
      <UpdatesRow />
      <SettingsRow label="Running in">
        <span className="settings-value">
          {desktop
            ? `Mac app${desktop.version ? ` v${desktop.version}` : ""}`
            : "Browser (standalone host)"}
        </span>
      </SettingsRow>
      <SettingsRow label="Web app build">
        <span className="settings-value">v{__TASKBOOK_VERSION__}</span>
      </SettingsRow>
    </SettingsGroup>
  );
}
