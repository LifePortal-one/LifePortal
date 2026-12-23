'use client';

import { holdArrival } from './visit-counter';
import { holdTrybeVid } from '../lib/trybe';
import { useState } from 'react';
import { startApple } from '../lib/apple-signin';
import { useLeaving } from '../lib/leaving';
import { wasCancelled } from '../lib/native-auth';

/** Apple's logo, as its guidelines ask for on the button, in the button's own text colour. */
function AppleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 814 1000" className="h-[18px] w-[18px] shrink-0" fill="currentColor">
      <path d="M788.1 340.9c-5.8 4.5-108.2 62.2-108.2 190.5 0 148.4 130.3 200.9 134.2 202.2-.6 3.2-20.7 71.9-68.7 141.9-42.8 61.6-87.5 123.1-155.5 123.1s-85.5-39.5-164-39.5c-76.5 0-103.7 40.8-165.9 40.8s-105.6-57-155.5-127C46.7 790.7 0 663 0 541.8c0-194.4 126.4-297.5 250.8-297.5 66.1 0 121.2 43.4 162.7 43.4 39.5 0 101.1-46 176.3-46 28.5 0 130.9 2.6 198.3 99.2zm-234-181.5c31.1-36.9 53.1-88.1 53.1-139.3 0-7.1-.6-14.3-1.9-20.1-50.6 1.9-110.8 33.7-147.1 75.8-28.5 32.4-55.1 83.6-55.1 135.5 0 7.8 1.3 15.6 1.9 18.1 3.2.6 8.4 1.3 13.6 1.3 45.4 0 102.5-30.4 135.5-71.3z" />
    </svg>
  );
}

/**
 * "Sign in with Apple" (LP-139), offered wherever Google is (App Store rule 4.8). Black on light,
 * white on dark, as Apple's guidelines draw it; theme roles keep it in step with the theme.
 */
export function AppleButton({ label = 'Continue with Apple', returnTo }: { label?: string; returnTo?: string }) {
  const [pending, setPending] = useLeaving();
  const [failed, setFailed] = useState(false);
  return (
    <div className="space-y-1">
      <button
        type="button"
        className="btn w-full gap-2 bg-ink text-surface hover:bg-ink/90"
        disabled={pending}
        onClick={() => {
          setPending(true);
          setFailed(false);
          holdArrival();
          holdTrybeVid();
          void startApple(returnTo ? { returnTo } : {}).catch((error: unknown) => {
            setPending(false);
            if (!wasCancelled(error)) setFailed(true);
          });
        }}
      >
        <AppleMark />
        {pending ? 'Opening Apple…' : label}
      </button>
      {failed && <p role="alert" className="text-xs text-danger">Apple sign-in did not work. Try again.</p>}
    </div>
  );
}
