import {
  FEATURE_RELEASE_TEMPLATE,
  applyWeekendRule,
  blueprintDue,
  countBlueprints,
  instantiateTemplate,
  templateFromProject,
  validateTemplateStages,
} from "./templates";
import type { TemplateStage } from "./types";

// Friday.
const ANCHOR = "2026-12-18";

describe("blueprint dates", () => {
  it("offsets from the anchor, negative too", () => {
    expect(blueprintDue({ title: "a", offsetDays: 3 }, ANCHOR)).toBe(
      "2026-12-21",
    );
    expect(blueprintDue({ title: "a", offsetDays: -4 }, ANCHOR)).toBe(
      "2026-12-14",
    );
    expect(blueprintDue({ title: "a" }, ANCHOR)).toBeNull();
    expect(blueprintDue({ title: "a", offsetDays: null }, ANCHOR)).toBeNull();
  });

  it("applies the weekend rule", () => {
    // +1 is Saturday.
    expect(blueprintDue({ title: "a", offsetDays: 1 }, ANCHOR)).toBe(
      "2026-12-19",
    );
    expect(
      blueprintDue({ title: "a", offsetDays: 1, weekend: "friday" }, ANCHOR),
    ).toBe("2026-12-18");
    expect(
      blueprintDue({ title: "a", offsetDays: 1, weekend: "monday" }, ANCHOR),
    ).toBe("2026-12-21");
    expect(applyWeekendRule("2026-12-20", "friday")).toBe("2026-12-18");
    expect(applyWeekendRule("2026-12-17", "monday")).toBe("2026-12-17");
  });
});

describe("instantiateTemplate", () => {
  const stages: TemplateStage[] = [
    {
      name: "Beta",
      note: "gate",
      tasks: [
        {
          title: " Build ",
          offsetDays: -1,
          time: "10:00",
          people: ["@Jess", "jess", "maya"],
          attachments: [
            { url: "https://x.slack.com/archives/C1" },
            { kind: "link" },
          ],
          subtasks: [
            { title: "Sub", offsetDays: 0, subtasks: [{ title: "too deep" }] },
          ],
        },
        { title: "No date", time: "10:00" },
      ],
    },
    { name: "", tasks: [{ title: "Loose" }] },
  ];

  it("dates tasks and keeps structure", () => {
    const planned = instantiateTemplate({ stages }, ANCHOR);
    expect(planned).toHaveLength(2);
    expect(planned[0]).toMatchObject({ name: "Beta", note: "gate" });
    const [build, noDate] = planned[0].tasks;
    expect(build).toMatchObject({
      title: "Build",
      dueDate: "2026-12-17",
      dueTime: "10:00",
      people: ["jess", "maya"],
    });
    expect(build.attachments).toHaveLength(1);
    expect(build.attachments[0].kind).toBe("slack_channel");
    expect(build.subtasks).toHaveLength(1);
    expect(build.subtasks[0]).toMatchObject({
      title: "Sub",
      dueDate: "2026-12-18",
      subtasks: [],
    });
    // A time without a date is dropped.
    expect(noDate).toMatchObject({ dueDate: null, dueTime: null });
    expect(planned[1]).toMatchObject({ name: "", tasks: [{ title: "Loose" }] });
  });

  it("instantiates the seeded example", () => {
    const planned = instantiateTemplate(FEATURE_RELEASE_TEMPLATE, "2027-03-03");
    expect(planned.map((s) => s.name)).toEqual([
      "Pre-production",
      "Production",
      "Beta",
      "Release",
    ]);
    const release = planned[3].tasks[0];
    expect(release).toMatchObject({ title: "Release", dueDate: "2027-03-03" });
    // Every dated task avoids weekends except "keep" ones.
    for (const s of planned)
      for (const t of s.tasks) expect(t.dueDate).not.toBeNull();
    expect(countBlueprints(FEATURE_RELEASE_TEMPLATE.stages)).toBe(15);
    expect(validateTemplateStages(FEATURE_RELEASE_TEMPLATE.stages)).toBeNull();
  });
});

describe("templateFromProject", () => {
  it("stores offsets from the anchor and round-trips", () => {
    const tpl = templateFromProject({
      name: " Launch ",
      kind: "project",
      anchor: ANCHOR,
      stages: [
        {
          name: "Beta",
          note: "",
          tasks: [
            {
              title: "Build",
              notes: "n",
              dueDate: "2026-12-16",
              dueTime: "11:00",
              people: ["jess"],
              attachments: [
                {
                  kind: "jira",
                  key: "A-1",
                  url: "https://huuugegames.atlassian.net/browse/A-1",
                  title: "",
                  channel: "",
                  author: "",
                  quote: "",
                },
              ],
              subtasks: [
                {
                  title: "Sub",
                  notes: "",
                  dueDate: null,
                  dueTime: null,
                  people: [],
                  attachments: [],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(tpl.name).toBe("Launch");
    const bp = tpl.stages[0].tasks[0];
    expect(bp).toMatchObject({
      title: "Build",
      offsetDays: -2,
      time: "11:00",
      people: ["jess"],
      weekend: "keep",
    });
    expect(bp.subtasks).toEqual([{ title: "Sub" }]);

    const again = instantiateTemplate(tpl, ANCHOR);
    expect(again[0].tasks[0]).toMatchObject({
      dueDate: "2026-12-16",
      dueTime: "11:00",
    });
    // Re-anchoring moves everything by the same amount.
    expect(instantiateTemplate(tpl, "2027-01-08")[0].tasks[0].dueDate).toBe(
      "2027-01-06",
    );
  });
});

describe("validateTemplateStages", () => {
  it("explains what is wrong", () => {
    expect(validateTemplateStages("x")).toMatch(/list/);
    const att = (attachments: unknown) =>
      validateTemplateStages([
        { name: "a", tasks: [{ title: "t", attachments }] },
      ]);
    expect(att(["https://example.com"])).toMatch(/must be an object/);
    expect(att([null])).toMatch(/must be an object/);
    expect(att([{ url: "javascript:alert(1)" }])).toMatch(
      /http, https, mailto or slack/,
    );
    expect(att([{ title: "nothing" }])).toMatch(/needs a url/);
    expect(att([{ url: "https://example.com" }, { key: "AB-1" }])).toBeNull();
    expect(validateTemplateStages([{ name: 1, tasks: [] }])).toMatch(/name/);
    expect(
      validateTemplateStages([{ name: "a", tasks: [{ title: "" }] }]),
    ).toMatch(/title/);
    expect(
      validateTemplateStages([
        { name: "a", tasks: [{ title: "t", offsetDays: 1.5 }] },
      ]),
    ).toMatch(/whole/);
    expect(
      validateTemplateStages([
        { name: "a", tasks: [{ title: "t", time: "9" }] },
      ]),
    ).toMatch(/HH:MM/);
    expect(
      validateTemplateStages([
        { name: "a", tasks: [{ title: "t", weekend: "sat" }] },
      ]),
    ).toMatch(/weekend/);
    expect(
      validateTemplateStages([
        {
          name: "a",
          tasks: [
            {
              title: "t",
              subtasks: [{ title: "s", subtasks: [{ title: "x" }] }],
            },
          ],
        },
      ]),
    ).toMatch(/subtasks/);
  });
});
