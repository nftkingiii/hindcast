import { addDays } from "./dates.ts";
import type { Rule } from "./parse.ts";
import type { Sources } from "./sources.ts";

export type Evidence = { url: string; date: string; detail: string };

/**
 * happened: did the statement come true (null = cannot be settled).
 * knownBy: the earliest day on which the answer was already public, used to catch back-dating.
 */
export type Finding = { happened: boolean | null; reason: string; evidence: Evidence[]; knownBy: string | null };

const open = (reason: string, evidence: Evidence[] = []): Finding => ({ happened: null, reason, evidence, knownBy: null });
const flip = (negated: boolean, value: boolean) => (negated ? !value : value);

/**
 * `after` is the day the prediction was made (null when the caller asked a plain question about an event).
 * Only evidence dated after it and up to `deadline` is used.
 * `wait`: a scored prediction is settled only once its deadline has passed; a question is settled as soon as it is met.
 */
export async function settle(rule: Rule, after: string | null, deadline: string, today: string, sources: Sources, wait = after !== null): Promise<Finding> {
  if (after && after >= deadline) return open("the prediction was made on or after its own deadline");
  const over = today > deadline;
  // a plain question may be answered as soon as the event has happened; a prediction waits for its deadline
  if (wait && !over) return open(`the deadline ${deadline} has not passed (today is ${today} in Sydney)`);

  switch (rule.type) {
    case "cisa_kev": {
      const kev = await sources.kev();
      const added = kev.added.get(rule.cve);
      const catalog = (date: string, detail: string): Evidence[] => [{ url: kev.url, date, detail }];
      if (added && after && added <= after) {
        return {
          ...open(`already true when made: ${rule.cve} entered KEV on ${added}`, catalog(added, `${rule.cve} dateAdded ${added}`)),
          knownBy: added,
        };
      }
      if (added && added <= deadline) {
        const detail = `${rule.cve} (${kev.vendor.get(rule.cve)}) dateAdded ${added}`;
        return { happened: flip(rule.negated, true), reason: `${rule.cve} was added to CISA KEV on ${added}`, evidence: catalog(added, detail), knownBy: added };
      }
      if (!over) return open(`${rule.cve} is not in KEV yet and the deadline ${deadline} has not passed`, catalog(kev.released, "catalog as released"));
      if (kev.released <= deadline) return open(`the KEV catalog has not been released since the deadline ${deadline}`);
      const detail = added ? `${rule.cve} dateAdded ${added}, after the deadline` : `${rule.cve} absent from the catalog released ${kev.released}`;
      return {
        happened: flip(rule.negated, false),
        reason: `${rule.cve} was not in CISA KEV by ${deadline}`,
        evidence: catalog(kev.released, detail),
        knownBy: addDays(deadline, 1),
      };
    }

    case "asx_close":
    case "asx_move": {
      const from = after ?? (rule.type === "asx_close" && rule.mode === "on" ? addDays(deadline, -1) : addDays(deadline, -31));
      if (rule.type === "asx_move" && !after) return open("a percentage move needs made_at, the day it is measured from");
      if (from >= today) return open(`not due yet: the deadline ${deadline} has not passed (today is ${today} in Sydney)`);
      const { url, bars } = await sources.closes(rule.ticker, from);
      // today's bar is only a close once the day is over
      const closed = bars.filter((b) => b.date < today);
      const window = closed.filter((b) => b.date <= deadline && (after ? b.date > after : true));
      const proof = (date: string, detail: string): Evidence => ({ url, date, detail });
      const covered = closed.some((b) => b.date >= deadline) || today > addDays(deadline, 4);

      let test: (close: number) => boolean;
      let what: string;
      const extra: Evidence[] = [];
      if (rule.type === "asx_close") {
        const p = rule.price;
        test = { above: (c: number) => c > p, at_least: (c: number) => c >= p, below: (c: number) => c < p, at_most: (c: number) => c <= p }[rule.comparator];
        what = `${rule.ticker} close ${rule.comparator.replace("_", " ")} A$${p}`;
      } else {
        const base = closed.filter((b) => b.date <= after!).at(-1);
        if (!base) return open(`no ${rule.ticker} close on or before ${after} to measure from`);
        test = (c) => {
          const move = ((rule.direction === "fall" ? base.close - c : c - base.close) / base.close) * 100;
          return rule.strict ? move > rule.percent : move >= rule.percent;
        };
        what = `${rule.ticker} ${rule.direction} of ${rule.strict ? "more than" : "at least"} ${rule.percent}% from A$${base.close}`;
        extra.push(proof(base.date, `starting close A$${base.close}`));
      }

      const scope = rule.mode === "on" ? window.slice(-1) : window;
      if (rule.mode === "on" && (!over || !covered)) return open(`no close yet for ${deadline}`);
      const hit = scope.find((b) => test(b.close));
      if (hit) {
        return {
          happened: flip(rule.negated, true),
          reason: `${what}: A$${hit.close} on ${hit.date}`,
          evidence: [...extra, proof(hit.date, `${rule.ticker} closed at A$${hit.close}`)],
          knownBy: hit.date,
        };
      }
      if (!over) return open(`not due yet: ${what} not seen${after ? ` after ${after}` : ""}, and the deadline ${deadline} has not passed`);
      if (!covered) return open(`${what}: not seen yet, and the window to ${deadline} is not complete`);
      const last = scope.at(-1);
      if (!last || (rule.mode === "on" && last.date < addDays(deadline, -5))) return open(`no ${rule.ticker} closes found in the window to ${deadline}`);
      const closes = scope.map((b) => b.close);
      return {
        happened: flip(rule.negated, false),
        reason: `${what}: never met in ${scope.length} close(s) from ${scope[0]!.date} to ${last.date}`,
        evidence: [...extra, proof(last.date, `closes ${scope[0]!.date} to ${last.date} ranged A$${Math.min(...closes)} to A$${Math.max(...closes)}`)],
        knownBy: addDays(deadline, 1),
      };
    }

    case "service_restored": {
      const page = await sources.page(rule.url);
      if (!page.published) return open("the official page carries no machine-readable date");
      if (after && page.published <= after) return open(`the official page is dated ${page.published}, not after the prediction`);
      const words = rule.service.replace(/^e-?commerce$/, "online").replace(/s$/, "");
      const sentences = page.text.split(/(?<=[.!?])\s+/).filter((s) => s.toLowerCase().includes(words));
      const down = sentences.find((s) => /\b(remain\w* (unavailable|offline|down|suspended)|still (unavailable|offline|down)|not yet (been )?restored|not (expected to )?(resume|return))/i.test(s));
      const up = sentences.find(
        (s) => /\b((has|have) been (fully )?restored|(is|are) (now )?(back online|restored|available again)|(has|have) (now )?resumed)\b/i.test(s) && !/\b(will|expect\w*|once|until|when|not|partial\w*|some)\b/i.test(s),
      );
      const quote = (s: string): Evidence[] => [{ url: page.url, date: page.published!, detail: `"${s.slice(0, 300)}"` }];
      if (up && !down && page.published <= deadline) {
        return { happened: flip(rule.negated, true), reason: `official page reports ${rule.service} restored`, evidence: quote(up), knownBy: page.published };
      }
      if (down && !up && page.published >= deadline) {
        return { happened: flip(rule.negated, false), reason: `official page dated ${page.published} says ${rule.service} was still down`, evidence: quote(down), knownBy: page.published };
      }
      return open(
        `the official page dated ${page.published} does not show whether ${rule.service} was restored by ${deadline}; silence is not evidence`,
        down ? quote(down) : [],
      );
    }
  }
}
