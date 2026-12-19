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
      <span className="inline-block px-1.5 py-0.5 text-[11px] font-bold text-[#6b4400] bg-[#fbf5e6] border border-[#c9a959] whitespace-nowrap">
        期限終了
      </span>
    );
  }

  if (status === 'published') {
    return (
      <span className="inline-block px-1.5 py-0.5 text-[11px] font-bold text-[#0b4f32] bg-[#edf6f1] border border-[#8fbca4] whitespace-nowrap">
        公開中
      </span>
    );
  }

  if (status === 'draft') {
    return (
      <span className="inline-block px-1.5 py-0.5 text-[11px] font-bold text-[#444444] bg-[#f4f4f4] border border-[#aaaaaa] whitespace-nowrap">
        下書き
      </span>
    );
  }

  return (
    <span className="inline-block px-1.5 py-0.5 text-[11px] font-bold text-[#222222] bg-[#e5e5e5] border border-[#888888] whitespace-nowrap">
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
