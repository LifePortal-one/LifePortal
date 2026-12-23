import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { POSE_PACKAGE_VERSION } from './photo-pose';

/** LP-501: the pose reader is our own copy, of the version installed, and reports to nobody. */
describe('the pose reader', () => {
  const root = join(__dirname, '../../../..');
  const folder = join(root, 'node_modules/@mediapipe/tasks-vision');

  it('is the installed version, with its model in public/pose', () => {
    expect(JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).version).toBe(POSE_PACKAGE_VERSION);
    expect(existsSync(join(root, 'apps/web/public/pose/pose_landmarker_full-1.task'))).toBe(true);
  });

  it('sends nothing to Google', () => {
    const scripts = [join(folder, 'vision_bundle.mjs'), ...readdirSync(join(folder, 'wasm')).filter((name) => name.endsWith('.js')).map((name) => join(folder, 'wasm', name))];
    // `type.googleapis.com/…` is how a message type is named, not an address anything is sent to.
    for (const script of scripts) expect(readFileSync(script, 'utf8')).not.toMatch(/(?<!\btype\.)googleapis\.com|gstatic\.com|google-analytics|sendBeacon/);
  });
});
