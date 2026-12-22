import { TopLoadingTrigger } from './TopLoadingBar';

export function SkeletonBlock({ className = '' }: { className?: string }) {
  return <div className={`skeleton-glass ${className}`} aria-hidden="true" />;
}

export function PermalinkNoticeSkeleton() {
  return <TopLoadingTrigger />;
}

export function RespondentSurveySkeleton(_props?: { themeColor?: string | null }) {
  return <TopLoadingTrigger />;
}

export function AdminAuthSkeleton() {
  return <TopLoadingTrigger />;
}

export function AdminDashboardSkeleton() {
  return <TopLoadingTrigger />;
}

export function SurveyEditorSkeleton() {
  return <TopLoadingTrigger />;
}

export function SurveyResultsSkeleton() {
  return <TopLoadingTrigger />;
}
