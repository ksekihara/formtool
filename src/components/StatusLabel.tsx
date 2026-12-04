import { CheckCircle2, Clock, FileEdit, Lock } from 'lucide-react';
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
      <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-amber-800 whitespace-nowrap">
        <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>期限終了</span>
      </span>
    );
  }

  if (status === 'published') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-emerald-800 whitespace-nowrap">
        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>公開中</span>
      </span>
    );
  }

  if (status === 'draft') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-amber-800 whitespace-nowrap">
        <FileEdit className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>下書き</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-slate-700 whitespace-nowrap">
      <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>受付終了</span>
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
