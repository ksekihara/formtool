export function SkeletonBlock({ className = '' }: { className?: string }) {
  return <div className={`skeleton-glass ${className}`} aria-hidden="true" />;
}

export function PermalinkNoticeSkeleton() {
  return (
    <main className="max-w-lg mx-auto px-0 sm:px-6 py-0 sm:py-16" aria-busy="true">
      <div className="bg-white border-y sm:border border-[#CDD4D1] p-6 sm:p-8 space-y-3">
        <SkeletonBlock className="h-5 w-56" />
        <SkeletonBlock className="h-4 w-72" />
      </div>
    </main>
  );
}

export function RespondentSurveySkeleton() {
  return (
    <main className="max-w-3xl mx-auto px-0 sm:px-6 pt-0 pb-16 sm:py-6" aria-busy="true">
      <div className="bg-white border-y sm:border border-[#CDD4D1] p-4 sm:p-6 space-y-4">
        <div className="pb-3 border-b border-[#D9DEDC] space-y-2">
          <SkeletonBlock className="h-6 w-3/4" />
          <SkeletonBlock className="h-10 w-full" />
        </div>
        {[1, 2, 3].map((n) => (
          <div key={n} className="bg-[#F7F8F8] border border-[#D9DEDC] p-4 space-y-2">
            <SkeletonBlock className="h-4 w-2/3" />
            <SkeletonBlock className="h-8 w-full" />
          </div>
        ))}
      </div>
    </main>
  );
}

export function AdminAuthSkeleton() {
  return (
    <main className="max-w-md mx-auto px-0 sm:px-6 py-0 sm:py-14" aria-busy="true">
      <div className="bg-white border-y sm:border border-[#BCC6C2]">
        <div className="px-5 py-3 bg-[#F3F5F4] border-b border-[#D9DEDC]">
          <SkeletonBlock className="h-5 w-36" />
        </div>
        <div className="p-5 sm:p-6 space-y-3.5">
          <SkeletonBlock className="h-4 w-full" />
          <SkeletonBlock className="h-9 w-full" />
          <SkeletonBlock className="h-9 w-full" />
          <SkeletonBlock className="h-9 w-full" />
        </div>
      </div>
    </main>
  );
}

export function AdminDashboardSkeleton() {
  return (
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-5 space-y-4 bg-white sm:bg-transparent" aria-busy="true">
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-3 border-b border-[#BCC6C2]">
        <div className="space-y-1.5">
          <SkeletonBlock className="h-5 w-48" />
          <SkeletonBlock className="h-3.5 w-40" />
        </div>
        <div className="flex items-center gap-2">
          <SkeletonBlock className="h-8 w-24" />
          <SkeletonBlock className="h-8 w-32" />
        </div>
      </div>

      <div className="border-y border-[#BCC6C2] sm:border bg-white divide-y divide-[#D9DEDC]">
        <div className="h-8 bg-[#ececec] border-b border-[#BCC6C2]" />
        {[1, 2, 3, 4, 5].map((n) => (
          <div key={n} className="p-3 flex items-center justify-between gap-4">
            <SkeletonBlock className="h-4 w-2/5" />
            <SkeletonBlock className="h-7 w-24" />
          </div>
        ))}
      </div>
    </main>
  );
}

export function SurveyEditorSkeleton() {
  return (
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-5 space-y-4 bg-white sm:bg-transparent" aria-busy="true">
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 flex items-center justify-between gap-4 pb-3 border-b border-[#BCC6C2]">
        <SkeletonBlock className="h-8 w-40" />
        <SkeletonBlock className="h-8 w-28" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-8 space-y-3">
          <div className="bg-white border border-[#CDD4D1] p-4 space-y-3">
            <SkeletonBlock className="h-9 w-full" />
            <SkeletonBlock className="h-16 w-full" />
          </div>
        </div>
        <div className="lg:col-span-4">
          <div className="bg-white border border-[#CDD4D1] p-4 space-y-2">
            <SkeletonBlock className="h-9 w-full" />
          </div>
        </div>
      </div>
    </main>
  );
}

export function SurveyResultsSkeleton() {
  return (
    <main className="max-w-6xl mx-auto px-0 sm:px-6 py-0 sm:py-5 space-y-4 bg-white sm:bg-transparent" aria-busy="true">
      <div className="px-4 pt-4 sm:px-0 sm:pt-0 pb-3 border-b border-[#BCC6C2] space-y-1.5">
        <SkeletonBlock className="h-5 w-56" />
        <SkeletonBlock className="h-3.5 w-36" />
      </div>
      <div className="px-4 sm:px-0 grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="bg-white border border-[#CDD4D1] p-3 space-y-1.5">
            <SkeletonBlock className="h-3 w-16" />
            <SkeletonBlock className="h-5 w-14" />
          </div>
        ))}
      </div>
    </main>
  );
}
