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
      <span className="inline-block px-2 py-0.5 text-[11px] font-bold rounded-[2px] text-[#8A5A00] bg-[#FFF9EE] border border-[#D9B96E] whitespace-nowrap">
        期限終了
      </span>
    );
  }

  if (status === 'published') {
    return (
      <span className="inline-block px-2 py-0.5 text-[11px] font-bold rounded-[2px] text-[var(--brand-link)] bg-[#EBF5F0] border border-[#92C4AE] whitespace-nowrap">
        公開中
      </span>
    );
  }

  if (status === 'draft') {
    return (
      <span className="inline-block px-2 py-0.5 text-[11px] font-bold rounded-[2px] text-[#4A5550] bg-[#F4F6F5] border border-[#C4D0CA] whitespace-nowrap">
        下書き
      </span>
    );
  }

  return (
    <span className="inline-block px-2 py-0.5 text-[11px] font-bold rounded-[2px] text-[#444444] bg-[#E8EEEC] border border-[#B8C6BF] whitespace-nowrap">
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
