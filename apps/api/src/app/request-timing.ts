import { AsyncLocalStorage } from 'node:async_hooks';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';

/**
 * LP-156: which API calls are slow, and why. Every request is timed from arrival to the last byte,
 * with how many database queries it ran; one that takes `SLOW_MS` or more is logged as its route
 * *pattern* (`/api/social/profiles/:id`, never the id, the person, a body or a query string), its
 * time and its query count. That is enough to tell a slow query from many queries from a crowded
 * server, and holds nobody (like the error log, `docs/modules/errors.md`).
 */
export const SLOW_MS = Number(process.env['SLOW_REQUEST_MS'] ?? 400);

interface Timing {
  queries: number;
}

const store = new AsyncLocalStorage<Timing>();
let installed = false;

/** Counts each Mongo operation against the request it runs for. */
function countQueries() {
  if (installed) return;
  installed = true;
  mongoose.set('debug', () => {
    const timing = store.getStore();
    if (timing) timing.queries += 1;
  });
}

/** A route pattern with no ids: Express's matched route, else the path with id-like parts replaced. */
export function routePattern(req: Pick<Request, 'baseUrl' | 'route' | 'path' | 'originalUrl'>): string {
  const matched = (req.route as { path?: unknown } | undefined)?.path;
  if (typeof matched === 'string') return `${req.baseUrl ?? ''}${matched}`;
  return (req.originalUrl ?? req.path ?? '').split('?')[0].replace(/\/[0-9a-f]{24}(?=\/|$)/gi, '/:id').replace(/\/[0-9a-f-]{36}(?=\/|$)/gi, '/:uuid');
}

export function requestTiming(log: (line: string) => void = (line) => Logger.log(line, 'Timing')) {
  countQueries();
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS') return next();
    const started = process.hrtime.bigint();
    const timing: Timing = { queries: 0 };
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      if (ms < SLOW_MS) return;
      log(`slow ${req.method} ${routePattern(req)} ${Math.round(ms)}ms queries=${timing.queries} status=${res.statusCode}`);
    });
    store.run(timing, next);
  };
}

/**
 * LP-156: how far the database is. Five pings soon after the start, logged as their
 * median and their quickest: with a query count from the slow-call lines, it tells whether the time is the distance to the database.
 */
export async function logDatabaseDistance(connection: mongoose.Connection, log: (line: string) => void = (line) => Logger.log(line, 'Timing')) {
  try {
    // The connection may still be opening.
    await connection.asPromise();
    const admin = connection.db?.admin();
    if (!admin) return;
    const times: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const started = process.hrtime.bigint();
      await admin.ping();
      times.push(Number(process.hrtime.bigint() - started) / 1e6);
    }
    times.sort((a, b) => a - b);
    log(`database round trip ${times[2].toFixed(1)}ms (median of 5 pings, quickest ${times[0].toFixed(1)}ms)`);
  } catch {
    /* only a measurement */
  }
}
