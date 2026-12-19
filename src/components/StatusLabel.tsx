import type { SurveyStatus } from '../types/survey';
import { isSurveyExpired } from '../lib/surveyUtils';

interface StatusLabelProps {
  status: SurveyStatus;
  closesAt?: string | null;
}

export function StatusLabel({ status, closesAt }: StatusLabelProps) {
  const expired = status === 'published' && isSurveyExpired(closesAt);

  if (expired) {
    return (
      <span className="inline-block px-2 py-0.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-sm whitespace-nowrap">
        期限終了
      </span>
    );
  }

  if (status === 'published') {
    return (
      <span className="inline-block px-2 py-0.5 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-300 rounded-sm whitespace-nowrap">
        公開中
      </span>
    );
  }

  if (status === 'draft') {
    return (
      <span className="inline-block px-2 py-0.5 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-300 rounded-sm whitespace-nowrap">
        下書き
      </span>
    );
  }

  return (
    <span className="inline-block px-2 py-0.5 text-xs font-semibold text-slate-800 bg-slate-200 border border-slate-400 rounded-sm whitespace-nowrap">
      受付終了
    </span>
  );
}

export function formatJaDateTime(iso: string | null | undefined): string {
  if (!iso) return '設定なし';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}
