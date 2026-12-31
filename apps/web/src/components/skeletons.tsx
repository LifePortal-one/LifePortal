/**
 * LP-147: the shapes of Home while its first data is on the way (a first start, or a widget the
 * phone has nothing kept for), instead of a spinner: the screen looks like itself at once and the
 * real content drops into place. Theme roles only; `animate-pulse` is the shimmer.
 */
function Block({ className }: { className: string }) {
  return <span aria-hidden className={`block animate-pulse rounded-lg bg-surface-raised ${className}`} />;
}

export function WidgetSkeleton() {
  return (
    <div className="card flex h-44 w-full flex-col gap-3 rounded-2xl p-4" aria-hidden>
      <div className="flex items-center gap-3">
        <Block className="h-9 w-9 rounded-xl" />
        <Block className="h-4 w-24" />
      </div>
      <div className="mt-2 flex justify-between gap-3">
        {[0, 1, 2, 3].map((index) => (
          <Block key={index} className="h-16 w-16 rounded-full" />
        ))}
      </div>
    </div>
  );
}

export function PostSkeleton() {
  return (
    <div className="border-b border-border/60 px-4 py-4" aria-hidden>
      <div className="flex items-center gap-3">
        <Block className="h-10 w-10 rounded-full" />
        <div className="flex flex-col gap-2">
          <Block className="h-3.5 w-32" />
          <Block className="h-3 w-20" />
        </div>
      </div>
      <Block className="mt-4 h-4 w-3/4" />
      <Block className="mt-2 h-4 w-1/2" />
      <Block className="mt-4 h-48 w-full rounded-xl" />
    </div>
  );
}

export function PostsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div role="status" aria-label="Loading posts">
      {Array.from({ length: count }, (_, index) => (
        <PostSkeleton key={index} />
      ))}
    </div>
  );
}

export function HomeSkeleton() {
  return (
    <div className="mx-auto max-w-3xl" role="status" aria-label="Opening Home">
      <WidgetSkeleton />
      <div className="-mx-gutter mt-6">
        <PostsSkeleton count={2} />
      </div>
    </div>
  );
}
