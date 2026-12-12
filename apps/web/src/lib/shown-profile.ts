'use client';

import { useRef } from 'react';
import type { SocialProfile } from '@life-portal/shared-types';
import { useAuth } from './auth-context';
import { actingPageId } from './identity';
import { mealContextNow } from './local-day';
import { isDeviceCopyUnder } from './offline/device-copies';
import { widgetsWithheld } from './offline/own-posts';

/**
 * LP-389: the profile to draw for `path` (as given to `useSocialApi`). The copy kept on the device
 * holds no widgets and less of the header, so when a later read gets no answer it must not replace
 * the full answer already on screen. That answer is held in this screen's memory only, never stored,
 * and only for the same account, the same view and the same day: its numbers are that day's.
 *
 * `widgetsUnanswered`: there are no widgets to draw because the server was asked and did not answer,
 * as opposed to a kept copy drawn while the answer is on its way. It holds until an answer comes.
 *
 * `refused`: the server said this is not to be seen (`takesAwayLoaded`). A server error is not that
 * (LP-390): it says nothing about the profile on screen.
 */
export function useShownProfile(path: string, data: SocialProfile | undefined, refused: boolean) {
  const { user } = useAuth();
  const view = `${user?.id ?? ''}|${actingPageId() ?? ''}|${path}`;
  const full = useRef<{ view: string; day: string; profile: SocialProfile } | null>(null);
  const unanswered = useRef(false);
  const withheld = widgetsWithheld(data);
  if (refused) full.current = null;
  else if (data && !withheld && (full.current?.profile !== data || full.current.view !== view))
    full.current = { view, day: mealContextNow().day, profile: data };
  const held = withheld && full.current?.view === view && full.current.day === mealContextNow().day ? full.current.profile : undefined;
  if (!withheld || held) unanswered.current = false;
  else if (isDeviceCopyUnder(`${path}${path.includes('?') ? '&' : '?'}today=`)) unanswered.current = true;
  return { data: held ?? data, widgetsUnanswered: unanswered.current };
}
