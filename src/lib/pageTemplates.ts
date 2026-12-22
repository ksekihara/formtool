import type { PageBlock, PageSettings } from '../types/workspace';

export interface PageTemplate {
  id: string;
  name: string;
  icon: string;
  description: string;
  coverColor: string;
  settings?: Partial<PageSettings>;
  buildBlocks: () => PageBlock[];
}

function b(type: PageBlock['type'], text = '', extra?: Partial<PageBlock>): PageBlock {
  return {
    id: `tpl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type,
    text,
    ...extra,
  };
}

export const PAGE_TEMPLATES: PageTemplate[] = [
  {
    id: 'blank',
    name: '空白ページ',
    icon: '',
    description: '自由に構成を作成',
    coverColor: '',
    buildBlocks: () => [b('paragraph', '')],
  },
  {
    id: 'meeting',
    name: '議事録',
    icon: '📝',
    description: '議題・決定事項・アクション項目',
    coverColor: 'linear-gradient(120deg, #E4EDE8 0%, #F1F6F3 100%)',
    buildBlocks: () => [
      b('callout', '**日時**: 2026年　月　日　00:00〜00:00\n**参加者**: \n**場所 / URL**: '),
      b('h2', '議題'),
      b('numbered', ''),
      b('numbered', ''),
      b('h2', '決定事項'),
      b('bullet', ''),
      b('h2', 'ネクストアクション'),
      b('todo', '担当者名：タスク内容（期限）', { checked: false }),
      b('todo', '', { checked: false }),
    ],
  },
  {
    id: 'proposal',
    name: '企画書・提案書',
    icon: '📊',
    description: '目的・スケジュール表・予算',
    coverColor: 'linear-gradient(120deg, #DCE7F2 0%, #EFF4FA 100%)',
    settings: { width: 'wide' },
    buildBlocks: () => [
      b('toc', ''),
      b('h1', '1. 概要・背景'),
      b('paragraph', 'この企画の背景と解決したい課題を記載します。'),
      b('h1', '2. 目的とゴール'),
      b('columns2', '**定性目標**\n・', { rightText: '**定量目標**\n・' }),
      b('h1', '3. スケジュール'),
      b('table', '', {
        rows: [
          ['フェーズ', '期間', '主な内容', '担当'],
          ['準備', '第1週', '要件整理・資料作成', ''],
          ['実行', '第2〜3週', '公開・運用開始', ''],
          ['振り返り', '第4週', '効果測定・改善', ''],
        ],
      }),
      b('h1', '4. 補足・参考リンク'),
      b('bookmark', '参考資料タイトル', { url: '', description: '' }),
    ],
  },
  {
    id: 'manual',
    name: 'マニュアル・手順書',
    icon: '📘',
    description: '目次・手順・FAQトグル',
    coverColor: 'linear-gradient(120deg, #E8ECEF 0%, #F5F7F8 100%)',
    buildBlocks: () => [
      b('toc', ''),
      b('callout', '**対象者**: \n**最終確認日**: '),
      b('h2', '手順'),
      b('numbered', 'ステップ1：'),
      b('numbered', 'ステップ2：'),
      b('numbered', 'ステップ3：'),
      b('h2', 'よくある質問（FAQ）'),
      b('toggle', 'うまく動作しない場合は？', {
        body: 'ブラウザを再読み込みし、権限設定をご確認ください。',
        open: false,
      }),
    ],
  },
  {
    id: 'event',
    name: 'イベント・案内ページ',
    icon: '📣',
    description: '公開Webページ向けの案内LP',
    coverColor: 'linear-gradient(120deg, #004B34 0%, #246450 100%)',
    settings: { width: 'wide' },
    buildBlocks: () => [
      b('callout', '開催のご案内をここに記入してください。公開リンクを有効にすると外部にそのまま共有できます。'),
      b('columns2', '**開催日時**\n2026年　月　日（　）\n00:00 〜 00:00', {
        rightText: '**会場 / アクセス**\n会場名\n住所またはオンラインURL',
      }),
      b('h2', 'プログラム'),
      b('table', '', {
        rows: [
          ['時間', '内容'],
          ['00:00', '開場・受付'],
          ['00:30', '開会・本編'],
          ['02:00', '閉会'],
        ],
      }),
      b('button', 'お申し込み・詳細はこちら', { url: '', variant: 'primary', align: 'center' }),
    ],
  },
  {
    id: 'weekly',
    name: '週次レポート',
    icon: '🗓️',
    description: '今週の成果と来週の予定',
    coverColor: 'linear-gradient(120deg, #F3EEE6 0%, #FAF7F2 100%)',
    buildBlocks: () => [
      b('h2', '今週のハイライト'),
      b('bullet', ''),
      b('h2', '完了したタスク'),
      b('todo', '', { checked: true }),
      b('h2', '来週の予定'),
      b('todo', '', { checked: false }),
      b('h2', '課題・相談事項'),
      b('quote', ''),
    ],
  },
];

export function exportPageToMarkdown(title: string, blocks: PageBlock[]): string {
  const lines: string[] = [`# ${title || '無題のページ'}`, ''];
  let num = 0;
  for (const blk of blocks) {
    if (blk.type === 'numbered') num += 1;
    else num = 0;
    switch (blk.type) {
      case 'h1':
        lines.push(`# ${blk.text}`, '');
        break;
      case 'h2':
        lines.push(`## ${blk.text}`, '');
        break;
      case 'h3':
        lines.push(`### ${blk.text}`, '');
        break;
      case 'bullet':
        lines.push(`- ${blk.text}`);
        break;
      case 'numbered':
        lines.push(`${num}. ${blk.text}`);
        break;
      case 'todo':
        lines.push(`- [${blk.checked ? 'x' : ' '}] ${blk.text}`);
        break;
      case 'toggle':
        lines.push(`<details><summary>${blk.text}</summary>`, '', blk.body || '', '', '</details>', '');
        break;
      case 'quote':
        lines.push(`> ${blk.text.replace(/\n/g, '\n> ')}`, '');
        break;
      case 'callout':
        lines.push(`> ${blk.text.replace(/\n/g, '\n> ')}`, '');
        break;
      case 'code':
        lines.push('```', blk.text, '```', '');
        break;
      case 'divider':
        lines.push('---', '');
        break;
      case 'image':
        if (blk.url) lines.push(`![${blk.text || ''}](${blk.url})`, '');
        break;
      case 'columns2':
        lines.push(blk.text, '', blk.rightText || '', '');
        break;
      case 'table':
        if (blk.rows && blk.rows.length > 0) {
          const head = blk.rows[0];
          lines.push(`| ${head.join(' | ')} |`);
          lines.push(`| ${head.map(() => '---').join(' | ')} |`);
          for (const r of blk.rows.slice(1)) {
            lines.push(`| ${r.join(' | ')} |`);
          }
          lines.push('');
        }
        break;
      case 'bookmark':
      case 'file':
      case 'embed':
      case 'button':
        if (blk.url) lines.push(`[${blk.text || blk.url}](${blk.url})`, '');
        break;
      case 'toc':
        lines.push('[TOC]', '');
        break;
      default:
        lines.push(blk.text, '');
    }
  }
  return lines.join('\n').trim() + '\n';
}

export function compressImageFileToDataUrl(file: File, maxWidth = 1600, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('画像の読み込みに失敗しました。'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      const img = new Image();
      img.onerror = () => reject(new Error('画像を解析できませんでした。'));
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const out = canvas.toDataURL('image/jpeg', quality);
        resolve(out);
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}
