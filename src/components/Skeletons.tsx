export function SkeletonBlock({ className = '' }: { className?: string }) {
  return <div className={`skeleton-glass ${className}`} aria-hidden="true" />;
}

export function PermalinkNoticeSkeleton() {
  return (
    <main className="max-w-lg mx-auto px-0 sm:px-6 py-0 sm:py-20" aria-busy="true">
      <div className="bg-white border-y sm:border border-slate-300 rounded-none sm:rounded p-6 sm:p-8 space-y-3">
        <SkeletonBlock className="h-5 w-56" />
        <SkeletonBlock className="h-4 w-72" />
        <SkeletonBlock className="h-4 w-60" />
      </div>
    </main>
  );
}

export function RespondentSurveySkeleton() {
  return (
    <main className="max-w-3xl mx-auto px-0 sm:px-6 pt-0 pb-16 sm:py-6" aria-busy="true">
      <div className="bg-white border-y sm:border border-slate-300 rounded-none sm:rounded overflow-hidden">
        <div className="h-[3px] bg-[#003f73] w-full" />
        <div className="p-4 sm:p-7 space-y-5">
          <div className="pb-4 border-b border-slate-300 space-y-2.5">
            <SkeletonBlock className="h-4 w-44" />
            <SkeletonBlock className="h-7 w-4/5" />
            <SkeletonBlock className="h-12 w-full mt-1" />
          </div>

          {[1, 2, 3].map((n) => (
            <div key={n} className="bg-[#f8fafc] border border-slate-300 rounded p-4 sm:p-5 space-y-3">
              <SkeletonBlock className="h-5 w-3/4" />
              <div className="space-y-2 pt-1">
                <SkeletonBlock className="h-10 w-full" />
                <SkeletonBlock className="h-10 w-full" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}

export function AdminAuthSkeleton() {
  return (
    <main className="max-w-md mx-auto px-0 sm:px-6 py-0 sm:py-16" aria-busy="true">
      <div className="bg-white border-y sm:border border-slate-300 rounded-none sm:rounded overflow-hidden">
        <div className="h-[3px] bg-[#003f73] w-full" />
        <div className="p-5 sm:p-8 space-y-4">
          <SkeletonBlock className="h-6 w-48" />
          <SkeletonBlock className="h-4 w-full" />
          <div className="space-y-2 pt-2">
            <SkeletonBlock className="h-4 w-28" />
            <SkeletonBlock className="h-10 w-full" />
          </div>
          <SkeletonBlock className="h-10 w-full mt-2" />
        </div>
      </div>
    </main>
  );
}

export function AdminDashboardSkeleton() {
  return (
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-6 space-y-4 bg-white sm:bg-transparent" aria-busy="true">
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-slate-300">
        <div className="space-y-2">
          <SkeletonBlock className="h-6 w-52" />
          <SkeletonBlock className="h-4 w-44" />
        </div>
        <div className="flex items-center gap-2">
          <SkeletonBlock className="h-9 w-28" />
          <SkeletonBlock className="h-9 w-36" />
        </div>
      </div>

      <div className="px-4 sm:px-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SkeletonBlock className="h-10 w-full sm:max-w-sm" />
        <SkeletonBlock className="h-10 w-full sm:w-72" />
      </div>

      <div className="border-y border-slate-300 sm:border sm:rounded bg-white divide-y divide-slate-200">
        <div className="h-9 bg-[#f1f5f9] border-b border-slate-300" />
        {[1, 2, 3, 4, 5].map((n) => (
          <div key={n} className="p-3.5 flex items-center justify-between gap-4">
            <div className="space-y-1.5 flex-1">
              <SkeletonBlock className="h-4 w-2/5" />
              <SkeletonBlock className="h-3.5 w-1/3" />
            </div>
            <div className="flex items-center gap-2">
              <SkeletonBlock className="h-8 w-20" />
              <SkeletonBlock className="h-8 w-14" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}

export function SurveyEditorSkeleton() {
  return (
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-6 space-y-4 bg-white sm:bg-transparent" aria-busy="true">
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex items-center justify-between gap-4 pb-4 border-b border-slate-300">
        <div className="flex items-center gap-3">
          <SkeletonBlock className="h-9 w-24" />
          <SkeletonBlock className="h-5 w-40" />
        </div>
        <SkeletonBlock className="h-9 w-32" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 space-y-4">
          <div className="bg-white border-y sm:border border-slate-300 rounded-none sm:rounded p-4 sm:p-5 space-y-3">
            <SkeletonBlock className="h-5 w-24" />
            <SkeletonBlock className="h-10 w-full" />
            <SkeletonBlock className="h-20 w-full" />
          </div>
          {[1, 2].map((n) => (
            <div key={n} className="bg-white border-y sm:border border-slate-300 rounded-none sm:rounded p-4 sm:p-5 space-y-3">
              <SkeletonBlock className="h-10 w-full" />
              <SkeletonBlock className="h-9 w-5/6" />
            </div>
          ))}
        </div>
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white border-y sm:border border-slate-300 rounded-none sm:rounded p-4 space-y-3">
            <SkeletonBlock className="h-5 w-36" />
            <SkeletonBlock className="h-10 w-full" />
          </div>
        </div>
      </div>
    </main>
  );
}

export function SurveyResultsSkeleton() {
  return (
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-6 space-y-4 bg-white sm:bg-transparent" aria-busy="true">
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-300">
        <div className="space-y-2">
          <SkeletonBlock className="h-4 w-40" />
          <SkeletonBlock className="h-6 w-64" />
        </div>
        <div className="flex items-center gap-2">
          <SkeletonBlock className="h-9 w-28" />
          <SkeletonBlock className="h-9 w-36" />
        </div>
      </div>

      <div className="px-4 sm:px-0 grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="bg-white border border-slate-300 rounded p-3.5 space-y-2">
            <SkeletonBlock className="h-3.5 w-20" />
            <SkeletonBlock className="h-6 w-16" />
          </div>
        ))}
      </div>

      <div className="space-y-3">
        {[1, 2].map((n) => (
          <div key={n} className="bg-white border-y sm:border border-slate-300 rounded-none sm:rounded p-4 sm:p-5 space-y-3">
            <SkeletonBlock className="h-5 w-3/4" />
            <SkeletonBlock className="h-5 w-full" />
            <SkeletonBlock className="h-5 w-5/6" />
          </div>
        ))}
      </div>
    </main>
  );
}
