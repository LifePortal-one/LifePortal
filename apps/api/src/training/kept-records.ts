import type { RecordEntry } from '@life-portal/shared-types';
import { KeptPerPerson } from '../common/kept-per-person';
import { perRequest } from '../common/request-memo';

/**
 * LP-441: the records a person set lately. A record is one only against every set before it, so
 * finding them reads an exercise's whole history: thousands of sets for somebody who brought years
 * of workouts along, on every opening of Home, of the portal and for the phone's widgets, though
 * they change only when training (or a weigh-in, for lifts with body weight) is written. The
 * schemas of those rows are watched where they are defined.
 */
export const keptRecords = new KeptPerPerson<readonly (RecordEntry & { exerciseName: string })[]>({
  forMs: 6 * 60 * 60_000,
  people: 1_000,
  each: 6,
});

/**
 * Where the writes stood when this GET request first read workouts or a lift's history. Its reads are
 * shared, so records worked out later in it may rest on rows from then: asked before each such read.
 */
export const recordsAsOf = () => perRequest('kept-records-as-of', async () => keptRecords.asOf());
