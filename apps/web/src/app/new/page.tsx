'use client';
import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AppShell } from '../../components/app-shell';
import { PostComposer } from '../../components/post-composer';
import { parseNewPostSource, parseNewPostTraining } from '../../lib/new-post';
import { useEffect } from 'react';
import type { PortalState } from '@life-portal/shared-types';
import { rememberCaptureMode } from '../../lib/capture';
import { useApi } from '../../lib/hooks';

/**
 * The new post page. It sits outside the swiping tabs: the shell hides its header and tab bar
 * here, and closing goes back to wherever the person came from.
 */
function NewPost() {
  const router = useRouter();
  const params = useSearchParams();
  const source = parseNewPostSource(params.get('source'));
  const training = parseNewPostTraining(params.get('training'));
  // LP-457: one of your wishes, from the Wishlist's "Post to my portal".
  const wish = /^[a-f0-9]{24}$/.test(params.get('wish') ?? '') ? params.get('wish')! : undefined;
  // Spec 051: opened empty (the centre button), it is the camera's Post mode, with Food beside it.
  const plain = !source && !training && !wish;
  const portal = useApi<PortalState>('/portal').data;
  // A page cannot log food (spec 040), so as a page there is no Food mode.
  const canLog = !!portal?.access.nutrition && !portal.page;
  useEffect(() => {
    if (plain) rememberCaptureMode('post');
  }, [plain]);
  const close = () => {
    if (window.history.length > 1) router.back();
    else router.replace('/');
  };
  return (
    <PostComposer
      key={params.get('source') ?? params.get('training') ?? wish ?? 'empty'}
      initialSource={source}
      initialTraining={training}
      initialWish={wish}
      onClose={close}
      onDone={(path) => router.replace(path)}
      onFood={plain && canLog ? () => {
        rememberCaptureMode('food');
        router.replace('/log');
      } : undefined}
    />
  );
}

export default function NewPostPage() {
  return (
    <AppShell>
      <Suspense fallback={null}>
        <NewPost />
      </Suspense>
    </AppShell>
  );
}
