/* LP-357: the tracer writes a request's line 1.5 s after its answer (to count the work after it). Jest
 * ends sooner than that, so each file waits for its last lines. */
afterAll(() => new Promise((resolve) => setTimeout(resolve, Number(process.env.LP_PERF_LATE_MS ?? 1500) + 300)));
