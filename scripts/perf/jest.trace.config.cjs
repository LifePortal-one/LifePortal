/**
 * LP-357: the integration suite with the per-request tracer, so every route the tests call gets an
 * operation count and the code behind each operation (see README.md, "Measuring").
 *
 *   LP_PERF_TRACE=$PWD/tmp/perf-audit/suite.ndjson INTEGRATION_MONGODB_URI=mongodb://127.0.0.1:27041 \
 *     npx jest -c scripts/perf/jest.trace.config.cjs --runInBand integration/<one>.integration.ts
 *
 * One file per process: the whole suite in one runs out of memory with the tracer on.
 */
const base = require('../../integration/jest.config.cjs');

module.exports = { ...base, rootDir: '../..', displayName: 'integration-trace', setupFiles: ['<rootDir>/scripts/perf/trace-preload.cjs'], setupFilesAfterEnv: ['<rootDir>/scripts/perf/jest.trace.wait.cjs'] };
