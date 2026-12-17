import { checkBackup, encodeSse } from "./index";

describe("encodeSse", () => {
  it("frames an event", () => {
    expect(encodeSse({ type: "open_task", taskId: "t1" })).toBe(
      'event: open_task\ndata: {"type":"open_task","taskId":"t1"}\n\n',
    );
  });
});

describe("checkBackup", () => {
  const data = {
    projects: [],
    stages: [],
    tasks: [],
    people: [],
    taskPeople: [],
    attachments: [],
    comments: [],
    history: [],
    templates: [],
    notifications: [],
  };

  it("accepts a well-formed backup", () => {
    expect(
      checkBackup({ format: "taskbook-backup", version: 1, data }),
    ).toBeNull();
  });

  it("explains what is wrong", () => {
    expect(checkBackup(null)).toMatch(/Not a backup/);
    expect(checkBackup({ format: "x" })).toMatch(/format/);
    expect(checkBackup({ format: "taskbook-backup", version: 2 })).toMatch(
      /version/,
    );
    expect(
      checkBackup({
        format: "taskbook-backup",
        version: 1,
        data: { ...data, tasks: {} },
      }),
    ).toMatch(/tasks/);
    expect(
      checkBackup({
        format: "taskbook-backup",
        version: 1,
        data: { ...data, taskBlockers: {} },
      }),
    ).toMatch(/taskBlockers/);
  });

  it("accepts blocker links, and a backup from before them", () => {
    expect(
      checkBackup({
        format: "taskbook-backup",
        version: 1,
        data: { ...data, taskBlockers: [] },
      }),
    ).toBeNull();
  });

  it("accepts checklists, and a backup from before them", () => {
    const backup = (extra: object) => ({
      format: "taskbook-backup",
      version: 1,
      data: { ...data, ...extra },
    });
    expect(checkBackup(backup({ checklists: [] }))).toBeNull();
    expect(checkBackup(backup({ checklists: {} }))).toMatch(/checklists/);
  });

  it("accepts talking points, and a backup from before them", () => {
    const backup = (extra: object) => ({
      format: "taskbook-backup",
      version: 1,
      data: { ...data, ...extra },
    });
    expect(checkBackup(backup({}))).toBeNull();
    expect(checkBackup(backup({ talkingPoints: [] }))).toBeNull();
    expect(checkBackup(backup({ talkingPoints: "x" }))).toMatch(
      /talkingPoints/,
    );
  });
});
