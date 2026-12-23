import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export type Prediction = {
  id: string;
  provider: string;
  statement: string;
  probability: number | null;
  deadline: string | null;
  made: string;
  source_url: string | null;
};

export type Stored = Prediction & { revision: number; recorded_at: string; recorded_day: string };

export type Resolution = {
  id: string;
  provider: string;
  revision: number;
  verdict: "correct" | "wrong";
  happened: boolean;
  genuine: boolean;
  brier: number | null;
  evidence: unknown[];
  resolved_at: string;
};

type Line = { kind: "prediction"; data: Stored } | { kind: "resolution"; data: Resolution };

const MAX_LINES = 50_000;

/** Append-only JSON lines. A revision or a new verdict is a new line; nothing is ever rewritten. */
export class Store {
  readonly lines: Line[] = [];
  private readonly path: string | null;

  constructor(path: string | null) {
    this.path = path;
    if (!path) return;
    mkdirSync(dirname(path), { recursive: true });
    let raw = "";
    try {
      raw = readFileSync(path, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        this.lines.push(JSON.parse(line) as Line);
      } catch {
        console.error("store: skipped an unreadable line");
      }
    }
    if (raw && !raw.endsWith("\n")) appendFileSync(path, "\n"); // keep a torn last write apart from the next
  }

  private append(line: Line): boolean {
    if (this.lines.length >= MAX_LINES) return false;
    if (this.path) appendFileSync(this.path, JSON.stringify(line) + "\n");
    this.lines.push(line);
    return true;
  }

  revisions(provider: string, id: string): Stored[] {
    return this.lines.flatMap((l) => (l.kind === "prediction" && l.data.provider === provider && l.data.id === id ? [l.data] : []));
  }

  /** Records a new revision only when something changed. Returns null when the store is full. */
  record(p: Prediction, recordedAt: string, recordedDay: string): Stored | null {
    const last = this.revisions(p.provider, p.id).at(-1);
    const same =
      last &&
      (["statement", "probability", "deadline", "source_url"] as const).every((k) => last[k] === p[k]) &&
      // an undated repeat keeps the day it was first made
      (last.made === p.made || p.made === recordedDay);
    if (same) return last;
    const stored: Stored = { ...p, revision: (last?.revision ?? 0) + 1, recorded_at: recordedAt, recorded_day: recordedDay };
    return this.append({ kind: "prediction", data: stored }) ? stored : null;
  }

  resolution(provider: string, id: string, revision: number): Resolution | undefined {
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const l = this.lines[i]!;
      if (l.kind === "resolution" && l.data.provider === provider && l.data.id === id && l.data.revision === revision) return l.data;
    }
    return undefined;
  }

  resolve(r: Resolution): void {
    const last = this.resolution(r.provider, r.id, r.revision);
    if (!last || last.happened !== r.happened || last.genuine !== r.genuine) this.append({ kind: "resolution", data: r });
  }

  /** Latest state of every prediction, grouped as provider -> id -> revisions. */
  all(): Stored[][] {
    const groups = new Map<string, Stored[]>();
    for (const l of this.lines) {
      if (l.kind !== "prediction") continue;
      const key = JSON.stringify([l.data.provider, l.data.id]);
      groups.set(key, [...(groups.get(key) ?? []), l.data]);
    }
    return [...groups.values()];
  }
}

export type Track = {
  provider: string;
  predictions: number;
  resolved: number;
  unresolved: number;
  not_genuine: number;
  mean_brier: number | null;
  calibration: { bucket: string; n: number; mean_probability: number; observed_frequency: number }[];
};

const round = (n: number) => Math.round(n * 10_000) / 10_000;

/** One score per prediction: its latest revision that was a genuine forecast. */
export function trackRecord(store: Store): Track[] {
  const byProvider = new Map<string, Stored[][]>();
  for (const revs of store.all()) byProvider.set(revs[0]!.provider, [...(byProvider.get(revs[0]!.provider) ?? []), revs]);
  return [...byProvider].map(([provider, groups]) => {
    const scored: { p: number; o: number }[] = [];
    let resolved = 0;
    let notGenuine = 0;
    let unresolved = 0;
    for (const revs of groups) {
      const results = revs.flatMap((r) => store.resolution(provider, r.id, r.revision) ?? []);
      const genuine = results.filter((r) => r.genuine).at(-1);
      if (genuine) {
        resolved++;
        const p = revs.find((r) => r.revision === genuine.revision)!.probability;
        if (p !== null) scored.push({ p, o: genuine.happened ? 1 : 0 });
      } else if (results.length) notGenuine++;
      else unresolved++;
    }
    const buckets = new Map<number, { p: number; o: number }[]>();
    for (const s of scored) {
      const b = Math.min(9, Math.floor(s.p * 10));
      buckets.set(b, [...(buckets.get(b) ?? []), s]);
    }
    const mean = (xs: number[]) => round(xs.reduce((a, b) => a + b, 0) / xs.length);
    return {
      provider,
      predictions: groups.length,
      resolved,
      unresolved,
      not_genuine: notGenuine,
      mean_brier: scored.length ? mean(scored.map((s) => (s.p - s.o) ** 2)) : null,
      calibration: [...buckets]
        .sort((a, b) => a[0] - b[0])
        .map(([b, xs]) => ({
          bucket: `${b / 10}-${(b + 1) / 10}`,
          n: xs.length,
          mean_probability: mean(xs.map((x) => x.p)),
          observed_frequency: mean(xs.map((x) => x.o)),
        })),
    };
  });
}
