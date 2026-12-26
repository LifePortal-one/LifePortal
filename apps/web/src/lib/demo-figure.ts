import type { DemoFigure, PortalState, TrainingProfile } from '@life-portal/shared-types';
import { actingPageId } from './identity';
import { useApi } from './hooks';
import { PROFILE_KEY } from './training';

/** What someone whose sex we do not know picked under an exercise's clip, on this device. */
export const FIGURE_KEY = 'lp.demo.figure';

export function savedFigure(): DemoFigure {
  try {
    return localStorage.getItem(FIGURE_KEY) === 'female' ? 'female' : 'male';
  } catch {
    return 'male';
  }
}

/**
 * LP-531: whose body the exercise pictures show: the person's own (from their Food profile), else
 * what they picked. Undefined while it is being read, so nobody sees one figure turn into the other.
 */
export function useDemoFigure(): DemoFigure | undefined {
  const portal = useApi<PortalState>('/portal');
  // A page, or a reader of a shared workout without Training, has no training profile.
  const asks = !actingPageId() && portal.data?.access?.training === true;
  const profile = useApi<TrainingProfile>(asks ? PROFILE_KEY : null);
  if (profile.data?.figure) return profile.data.figure;
  const reading = asks ? !profile.data && !profile.error : !portal.data && !portal.error;
  return reading ? undefined : savedFigure();
}
