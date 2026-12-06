import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  BarChart2,
  Download,
  ExternalLink,
  FileDown,
  FileSpreadsheet,
  FileText,
  PieChart,
  Search,
  Table2,
  TrendingUp,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  buildCrossTabulation,
  formatAnswerDisplay,
  QUESTION_TYPE_LABELS,
  toCanonicalType,
} from '../lib/surveyUtils';
import type {
  ChoiceCount,
  DailyTrendPoint,
  Question,
  SurveyAnalyticsPayload,
  UploadedFileItem,
} from '../types/survey';
import { SurveyResultsSkeleton } from './Skeletons';
import { formatJaDateTime, StatusLabel } from './StatusLabel';

interface SurveyResultsPageProps {
  token: string | null;
  surveyId: string;
  onNavigate: (path: string) => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

const CHART_PALETTE = [
  '#2563EB',
  '#0284C7',
  '#059669',
  '#D97706',
  '#7C3AED',
  '#DB2777',
  '#0D9488',
  '#475569',
];

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}

function ResultUploadedFileChip({
  file,
  token,
  compact = false,
}: {
  file: UploadedFileItem;
  token: string | null;
  compact?: boolean;
}) {
  const [previewSrc, setPreviewSrc] = useState<string>(() =>
    file.dataUrl && file.dataUrl.startsWith('data:') ? file.dataUrl : ''
  );
  const [downloading, setDownloading] = useState(false);

  const isImage = Boolean(file.type?.startsWith('image/'));
  const fileUrl = file.fileUrl && file.fileUrl.startsWith('/api/') ? file.fileUrl : '';

  useEffect(() => {
    if (!isImage || previewSrc || !fileUrl) return;
    let cancelled = false;
    let createdUrl = '';
    api
      .fetchUploadedFileBlobUrl(token, `${fileUrl}?inline=1`)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setPreviewSrc(url);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [isImage, previewSrc, fileUrl, token]);

  const handleDownload = async () => {
    if (!fileUrl) return;
    setDownloading(true);
    try {
      await api.downloadUploadedFile(token, fileUrl, file.name);
    } finally {
      setDownloading(false);
    }
  };

  if (compact) {
    if (fileUrl) {
      return (
        <button
          type="button"
          onClick={handleDownload}
          disabled={downloading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-none bg-blue-50 text-blue-800 text-[13px] font-semibold hover:bg-blue-100 cursor-pointer disabled:opacity-60"
        >
          <FileDown className="w-4 h-4 shrink-0" />
          <span>{downloading ? '取得中...' : file.name}</span>
        </button>
      );
    }
    if (previewSrc) {
      return (
        <a
          href={previewSrc}
          download={file.name}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-none bg-blue-50 text-blue-800 text-[13px] font-semibold hover:bg-blue-100"
        >
          <FileDown className="w-4 h-4 shrink-0" />
          <span>{file.name}</span>
        </a>
      );
    }
    return null;
  }

  return (
    <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-none bg-white border border-slate-300">
      {previewSrc && isImage && (
        <img
          src={previewSrc}
          alt={file.name}
          className="w-10 h-10 rounded-none object-cover border border-slate-200"
        />
      )}
      <div className="text-sm">
        <div className="font-semibold text-slate-900">{file.name}</div>
        <div className="text-[13px] text-slate-700 tabular-nums">{formatFileSize(file.size)}</div>
      </div>
      {fileUrl ? (
        <button
          type="button"
          onClick={handleDownload}
          disabled={downloading}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center text-blue-700 hover:text-blue-800 cursor-pointer disabled:opacity-50"
          title="ファイルをダウンロード"
        >
          <FileDown className="w-5 h-5" />
        </button>
      ) : previewSrc ? (
        <a
          href={previewSrc}
          download={file.name}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center text-blue-700 hover:text-blue-800"
          title="ファイルをダウンロード"
        >
          <FileDown className="w-5 h-5" />
        </a>
      ) : null}
    </div>
  );
}

function DonutChartSvg({ items }: { items: ChoiceCount[] }) {
  const total = items.reduce((s, item) => s + item.count, 0);
  const size = 180;
  const strokeWidth = 28;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  if (total === 0) {
    return (
      <div className="w-[180px] h-[180px] rounded-full border-4 border-slate-200 flex items-center justify-center text-sm text-slate-700">
        データなし
      </div>
    );
  }

  let cumulativeOffset = 0;

  return (
    <div className="relative w-[180px] h-[180px] shrink-0">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="w-full h-full -rotate-90"
        role="img"
        aria-label="回答割合ドーナツグラフ"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="transparent"
          stroke="rgba(226, 232, 240, 0.75)"
          strokeWidth={strokeWidth}
        />
        {items.map((item, idx) => {
          if (item.count === 0) return null;
          const fraction = item.count / total;
          const dashLength = fraction * circumference;
          const offset = cumulativeOffset;
          cumulativeOffset += dashLength;
          const color = CHART_PALETTE[idx % CHART_PALETTE.length];

          return (
            <circle
              key={item.label}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="transparent"
              stroke={color}
              strokeWidth={strokeWidth}
              strokeDasharray={`${dashLength} ${circumference}`}
              strokeDashoffset={-offset}
              className="transition-all duration-500"
            />
          );
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
        <span className="text-[13px] font-medium text-slate-700">回答合計</span>
        <span className="text-xl font-bold text-slate-900 tabular-nums">{total}</span>
      </div>
    </div>
  );
}

function DailyTrendChart({ points }: { points: DailyTrendPoint[] }) {
  if (points.length === 0) return null;
  const maxCount = Math.max(...points.map((p) => p.count), 1);
  const recentPoints = points.slice(-14);

  return (
    <section className="mt-5 glass-card rounded-none p-5 sm:p-6">
      <div className="flex items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-5 h-5 text-blue-700" aria-hidden="true" />
          <h2 className="text-base font-bold text-slate-900">日別の回答件数推移</h2>
        </div>
        <span className="text-[13px] font-medium text-slate-700 tabular-nums">
          直近 {recentPoints.length} 日分
        </span>
      </div>

      <div className="flex items-end gap-2 sm:gap-3 h-36 pt-6 overflow-x-auto">
        {recentPoints.map((pt) => {
          const heightPct = Math.max(10, Math.round((pt.count / maxCount) * 100));
          return (
            <div
              key={pt.date}
              className="flex-1 min-w-[38px] h-full flex flex-col items-center justify-end gap-1.5"
            >
              <span className="text-[13px] font-bold text-slate-900 tabular-nums">{pt.count}</span>
              <div className="w-full max-w-[40px] flex-1 flex items-end">
                <motion.div
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
                  style={{ height: `${heightPct}%` }}
                  className="w-full rounded-none bg-gradient-to-t from-blue-600 to-sky-400 origin-bottom"
                />
              </div>
              <span className="text-[13px] font-medium text-slate-700 tabular-nums">
                {pt.date.slice(5)}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function isCategoricalQuestion(q: Question): boolean {
  const t = toCanonicalType(q.type);
  return (
    t === 'radio' ||
    t === 'checkbox' ||
    t === 'dropdown' ||
    t === 'linear_scale' ||
    t === 'icon_rating'
  );
}

export function SurveyResultsPage({ token, surveyId, onNavigate }: SurveyResultsPageProps) {
  const [data, setData] = useState<SurveyAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'summary' | 'crosstab' | 'responses'>('summary');
  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportingXlsx, setExportingXlsx] = useState(false);

  const [chartModes, setChartModes] = useState<Record<string, 'bar' | 'donut'>>({});
  const [responseQuery, setResponseQuery] = useState('');
  const [crossRowId, setCrossRowId] = useState('');
  const [crossColId, setCrossColId] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getSurveyResponses(token, surveyId)
      .then((res) => {
        if (!active) return;
        setData(res);
        setError(null);
        const cats = res.survey.questions.filter(isCategoricalQuestion);
        if (cats.length >= 2) {
          setCrossRowId(cats[0].id);
          setCrossColId(cats[1].id);
        } else if (cats.length === 1) {
          setCrossRowId(cats[0].id);
          setCrossColId(cats[0].id);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : '集計データの取得に失敗しました。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, surveyId]);

  const handleExportCsv = async () => {
    if (!data) return;
    setExportingCsv(true);
    try {
      await api.downloadResponsesCsv(token, surveyId, data.survey.slug);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV出力に失敗しました。');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleExportXlsx = async () => {
    if (!data) return;
    setExportingXlsx(true);
    try {
      await api.downloadResponsesXlsx(token, surveyId, data.survey.slug);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Excel出力に失敗しました。');
    } finally {
      setExportingXlsx(false);
    }
  };

  const categoricalQuestions = useMemo(
    () => (data ? data.survey.questions.filter(isCategoricalQuestion) : []),
    [data]
  );

  const crossTabResult = useMemo(() => {
    if (!data || !crossRowId || !crossColId) return null;
    const rQ = data.survey.questions.find((q) => q.id === crossRowId);
    const cQ = data.survey.questions.find((q) => q.id === crossColId);
    if (!rQ || !cQ) return null;
    return {
      rowQ: rQ,
      colQ: cQ,
      ...buildCrossTabulation(rQ, cQ, data.responses),
    };
  }, [data, crossRowId, crossColId]);

  const filteredResponses = useMemo(() => {
    if (!data) return [];
    const qStr = responseQuery.trim().toLowerCase();
    if (!qStr) return data.responses;
    return data.responses.filter((res) => {
      if (res.submittedAt.toLowerCase().includes(qStr)) return true;
      return data.survey.questions.some((q) =>
        formatAnswerDisplay(q, res.answers[q.id]).toLowerCase().includes(qStr)
      );
    });
  }, [data, responseQuery]);

  if (loading) {
    return <SurveyResultsSkeleton />;
  }

  if (error || !data) {
    return (
      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-12">
        <div className="glass-card rounded-none p-6 text-base font-semibold text-red-700">
          {error || 'データが見つかりませんでした。'}
        </div>
      </main>
    );
  }

  const { survey, totalResponses, lastSubmittedAt, dailyTrend, questions } = data;

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-300/70">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 text-sm text-slate-700">
            <button
              type="button"
              onClick={() => onNavigate('/admin')}
              className="min-h-[40px] inline-flex items-center gap-1.5 font-semibold text-slate-800 hover:text-blue-700 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>管理一覧へ戻る</span>
            </button>
            <span aria-hidden="true" className="text-slate-400">
              /
            </span>
            <span className="font-mono text-[13px] truncate">/s/{survey.slug}</span>
          </div>
          <h1 className="mt-1.5 text-xl sm:text-2xl font-bold text-slate-900 truncate">
            {survey.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate(`/s/${survey.slug}`)}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 text-sm font-semibold text-slate-800 glass-subcard rounded-none hover:bg-white cursor-pointer whitespace-nowrap"
          >
            <ExternalLink className="w-4 h-4" aria-hidden="true" />
            <span>フォームを開く</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate(`/admin/surveys/${survey.id}/edit`)}
            className="min-h-[44px] px-4 text-sm font-semibold text-slate-800 glass-subcard rounded-none hover:bg-white cursor-pointer whitespace-nowrap"
          >
            質問を編集
          </button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={handleExportCsv}
            disabled={exportingCsv || totalResponses === 0}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 text-sm font-semibold text-slate-800 glass-subcard rounded-none hover:bg-white disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{exportingCsv ? '出力中...' : 'CSV保存'}</span>
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={handleExportXlsx}
            disabled={exportingXlsx || totalResponses === 0}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 text-sm font-bold text-white bg-emerald-600 rounded-none hover:bg-emerald-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shadow-sm"
          >
            <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
            <span>{exportingXlsx ? '作成中...' : 'Excel (.xlsx) を保存'}</span>
          </motion.button>
        </div>
      </div>

      {/* 4-column KPI summary strip */}
      <section className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[
          {
            label: '総回答数',
            value: (
              <span className="text-2xl font-bold text-slate-900 tabular-nums">
                {totalResponses} 件
              </span>
            ),
          },
          {
            label: '質問・セクション構成',
            value: (
              <span className="text-xl font-bold text-slate-900 tabular-nums">
                {survey.questions.length} 問
                {survey.sections && survey.sections.length > 1
                  ? ` / ${survey.sections.length} セクション`
                  : ''}
              </span>
            ),
          },
          {
            label: '現在の状態',
            value: (
              <div className="mt-1">
                <StatusLabel status={survey.status} closesAt={survey.closesAt} />
              </div>
            ),
          },
          {
            label: '最新の回答日時',
            value: (
              <span className="text-sm sm:text-base font-bold text-slate-900 tabular-nums">
                {lastSubmittedAt ? formatJaDateTime(lastSubmittedAt) : 'まだありません'}
              </span>
            ),
          },
        ].map((kpi, idx) => (
          <motion.div
            key={kpi.label}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, delay: idx * 0.04, ease: EASE_OUT_EXPO }}
            className="glass-card rounded-none p-4 sm:p-5"
          >
            <div className="text-[13px] font-semibold text-slate-700">{kpi.label}</div>
            <div className="mt-1.5">{kpi.value}</div>
          </motion.div>
        ))}
      </section>

      {totalResponses > 0 && <DailyTrendChart points={dailyTrend} />}

      {/* Segmented tab control */}
      <div className="mt-7 flex flex-wrap items-center justify-between gap-4">
        <div className="glass-segmented inline-flex items-center gap-1 p-1 rounded-none">
          {(
            [
              { key: 'summary', label: '質問別の集計', icon: BarChart2 },
              { key: 'crosstab', label: 'クロス集計', icon: Table2 },
              { key: 'responses', label: `回答一覧（${totalResponses}件）`, icon: FileText },
            ] as const
          ).map(({ key, label, icon: Icon }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`relative min-h-[42px] px-4 inline-flex items-center gap-1.5 text-sm font-bold rounded-none transition-colors cursor-pointer whitespace-nowrap ${
                  active ? 'text-slate-900' : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="results-tab-indicator"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 bg-white rounded-none shadow-xs"
                  />
                )}
                <Icon className="w-4 h-4 relative z-10 shrink-0" aria-hidden="true" />
                <span className="relative z-10 tabular-nums">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {totalResponses === 0 ? (
        <section className="mt-6 glass-card rounded-none p-12 text-center space-y-2">
          <FileSpreadsheet className="w-9 h-9 text-slate-600 mx-auto" aria-hidden="true" />
          <h2 className="text-lg font-bold text-slate-900 pt-1">まだ回答が届いていません</h2>
          <p className="text-sm text-slate-700">
            パーマリンク <code className="font-mono text-slate-900">/s/{survey.slug}</code> を回答者に共有してください。
          </p>
        </section>
      ) : (
        <AnimatePresence mode="wait">
          {tab === 'summary' && (
            <motion.section
              key="tab-summary"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
              className="mt-6 space-y-5"
            >
              {questions.map((q, idx) => {
                const mode = chartModes[q.questionId] ?? 'bar';
                return (
                  <motion.article
                    key={q.questionId}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: 0.28,
                      delay: Math.min(idx * 0.05, 0.25),
                      ease: EASE_OUT_EXPO,
                    }}
                    className="glass-card rounded-none p-5 sm:p-6"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                      <div>
                        <span className="text-[13px] font-bold text-blue-700">
                          質問 {idx + 1} · {QUESTION_TYPE_LABELS[q.type]}
                        </span>
                        <h2 className="text-base sm:text-lg font-bold text-slate-900 mt-1">
                          {q.label}
                        </h2>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        {(q.type === 'radio' ||
                          q.type === 'checkbox' ||
                          q.type === 'dropdown') && (
                          <div className="glass-segmented inline-flex p-1 rounded-none">
                            <button
                              type="button"
                              onClick={() =>
                                setChartModes((p) => ({ ...p, [q.questionId]: 'bar' }))
                              }
                              className={`min-h-[36px] px-3 inline-flex items-center gap-1.5 rounded-none text-[13px] font-bold cursor-pointer ${
                                mode === 'bar'
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-700'
                              }`}
                            >
                              <BarChart2 className="w-4 h-4" />
                              <span>棒グラフ</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setChartModes((p) => ({ ...p, [q.questionId]: 'donut' }))
                              }
                              className={`min-h-[36px] px-3 inline-flex items-center gap-1.5 rounded-none text-[13px] font-bold cursor-pointer ${
                                mode === 'donut'
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-700'
                              }`}
                            >
                              <PieChart className="w-4 h-4" />
                              <span>円グラフ</span>
                            </button>
                          </div>
                        )}
                        <span className="text-sm font-semibold text-slate-700 tabular-nums">
                          有効回答 {q.answeredCount} / {totalResponses} 件
                        </span>
                      </div>
                    </div>

                    {/* Choice Analytics */}
                    {(q.type === 'radio' || q.type === 'checkbox' || q.type === 'dropdown') &&
                      q.choiceCounts && (
                        <div className="mt-4 space-y-4">
                          {mode === 'bar' ? (
                            <div className="space-y-3.5">
                              {q.choiceCounts.map((item, cIdx) => (
                                <div key={item.label} className="space-y-1.5">
                                  <div className="flex items-center justify-between text-sm gap-3">
                                    <span className="font-semibold text-slate-900">
                                      {item.label}
                                    </span>
                                    <span className="font-bold text-slate-800 tabular-nums shrink-0">
                                      {item.count} 件 ({item.percentage.toFixed(1)}%)
                                    </span>
                                  </div>
                                  <div className="w-full h-3 bg-slate-200 rounded-none overflow-hidden">
                                    <motion.div
                                      className="h-full rounded-none origin-left"
                                      style={{
                                        backgroundColor:
                                          CHART_PALETTE[cIdx % CHART_PALETTE.length],
                                      }}
                                      initial={{ scaleX: 0 }}
                                      animate={{ scaleX: Math.min(1, item.percentage / 100) }}
                                      transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="flex flex-col sm:flex-row items-center gap-6 py-2">
                              <DonutChartSvg items={q.choiceCounts} />
                              <div className="flex-1 w-full space-y-2.5">
                                {q.choiceCounts.map((item, cIdx) => (
                                  <div
                                    key={item.label}
                                    className="flex items-center justify-between gap-3 text-sm"
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <span
                                        className="w-3.5 h-3.5 rounded-none shrink-0"
                                        style={{
                                          backgroundColor:
                                            CHART_PALETTE[cIdx % CHART_PALETTE.length],
                                        }}
                                      />
                                      <span className="text-slate-900 font-semibold truncate">
                                        {item.label}
                                      </span>
                                    </div>
                                    <span className="font-bold text-slate-800 tabular-nums shrink-0">
                                      {item.count} 件 ({item.percentage.toFixed(1)}%)
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {q.otherTexts && q.otherTexts.length > 0 && (
                            <div className="glass-subcard rounded-none p-4 space-y-2">
                              <div className="text-sm font-bold text-slate-900">
                                「その他」の自由記述（{q.otherTexts.length}件）
                              </div>
                              <ul className="space-y-1.5 text-sm text-slate-800">
                                {q.otherTexts.map((o) => (
                                  <li key={o.responseId} className="flex justify-between gap-3">
                                    <span>{o.value}</span>
                                    <span className="text-[13px] text-slate-700 shrink-0 tabular-nums">
                                      {formatJaDateTime(o.submittedAt)}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      )}

                    {/* Scale & Icon Rating Advanced Stats */}
                    {(q.type === 'linear_scale' || q.type === 'icon_rating') &&
                      q.ratingDistribution && (
                        <div className="mt-4 space-y-5">
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div className="glass-subcard rounded-none p-3.5">
                              <div className="text-[13px] font-semibold text-slate-700">平均値</div>
                              <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
                                {q.ratingAverage !== null && q.ratingAverage !== undefined
                                  ? q.ratingAverage.toFixed(2)
                                  : '—'}
                              </div>
                            </div>
                            <div className="glass-subcard rounded-none p-3.5">
                              <div className="text-[13px] font-semibold text-slate-700">中央値</div>
                              <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
                                {q.ratingMedian !== null && q.ratingMedian !== undefined
                                  ? q.ratingMedian.toFixed(2)
                                  : '—'}
                              </div>
                            </div>
                            <div className="glass-subcard rounded-none p-3.5">
                              <div className="text-[13px] font-semibold text-slate-700">標準偏差</div>
                              <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
                                {q.ratingStdDev !== null && q.ratingStdDev !== undefined
                                  ? q.ratingStdDev.toFixed(2)
                                  : '—'}
                              </div>
                            </div>
                            <div className="glass-subcard rounded-none p-3.5">
                              <div className="text-[13px] font-semibold text-slate-700">
                                上位2段階率
                              </div>
                              <div className="mt-1 text-xl font-bold text-blue-700 tabular-nums">
                                {q.topTwoBoxPct !== null && q.topTwoBoxPct !== undefined
                                  ? `${q.topTwoBoxPct.toFixed(1)}%`
                                  : '—'}
                              </div>
                            </div>
                          </div>

                          <div className="space-y-2.5">
                            {q.ratingDistribution.map((item) => (
                              <div key={item.value} className="flex items-center gap-3 text-sm">
                                <span className="w-8 font-bold text-slate-900 tabular-nums">
                                  {item.value}
                                </span>
                                <div className="flex-1 h-3.5 bg-slate-200 rounded-none overflow-hidden">
                                  <motion.div
                                    className="h-full bg-slate-900 rounded-none origin-left"
                                    initial={{ scaleX: 0 }}
                                    animate={{ scaleX: Math.min(1, item.percentage / 100) }}
                                    transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
                                  />
                                </div>
                                <span className="w-28 text-right font-bold text-slate-800 tabular-nums shrink-0">
                                  {item.count} 件 ({item.percentage.toFixed(1)}%)
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                    {/* Grid Heatmap Matrix */}
                    {(q.type === 'choice_grid' || q.type === 'checkbox_grid') && q.gridStats && (
                      <div className="mt-4 overflow-x-auto">
                        <table className="w-full text-sm border-collapse">
                          <thead>
                            <tr className="border-b border-slate-300 text-slate-800">
                              <th className="py-3 px-3 text-left font-bold">項目（行）</th>
                              {q.gridStats[0]?.cells.map((c) => (
                                <th
                                  key={c.columnLabel}
                                  className="py-3 px-3 text-center font-bold"
                                >
                                  {c.columnLabel}
                                </th>
                              ))}
                              <th className="py-3 px-3 text-right font-bold">回答数</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {q.gridStats.map((row) => (
                              <tr key={row.rowLabel}>
                                <td className="py-3 px-3 font-semibold text-slate-900 whitespace-nowrap">
                                  {row.rowLabel}
                                </td>
                                {row.cells.map((cell) => {
                                  const alpha = Math.min(0.42, (cell.percentage / 100) * 0.45);
                                  return (
                                    <td
                                      key={cell.columnLabel}
                                      style={{
                                        backgroundColor:
                                          cell.count > 0
                                            ? `rgba(37, 99, 235, ${Math.max(0.08, alpha)})`
                                            : undefined,
                                      }}
                                      className="py-3 px-3 text-center tabular-nums text-slate-900 rounded-none"
                                    >
                                      <span className="font-bold">{cell.count}</span>
                                      <span className="text-[13px] text-slate-700 block">
                                        ({cell.percentage.toFixed(1)}%)
                                      </span>
                                    </td>
                                  );
                                })}
                                <td className="py-3 px-3 text-right font-bold tabular-nums text-slate-800">
                                  {row.total}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* File Uploads */}
                    {q.type === 'file_upload' && q.fileAnswers && (
                      <div className="mt-4 space-y-3">
                        {q.fileAnswers.length === 0 ? (
                          <p className="text-sm text-slate-700">
                            アップロードされたファイルはありません。
                          </p>
                        ) : (
                          q.fileAnswers.map((item) => (
                            <div
                              key={item.responseId}
                              className="glass-subcard rounded-none p-4 space-y-2.5"
                            >
                              <div className="text-[13px] font-medium text-slate-700 tabular-nums">
                                送信日時: {formatJaDateTime(item.submittedAt)}
                              </div>
                              <div className="flex flex-wrap gap-3">
                                {item.files.map((f, fIdx) => (
                                  <ResultUploadedFileChip
                                    key={`${f.name}-${fIdx}`}
                                    file={f}
                                    token={token}
                                  />
                                ))}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}

                    {/* Full Name / Email / Text / Date / Time */}
                    {(q.type === 'full_name' ||
                      q.type === 'email' ||
                      q.type === 'short_text' ||
                      q.type === 'paragraph' ||
                      q.type === 'date' ||
                      q.type === 'time') &&
                      q.textAnswers && (
                        <div className="mt-4 divide-y divide-slate-200 max-h-80 overflow-y-auto pr-1">
                          {q.textAnswers.length === 0 ? (
                            <p className="text-sm text-slate-700">まだ回答はありません。</p>
                          ) : (
                            q.textAnswers.map((ans) => (
                              <div key={ans.responseId} className="py-3.5 first:pt-0 last:pb-0">
                                <p className="text-[15px] text-slate-900 whitespace-pre-line leading-relaxed">
                                  {ans.value}
                                </p>
                                <div className="mt-1.5 text-[13px] text-slate-700 tabular-nums">
                                  {formatJaDateTime(ans.submittedAt)}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                  </motion.article>
                );
              })}
            </motion.section>
          )}

          {tab === 'crosstab' && (
            <motion.section
              key="tab-crosstab"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
              className="mt-6 glass-card rounded-none p-5 sm:p-6 space-y-5"
            >
              <div className="flex items-center gap-2">
                <Table2 className="w-5 h-5 text-blue-700" aria-hidden="true" />
                <h2 className="text-base sm:text-lg font-bold text-slate-900">
                  クロス集計（2つの質問の関連性を分析）
                </h2>
              </div>

              {categoricalQuestions.length < 2 ? (
                <p className="text-sm text-slate-700">
                  クロス集計を行うには、選択式または評価スケールの質問が2つ以上必要です。
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-semibold text-slate-800 mb-1.5">
                        縦軸（行）に配置する質問
                      </label>
                      <select
                        value={crossRowId}
                        onChange={(e) => setCrossRowId(e.target.value)}
                        className="glass-input w-full h-12 px-3.5 rounded-none text-sm font-medium text-slate-900"
                      >
                        {categoricalQuestions.map((q) => (
                          <option key={q.id} value={q.id}>
                            {q.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-800 mb-1.5">
                        横軸（列）に配置する質問
                      </label>
                      <select
                        value={crossColId}
                        onChange={(e) => setCrossColId(e.target.value)}
                        className="glass-input w-full h-12 px-3.5 rounded-none text-sm font-medium text-slate-900"
                      >
                        {categoricalQuestions.map((q) => (
                          <option key={q.id} value={q.id}>
                            {q.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {crossTabResult && (
                    <div className="overflow-x-auto pt-2">
                      <table className="w-full text-sm border-collapse">
                        <thead>
                          <tr className="border-b border-slate-300 bg-white/60 text-slate-800">
                            <th className="py-3.5 px-3 text-left font-bold min-w-[160px]">
                              {crossTabResult.rowQ.label} ＼ {crossTabResult.colQ.label}
                            </th>
                            {crossTabResult.colLabels.map((c) => (
                              <th key={c} className="py-3.5 px-3 text-center font-bold">
                                {c}
                              </th>
                            ))}
                            <th className="py-3.5 px-3 text-right font-bold">行合計</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {crossTabResult.rowLabels.map((rLabel, rIdx) => {
                            const rowTotal = crossTabResult.rowTotals[rIdx] || 0;
                            return (
                              <tr key={rLabel}>
                                <td className="py-3 px-3 font-semibold text-slate-900 whitespace-nowrap">
                                  {rLabel}
                                </td>
                                {crossTabResult.colLabels.map((cLabel, cIdx) => {
                                  const count = crossTabResult.matrix[rIdx][cIdx];
                                  const pct = rowTotal > 0 ? (count / rowTotal) * 100 : 0;
                                  const alpha = Math.min(0.42, (pct / 100) * 0.45);
                                  return (
                                    <td
                                      key={cLabel}
                                      style={{
                                        backgroundColor:
                                          count > 0
                                            ? `rgba(37, 99, 235, ${Math.max(0.08, alpha)})`
                                            : undefined,
                                      }}
                                      className="py-3 px-3 text-center tabular-nums text-slate-900"
                                    >
                                      <span className="font-bold">{count}</span>
                                      <span className="block text-[13px] text-slate-700">
                                        ({pct.toFixed(1)}%)
                                      </span>
                                    </td>
                                  );
                                })}
                                <td className="py-3 px-3 text-right font-bold text-slate-900 tabular-nums">
                                  {rowTotal}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-slate-300 bg-white/70 font-bold">
                            <td className="py-3.5 px-3 text-slate-900">列合計</td>
                            {crossTabResult.colTotals.map((tot, cIdx) => (
                              <td
                                key={cIdx}
                                className="py-3.5 px-3 text-center text-slate-900 tabular-nums"
                              >
                                {tot}
                              </td>
                            ))}
                            <td className="py-3.5 px-3 text-right text-blue-700 tabular-nums">
                              {crossTabResult.grandTotal}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </>
              )}
            </motion.section>
          )}

          {tab === 'responses' && (
            <motion.section
              key="tab-responses"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
              className="mt-6 space-y-4"
            >
              <div className="relative max-w-md">
                <Search
                  className="w-4 h-4 text-slate-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={responseQuery}
                  onChange={(e) => setResponseQuery(e.target.value)}
                  placeholder="回答内容や送信日時で絞り込み..."
                  className="glass-input w-full h-12 pl-10 pr-4 rounded-none text-sm text-slate-900 placeholder:text-slate-600"
                />
              </div>

              {/* Mobile cards */}
              <div className="space-y-4 md:hidden">
                {filteredResponses.map((res) => (
                  <div key={res.id} className="glass-card rounded-none p-5 space-y-3">
                    <div className="text-[13px] font-bold text-slate-700 tabular-nums pb-2 border-b border-slate-200">
                      送信日時: {formatJaDateTime(res.submittedAt)}
                    </div>
                    <div className="space-y-3">
                      {survey.questions.map((q, idx) => {
                        const cType = toCanonicalType(q.type);
                        const val = res.answers[q.id];
                        const formatted = formatAnswerDisplay(q, val) || '—';
                        return (
                          <div key={q.id}>
                            <div className="text-[13px] font-semibold text-slate-700">
                              質問 {idx + 1}. {q.label}
                            </div>
                            {cType === 'file_upload' && Array.isArray(val) ? (
                              <div className="mt-1.5 flex flex-wrap gap-2">
                                {(val as UploadedFileItem[]).map((f, fIdx) => (
                                  <ResultUploadedFileChip
                                    key={fIdx}
                                    file={f}
                                    token={token}
                                    compact
                                  />
                                ))}
                              </div>
                            ) : (
                              <div className="mt-1 text-[15px] text-slate-900 font-semibold">
                                {formatted}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block glass-card rounded-none overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-300 bg-white/60 text-slate-800">
                      <th className="py-4 px-5 font-bold whitespace-nowrap">送信日時</th>
                      {survey.questions.map((q, idx) => (
                        <th key={q.id} className="py-4 px-4 font-bold min-w-[180px]">
                          質問 {idx + 1}. {q.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredResponses.map((res) => (
                      <tr key={res.id} className="hover:bg-white/75 transition-colors">
                        <td className="py-4 px-5 font-medium text-slate-800 tabular-nums whitespace-nowrap align-top">
                          {formatJaDateTime(res.submittedAt)}
                        </td>
                        {survey.questions.map((q) => {
                          const cType = toCanonicalType(q.type);
                          const val = res.answers[q.id];
                          const formatted = formatAnswerDisplay(q, val) || '—';
                          return (
                            <td key={q.id} className="py-4 px-4 text-slate-900 align-top">
                              {cType === 'file_upload' && Array.isArray(val) ? (
                                <div className="flex flex-wrap gap-2">
                                  {(val as UploadedFileItem[]).map((f, fIdx) => (
                                    <ResultUploadedFileChip
                                      key={fIdx}
                                      file={f}
                                      token={token}
                                      compact
                                    />
                                  ))}
                                </div>
                              ) : (
                                formatted
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </motion.section>
          )}
        </AnimatePresence>
      )}
    </main>
  );
}
