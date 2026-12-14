export function SkeletonBlock({ className = '' }: { className?: string }) {
  return <div className={`skeleton-glass ${className}`} aria-hidden="true" />;
}

export function PermalinkNoticeSkeleton() {
  return (
    <main className="max-w-lg mx-auto px-0 sm:px-6 py-0 sm:py-24" aria-busy="true">
      <div className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-xl p-6 sm:p-8 flex flex-col items-center space-y-4">
        <SkeletonBlock className="w-12 h-12 rounded-lg" />
        <SkeletonBlock className="h-6 w-56 rounded-lg" />
        <SkeletonBlock className="h-4 w-72 rounded-lg" />
        <SkeletonBlock className="h-4 w-60 rounded-lg" />
      </div>
    </main>
  );
}

export function RespondentSurveySkeleton() {
  return (
    <main className="max-w-3xl mx-auto px-0 sm:px-6 pt-0 pb-16 sm:py-8" aria-busy="true">
      <div className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-xl overflow-hidden">
        <div className="h-2.5 bg-[#005aa0] w-full" />
        <div className="p-4 sm:p-8 space-y-6">
          <div className="pb-5 border-b-2 border-[#005aa0]/20 space-y-3">
            <SkeletonBlock className="h-4 w-44 rounded-lg" />
            <SkeletonBlock className="h-8 w-4/5 rounded-lg" />
            <SkeletonBlock className="h-14 w-full rounded-lg mt-2" />
          </div>

          {[1, 2, 3].map((n) => (
            <div key={n} className="bg-[#f8fafc] border border-gray-200 rounded-lg p-4 sm:p-6 space-y-3">
              <SkeletonBlock className="h-5 w-3/4 rounded-lg" />
              <div className="space-y-2.5 pt-1">
                <SkeletonBlock className="h-11 w-full rounded-lg" />
                <SkeletonBlock className="h-11 w-full rounded-lg" />
                <SkeletonBlock className="h-11 w-5/6 rounded-lg" />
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
      <div className="bg-white border-0 sm:border sm:border-gray-200 rounded-none sm:rounded-xl overflow-hidden">
        <div className="h-2 bg-[#005aa0] w-full" />
        <div className="p-5 sm:p-8 space-y-5">
          <SkeletonBlock className="w-11 h-11 rounded-lg" />
          <SkeletonBlock className="h-6 w-48 rounded-lg" />
          <SkeletonBlock className="h-4 w-full rounded-lg" />
          <SkeletonBlock className="h-4 w-5/6 rounded-lg" />
          <div className="space-y-3 pt-2">
            <SkeletonBlock className="h-4 w-28 rounded-lg" />
            <SkeletonBlock className="h-11 w-full rounded-lg" />
          </div>
          <SkeletonBlock className="h-12 w-full rounded-lg mt-2" />
        </div>
      </div>
    </main>
  );
}

export function AdminDashboardSkeleton() {
  return (
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-8 space-y-5 bg-white sm:bg-transparent" aria-busy="true">
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-gray-200">
        <div className="space-y-2">
          <SkeletonBlock className="h-7 w-56 rounded-lg" />
          <SkeletonBlock className="h-4 w-44 rounded-lg" />
        </div>
        <div className="flex items-center gap-2.5">
          <SkeletonBlock className="h-11 w-28 rounded-lg" />
          <SkeletonBlock className="h-11 w-40 rounded-lg" />
        </div>
      </div>

      <div className="px-4 sm:px-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <SkeletonBlock className="h-11 w-full sm:max-w-sm rounded-lg" />
        <SkeletonBlock className="h-11 w-full sm:w-72 rounded-lg" />
      </div>

      <div className="border-y border-gray-200 sm:border sm:rounded-xl bg-white divide-y divide-gray-200">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-2 flex-1">
              <SkeletonBlock className="h-5 w-2/3 rounded-lg" />
              <SkeletonBlock className="h-4 w-1/2 rounded-lg" />
            </div>
            <div className="flex items-center gap-2">
              <SkeletonBlock className="h-11 w-20 rounded-lg" />
              <SkeletonBlock className="h-11 w-20 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}

export function SurveyEditorSkeleton() {
  return (
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-8 space-y-5 bg-white sm:bg-transparent" aria-busy="true">
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex items-center justify-between gap-4 pb-5 border-b border-gray-200">
        <div className="flex items-center gap-3">
          <SkeletonBlock className="h-11 w-24 rounded-lg" />
          <SkeletonBlock className="h-6 w-40 rounded-lg" />
        </div>
        <SkeletonBlock className="h-11 w-32 rounded-lg" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        <div className="lg:col-span-8 space-y-5">
          <div className="bg-white border-y sm:border border-gray-200 rounded-none sm:rounded-xl p-4 sm:p-6 space-y-4">
            <SkeletonBlock className="h-5 w-24 rounded-lg" />
            <SkeletonBlock className="h-11 w-full rounded-lg" />
            <SkeletonBlock className="h-24 w-full rounded-lg" />
          </div>
          {[1, 2].map((n) => (
            <div key={n} className="bg-white border-y sm:border border-gray-200 rounded-none sm:rounded-xl p-4 sm:p-6 space-y-4">
              <div className="flex justify-between">
                <SkeletonBlock className="h-8 w-40 rounded-lg" />
                <SkeletonBlock className="h-8 w-28 rounded-lg" />
              </div>
              <SkeletonBlock className="h-11 w-full rounded-lg" />
              <SkeletonBlock className="h-10 w-full rounded-lg" />
              <SkeletonBlock className="h-10 w-5/6 rounded-lg" />
            </div>
          ))}
        </div>
        <div className="lg:col-span-4 space-y-5">
          <div className="bg-white border-y sm:border border-gray-200 rounded-none sm:rounded-xl p-4 sm:p-5 space-y-4">
            <SkeletonBlock className="h-5 w-36 rounded-lg" />
            <SkeletonBlock className="h-11 w-full rounded-lg" />
            <SkeletonBlock className="h-4 w-48 rounded-lg" />
          </div>
          <div className="bg-white border-y sm:border border-gray-200 rounded-none sm:rounded-xl p-4 sm:p-5 space-y-4">
            <SkeletonBlock className="h-5 w-32 rounded-lg" />
            <SkeletonBlock className="h-11 w-full rounded-lg" />
            <SkeletonBlock className="h-11 w-full rounded-lg" />
          </div>
        </div>
      </div>
    </main>
  );
}

export function SurveyResultsSkeleton() {
  return (
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-8 space-y-5 bg-white sm:bg-transparent" aria-busy="true">
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-gray-200">
        <div className="space-y-2">
          <SkeletonBlock className="h-4 w-40 rounded-lg" />
          <SkeletonBlock className="h-7 w-64 rounded-lg" />
        </div>
        <div className="flex items-center gap-2">
          <SkeletonBlock className="h-11 w-28 rounded-lg" />
          <SkeletonBlock className="h-11 w-36 rounded-lg" />
        </div>
      </div>

      <div className="px-4 sm:px-0 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="bg-[#f8fafc] sm:bg-white border border-gray-200 rounded-lg p-4 space-y-2">
            <SkeletonBlock className="h-3.5 w-20 rounded-lg" />
            <SkeletonBlock className="h-7 w-16 rounded-lg" />
          </div>
        ))}
      </div>

      <div className="px-4 sm:px-0">
        <SkeletonBlock className="h-11 w-56 rounded-lg" />
      </div>

      <div className="space-y-4">
        {[1, 2].map((n) => (
          <div key={n} className="bg-white border-y sm:border border-gray-200 rounded-none sm:rounded-xl p-4 sm:p-6 space-y-4">
            <SkeletonBlock className="h-5 w-3/4 rounded-lg" />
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
