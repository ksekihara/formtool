export function SkeletonBlock({ className = '' }: { className?: string }) {
  return <div className={`skeleton-glass ${className}`} aria-hidden="true" />;
}

export function PermalinkNoticeSkeleton() {
  return (
    <main className="max-w-lg mx-auto px-4 sm:px-6 py-16 sm:py-24" aria-busy="true">
      <div className="glass-card rounded-3xl p-8 flex flex-col items-center space-y-4">
        <SkeletonBlock className="w-12 h-12 rounded-2xl" />
        <SkeletonBlock className="h-6 w-56 rounded-lg" />
        <SkeletonBlock className="h-4 w-72 rounded-lg" />
        <SkeletonBlock className="h-4 w-60 rounded-lg" />
      </div>
    </main>
  );
}

export function RespondentSurveySkeleton() {
  return (
    <main className="max-w-2xl mx-auto px-4 sm:px-6 pt-6 pb-28 sm:py-10" aria-busy="true">
      <div className="glass-card rounded-3xl p-5 sm:p-8 space-y-6">
        <div className="pb-5 border-b border-slate-200/70 space-y-3">
          <SkeletonBlock className="h-4 w-44 rounded-md" />
          <SkeletonBlock className="h-8 w-4/5 rounded-lg" />
          <SkeletonBlock className="h-4 w-full rounded-md" />
          <SkeletonBlock className="h-1.5 w-full rounded-full mt-2" />
        </div>

        {[1, 2, 3].map((n) => (
          <div key={n} className="glass-subcard rounded-2xl p-4 sm:p-5 space-y-3">
            <SkeletonBlock className="h-5 w-3/4 rounded-md" />
            <div className="space-y-2.5 pt-1">
              <SkeletonBlock className="h-11 w-full rounded-xl" />
              <SkeletonBlock className="h-11 w-full rounded-xl" />
              <SkeletonBlock className="h-11 w-5/6 rounded-xl" />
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
      <div className="glass-card rounded-3xl p-6 sm:p-8 space-y-5">
        <SkeletonBlock className="w-11 h-11 rounded-2xl" />
        <SkeletonBlock className="h-6 w-48 rounded-lg" />
        <SkeletonBlock className="h-4 w-full rounded-md" />
        <SkeletonBlock className="h-4 w-5/6 rounded-md" />
        <div className="space-y-3 pt-2">
          <SkeletonBlock className="h-4 w-28 rounded-md" />
          <SkeletonBlock className="h-11 w-full rounded-xl" />
        </div>
        <SkeletonBlock className="h-12 w-full rounded-2xl mt-2" />
      </div>
    </main>
  );
}

export function AdminDashboardSkeleton() {
  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6" aria-busy="true">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200/70">
        <div className="space-y-2">
          <SkeletonBlock className="h-7 w-56 rounded-lg" />
          <SkeletonBlock className="h-4 w-44 rounded-md" />
        </div>
        <div className="flex items-center gap-2.5">
          <SkeletonBlock className="h-11 w-28 rounded-xl" />
          <SkeletonBlock className="h-11 w-40 rounded-xl" />
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <SkeletonBlock className="h-11 w-full sm:max-w-sm rounded-xl" />
        <SkeletonBlock className="h-11 w-full sm:w-72 rounded-xl" />
      </div>

      <div className="space-y-3">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="glass-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-2 flex-1">
              <SkeletonBlock className="h-5 w-2/3 rounded-md" />
              <SkeletonBlock className="h-4 w-1/2 rounded-md" />
            </div>
            <div className="flex items-center gap-2">
              <SkeletonBlock className="h-11 w-20 rounded-xl" />
              <SkeletonBlock className="h-11 w-20 rounded-xl" />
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
          <SkeletonBlock className="h-11 w-24 rounded-xl" />
          <SkeletonBlock className="h-6 w-40 rounded-lg" />
        </div>
        <SkeletonBlock className="h-11 w-32 rounded-xl" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-5">
          <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
            <SkeletonBlock className="h-5 w-24 rounded-md" />
            <SkeletonBlock className="h-11 w-full rounded-xl" />
            <SkeletonBlock className="h-24 w-full rounded-xl" />
          </div>
          {[1, 2].map((n) => (
            <div key={n} className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
              <div className="flex justify-between">
                <SkeletonBlock className="h-8 w-40 rounded-lg" />
                <SkeletonBlock className="h-8 w-28 rounded-lg" />
              </div>
              <SkeletonBlock className="h-11 w-full rounded-xl" />
              <SkeletonBlock className="h-10 w-full rounded-xl" />
              <SkeletonBlock className="h-10 w-5/6 rounded-xl" />
            </div>
          ))}
        </div>
        <div className="lg:col-span-4 space-y-5">
          <div className="glass-card rounded-3xl p-5 space-y-4">
            <SkeletonBlock className="h-5 w-36 rounded-md" />
            <SkeletonBlock className="h-11 w-full rounded-xl" />
            <SkeletonBlock className="h-4 w-48 rounded-md" />
          </div>
          <div className="glass-card rounded-3xl p-5 space-y-4">
            <SkeletonBlock className="h-5 w-32 rounded-md" />
            <SkeletonBlock className="h-11 w-full rounded-xl" />
            <SkeletonBlock className="h-11 w-full rounded-xl" />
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
          <SkeletonBlock className="h-4 w-40 rounded-md" />
          <SkeletonBlock className="h-7 w-64 rounded-lg" />
        </div>
        <div className="flex items-center gap-2">
          <SkeletonBlock className="h-11 w-28 rounded-xl" />
          <SkeletonBlock className="h-11 w-36 rounded-xl" />
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="glass-card rounded-2xl p-4 space-y-2">
            <SkeletonBlock className="h-3.5 w-20 rounded" />
            <SkeletonBlock className="h-7 w-16 rounded-md" />
          </div>
        ))}
      </div>

      <SkeletonBlock className="h-11 w-56 rounded-xl" />

      <div className="space-y-4">
        {[1, 2].map((n) => (
          <div key={n} className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
            <SkeletonBlock className="h-5 w-3/4 rounded-md" />
            <div className="space-y-3">
              <SkeletonBlock className="h-6 w-full rounded-lg" />
              <SkeletonBlock className="h-6 w-5/6 rounded-lg" />
              <SkeletonBlock className="h-6 w-2/3 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
