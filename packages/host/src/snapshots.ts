/**
 * Automatic daily JSON snapshots in `<dataDir>/backups/`, one per Warsaw
 * day (`taskbook-YYYY-MM-DD.json`), newest 14 kept. Written when the host
 * starts and checked every hour, so a Mac left running takes
 * one each day too.
 */
import {
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { SnapshotInfo } from "@taskbook/contracts";
import { warsawToday } from "@taskbook/core";
import type { Store } from "@taskbook/store";

export const SNAPSHOT_KEEP = 14;
const NAME = /^taskbook-(\d{4}-\d{2}-\d{2})\.json$/;

export class Snapshots {
  readonly dir: string;

  constructor(
    dataDir: string,
    private readonly store: Store,
    private readonly appVersion: string,
    private readonly keep = SNAPSHOT_KEEP,
  ) {
    this.dir = join(dataDir, "backups");
  }

  list(): SnapshotInfo[] {
    let names: string[] = [];
    try {
      names = readdirSync(this.dir);
    } catch {
      return [];
    }
    return names
      .map((file) => ({ file, m: NAME.exec(file) }))
      .filter((x): x is { file: string; m: RegExpExecArray } => x.m !== null)
      .map(({ file, m }) => ({
        file,
        date: m[1],
        bytes: statSync(join(this.dir, file)).size,
      }))
      .sort((a, b) => (a.date < b.date ? 1 : -1));
  }

  /** Write today's snapshot (replacing one from earlier today when forced). */
  take(force = false): SnapshotInfo | null {
    const date = warsawToday(this.store.now());
    const file = `taskbook-${date}.json`;
    if (!force && this.list().some((s) => s.date === date)) return null;
    mkdirSync(this.dir, { recursive: true });
    const body = JSON.stringify(this.store.exportBackup(this.appVersion));
    const path = join(this.dir, file);
    // Write then rename: a crash never leaves half a snapshot under the real name.
    writeFileSync(`${path}.tmp`, body, { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
    this.prune();
    return { file, date, bytes: Buffer.byteLength(body) };
  }

  private prune(): void {
    for (const s of this.list().slice(this.keep)) {
      rmSync(join(this.dir, s.file), { force: true });
    }
  }
}
