/**
 * LP-292: the first segment of every address the app has a screen for (the folders of
 * `src/app` but `.well-known`, kept in step by `app-routes.spec.ts`). A signed-out visitor at an address outside
 * this list is shown "This page does not exist" instead of the sign-in page, so a mistyped or
 * broken link says so. An unknown address *under* a real screen (`/training/x`) still goes to
 * sign-in: only the screen itself can tell what exists there.
 */
export const APP_ROUTE_ROOTS: readonly string[] = [
  'activity', 'app-version', 'auth', 'boards', 'c', 'cashflow', 'creators', 'delete-account',
  'for-trainers', 'forgot-password', 'friends', 'items', 'join', 'library', 'loans', 'log',
  'login', 'menu', 'messages', 'money', 'new', 'nutrition', 'people', 'personal', 'posts', 'pricing',
  'privacy', 'profile', 'projects', 'refunds', 'register', 'reset-password', 'rules', 'search',
  'settings', 'setup', 'spending', 'stocks', 'support', 'terms', 'training', 'u', 'verify-email',
  'wall', 'wishlist',
];

/** Whether the app has a screen at (or under) this path's first segment. `/` and `/@name` do. */
export function isAppRoute(pathname: string): boolean {
  const first = pathname.split('/')[1] ?? '';
  if (first === '' || first.startsWith('@')) return true;
  return APP_ROUTE_ROOTS.includes(first);
}
