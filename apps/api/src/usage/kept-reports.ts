/** LP-379: how long a report is given again before it is worked out anew. */
export const REPORT_KEPT_MS = 5 * 60_000;

let last: Promise<unknown> = Promise.resolve();

/**
 * LP-379: the Numbers and Growth pages read every active day of every person. One is worked out at
 * a time, whoever asks, and its answer (counts only) is kept in memory for five minutes: the same
 * question twice, or five opened at once, never stack up in a small server's memory.
 */
export class KeptReports<T> {
  private readonly kept = new Map<string, { at: number; answer: Promise<T> }>();

  get(question: string, work: () => Promise<T>, now = Date.now()): Promise<T> {
    for (const [key, { at }] of this.kept) if (now - at >= REPORT_KEPT_MS) this.kept.delete(key);
    const held = this.kept.get(question);
    if (held) return held.answer;
    const answer = last.then(work, work);
    last = answer.catch(() => undefined);
    this.kept.set(question, { at: now, answer });
    // A report that failed is asked again next time.
    answer.catch(() => this.kept.delete(question));
    return answer;
  }
}
