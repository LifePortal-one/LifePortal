/**
 * LP-397: whether things read for everyone (or just now) may be kept in this process for a few
 * seconds (`access/kept-accounts.ts`, `posts/kept-pool.ts`). Off in the tests, which change rows
 * straight in the database where no write is seen; a test of the keeping itself turns it on.
 */
export const keepsInMemory = () =>
  process.env['KEEP_IN_MEMORY'] ? process.env['KEEP_IN_MEMORY'] === 'true' : process.env['NODE_ENV'] !== 'test';
