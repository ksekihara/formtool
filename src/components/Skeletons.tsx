export function SkeletonBlock({ className = '' }: { className?: string }) {
  return <div className={`skeleton-glass ${className}`} aria-hidden="true" />;
}

export function PermalinkNoticeSkeleton() {
  return (
    <main className="max-w-lg mx-auto px-4 sm:px-6 py-16 sm:py-24" aria-busy="true">
      <div className="glass-card rounded-none p-8 flex flex-col items-center space-y-4">
        <SkeletonBlock className="w-12 h-12 rounded-none" />
        <SkeletonBlock className="h-6 w-56 rounded-none" />
        <SkeletonBlock className="h-4 w-72 rounded-none" />
        <SkeletonBlock className="h-4 w-60 rounded-none" />
      </div>
    </main>
  );
}

export function RespondentSurveySkeleton() {
  return (
    <main className="max-w-2xl mx-auto px-4 sm:px-6 pt-6 pb-28 sm:py-10" aria-busy="true">
      <div className="glass-card rounded-none p-5 sm:p-8 space-y-6">
        <div className="pb-5 border-b border-slate-200/70 space-y-3">
          <SkeletonBlock className="h-4 w-44 rounded-none" />
          <SkeletonBlock className="h-8 w-4/5 rounded-none" />
          <SkeletonBlock className="h-4 w-full rounded-none" />
          <SkeletonBlock className="h-1.5 w-full rounded-none mt-2" />
        </div>

        {[1, 2, 3].map((n) => (
          <div key={n} className="glass-subcard rounded-none p-4 sm:p-5 space-y-3">
            <SkeletonBlock className="h-5 w-3/4 rounded-none" />
            <div className="space-y-2.5 pt-1">
              <SkeletonBlock className="h-11 w-full rounded-none" />
              <SkeletonBlock className="h-11 w-full rounded-none" />
              <SkeletonBlock className="h-11 w-5/6 rounded-none" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}

export function AdminAuthSkeleton() {
  return (
    <main className="max-w-md mx-auto px-4 sm:px-6 py-12 sm:py-20" aria-busy="true">
      <div className="glass-card rounded-none p-6 sm:p-8 space-y-5">
        <SkeletonBlock className="w-11 h-11 rounded-none" />
        <SkeletonBlock className="h-6 w-48 rounded-none" />
        <SkeletonBlock className="h-4 w-full rounded-none" />
        <SkeletonBlock className="h-4 w-5/6 rounded-none" />
        <div className="space-y-3 pt-2">
          <SkeletonBlock className="h-4 w-28 rounded-none" />
          <SkeletonBlock className="h-11 w-full rounded-none" />
        </div>
        <SkeletonBlock className="h-12 w-full rounded-none mt-2" />
      </div>
    </main>
  );
}

export function AdminDashboardSkeleton() {
  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6" aria-busy="true">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200/70">
        <div className="space-y-2">
          <SkeletonBlock className="h-7 w-56 rounded-none" />
          <SkeletonBlock className="h-4 w-44 rounded-none" />
        </div>
        <div className="flex items-center gap-2.5">
          <SkeletonBlock className="h-11 w-28 rounded-none" />
          <SkeletonBlock className="h-11 w-40 rounded-none" />
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <SkeletonBlock className="h-11 w-full sm:max-w-sm rounded-none" />
        <SkeletonBlock className="h-11 w-full sm:w-72 rounded-none" />
      </div>

      <div className="space-y-3">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="glass-card rounded-none p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-2 flex-1">
              <SkeletonBlock className="h-5 w-2/3 rounded-none" />
              <SkeletonBlock className="h-4 w-1/2 rounded-none" />
            </div>
            <div className="flex items-center gap-2">
              <SkeletonBlock className="h-11 w-20 rounded-none" />
              <SkeletonBlock className="h-11 w-20 rounded-none" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}

export function SurveyEditorSkeleton() {
  return (
    <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6" aria-busy="true">
      <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-200/70">
        <div className="flex items-center gap-3">
          <SkeletonBlock className="h-11 w-24 rounded-none" />
          <SkeletonBlock className="h-6 w-40 rounded-none" />
        </div>
        <SkeletonBlock className="h-11 w-32 rounded-none" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-5">
          <div className="glass-card rounded-none p-5 sm:p-6 space-y-4">
            <SkeletonBlock className="h-5 w-24 rounded-none" />
            <SkeletonBlock className="h-11 w-full rounded-none" />
            <SkeletonBlock className="h-24 w-full rounded-none" />
          </div>
          {[1, 2].map((n) => (
            <div key={n} className="glass-card rounded-none p-5 sm:p-6 space-y-4">
              <div className="flex justify-between">
                <SkeletonBlock className="h-8 w-40 rounded-none" />
                <SkeletonBlock className="h-8 w-28 rounded-none" />
              </div>
              <SkeletonBlock className="h-11 w-full rounded-none" />
              <SkeletonBlock className="h-10 w-full rounded-none" />
              <SkeletonBlock className="h-10 w-5/6 rounded-none" />
            </div>
          ))}
        </div>
        <div className="lg:col-span-4 space-y-5">
          <div className="glass-card rounded-none p-5 space-y-4">
            <SkeletonBlock className="h-5 w-36 rounded-none" />
            <SkeletonBlock className="h-11 w-full rounded-none" />
            <SkeletonBlock className="h-4 w-48 rounded-none" />
          </div>
          <div className="glass-card rounded-none p-5 space-y-4">
            <SkeletonBlock className="h-5 w-32 rounded-none" />
            <SkeletonBlock className="h-11 w-full rounded-none" />
            <SkeletonBlock className="h-11 w-full rounded-none" />
          </div>
        </div>
      </div>
    </main>
  );
}

export function SurveyResultsSkeleton() {
  return (
    <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6" aria-busy="true">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200/70">
        <div className="space-y-2">
          <SkeletonBlock className="h-4 w-40 rounded-none" />
          <SkeletonBlock className="h-7 w-64 rounded-none" />
        </div>
        <div className="flex items-center gap-2">
          <SkeletonBlock className="h-11 w-28 rounded-none" />
          <SkeletonBlock className="h-11 w-36 rounded-none" />
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="glass-card rounded-none p-4 space-y-2">
            <SkeletonBlock className="h-3.5 w-20 rounded-none" />
            <SkeletonBlock className="h-7 w-16 rounded-none" />
          </div>
        ))}
      </div>

      <SkeletonBlock className="h-11 w-56 rounded-none" />

      <div className="space-y-4">
        {[1, 2].map((n) => (
          <div key={n} className="glass-card rounded-none p-5 sm:p-6 space-y-4">
            <SkeletonBlock className="h-5 w-3/4 rounded-none" />
            <div className="space-y-3">
              <SkeletonBlock className="h-6 w-full rounded-none" />
              <SkeletonBlock className="h-6 w-5/6 rounded-none" />
              <SkeletonBlock className="h-6 w-2/3 rounded-none" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
