import { catalogueName, rankImportMatches } from '@life-portal/shared-domain';
import { fullCatalogue, seedKeyFor } from './catalogue.seeder';

/**
 * LP-270: the names a Liftoff export uses that once matched nothing. Each must now find the row
 * of the same name first, so an import from Liftoff needs no choosing.
 */
const LIFTOFF = [
  'Dumbbell Lateral Raise',
  'Side Plank',
  'Hanging Knee Raise',
  'V Squat',
  'Dumbbell Bulgarian Split Squat',
  'Machine Chest Fly',
  'Dumbbell Romanian Deadlift',
  'Dumbbell Row',
  'Bulgarian Split Squat',
  'Single Leg Romanian Deadlift',
  'Bodyweight Calf Raise',
  'Half Squat Calf Raise',
  'Sled Leg Press',
  'Machine Row',
  'EZ Bar Preacher Curl',
  'One Arm Machine Reverse Fly',
  "Captain's Chair Knee Raise",
  'Machine High Row',
  'Belt Squat',
  // The rest of a real export (catalogue v6).
  'Bench Press', 'Squat', 'Chest Press', 'Dips', 'Dumbbell Curl', 'EZ Bar Curl', 'Hammer Curl',
  'Incline Dumbbell Bench Press', 'Incline Hammer Curl', 'Lat Pulldown', 'Lying Leg Curl',
  'Seated Cable Row', 'Seated Calf Raise', 'Seated Dumbbell Shoulder Press', 'Tricep Rope Pushdown',
  'Hack Squat Calf Raise', 'Dumbbell Bench Press', 'Face Pull', 'Hanging Leg Raise', 'Incline Dumbbell Curl',
  'One Arm Lat Pulldown', 'Plank', 'Romanian Deadlift', 'Single Leg Glute Bridge', 'Smith Machine Bench Press',
  'Smith Machine Calf Raise', 'Smith Machine Squat', 'Pull Ups',
];

/** LP-312: Strong's names, equipment in brackets, and the row each must find first. */
const STRONG: [string, string][] = [
  ['Overhead Press (Dumbbell)', 'Dumbbell Shoulder Press'],
  ['Romanian Deadlift (Barbell)', 'Romanian Deadlift'],
  ['Lat Pulldown (Cable)', 'Lat Pulldown'],
  ['Face Pull (Cable)', 'Face Pull'],
  ['Triceps Pushdown (Cable - Straight Bar)', 'Triceps Pushdown'],
  ['Bench Press (Barbell)', 'Bench Press'],
  ['Seated Row (Cable)', 'Seated Cable Row'],
  ['Squat (Barbell)', 'Squat'],
  ['Hip Thrust (Barbell)', 'Barbell Hip Thrust'],
  ['Iso-Lateral Chest Press (Machine)', 'Iso-Lateral Chest Press (Plate-Loaded)'],
  ['Iso-Lateral Row (Machine)', 'Machine Row'],
  ['Hammer Strength Incline Press', 'Iso-Lateral Incline Chest Press (Plate-Loaded)'],
  ['Iso-Lateral Shoulder Press', 'Iso-Lateral Shoulder Press (Plate-Loaded)'],
];

describe('the catalogue against Liftoff’s names (LP-270)', () => {
  const rows = fullCatalogue().exercises.map((entry) => ({ ...catalogueName(entry), key: seedKeyFor(entry) }));

  it.each(LIFTOFF)('%s matches the row of that name first', (name) => {
    expect(rankImportMatches(name, rows)[0]?.name).toBe(name);
  });

  it.each(STRONG)('Strong’s %s matches %s first (LP-312)', (theirs, ours) => {
    expect(rankImportMatches(theirs, rows)[0]?.name).toBe(ours);
  });

  it('matches Assisted Pull Ups to the pull-up, which takes assistance', () => {
    expect(rankImportMatches('Assisted Pull Ups', rows)[0]?.key).toBe('fedb:Pullups');
  });

  it('keeps every seed key and display name unique', () => {
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
    expect(new Set(rows.map((row) => row.name)).size).toBe(rows.length);
  });

  it('keeps the dataset name as an alias of a renamed row', () => {
    expect(rows.find((row) => row.key === 'fedb:Butterfly')?.aliases).toEqual(expect.arrayContaining(['Butterfly', 'Pec Deck']));
  });
});
