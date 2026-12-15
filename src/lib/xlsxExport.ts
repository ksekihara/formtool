import { strToU8, zipSync } from 'fflate';
import type { Survey, SurveyResponseRecord } from '../types/survey.js';
import {
  buildDailyTrend,
  buildSurveyAnalytics,
  formatAnswerDisplay,
  QUESTION_TYPE_LABELS,
  toCanonicalType,
} from './surveyUtils.js';

type CellValue = string | number;

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function neutralizeFormula(str: string): string {
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
}

function columnLetters(colIdxZeroBased: number): string {
  let n = colIdxZeroBased + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

interface SheetData {
  name: string;
  rows: CellValue[][];
  headerRowIndices?: Set<number>;
}

function buildWorksheetXml(sheet: SheetData): string {
  const maxCols = sheet.rows.reduce((m, r) => Math.max(m, r.length), 1);
  const colWidths = Array.from({ length: maxCols }, (_, colIdx) => {
    let maxLen = 10;
    for (const row of sheet.rows) {
      const val = row[colIdx];
      if (val !== undefined && val !== null) {
        const len = String(val).length;
        // Approximate Japanese character width * 1.6
        const weighted = /[^\u0000-\u007F]/.test(String(val)) ? len * 1.7 : len;
        if (weighted > maxLen) maxLen = weighted;
      }
    }
    return Math.min(48, Math.max(12, Math.ceil(maxLen) + 3));
  });

  const colsXml = `<cols>${colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('')}</cols>`;

  const rowsXml = sheet.rows
    .map((row, rIdx) => {
      const rNum = rIdx + 1;
      const isHeader = sheet.headerRowIndices?.has(rIdx) ?? false;
      const cellsXml = row
        .map((val, cIdx) => {
          const ref = `${columnLetters(cIdx)}${rNum}`;
          const styleAttr = isHeader ? ' s="1"' : '';
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c r="${ref}"${styleAttr} t="n"><v>${val}</v></c>`;
          }
          const text = escapeXml(neutralizeFormula(String(val ?? '')));
          return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t>${text}</t></is></c>`;
        })
        .join('');
      return `<row r="${rNum}">${cellsXml}</row>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
${colsXml}
<sheetData>${rowsXml}</sheetData>
</worksheet>`;
}

export function buildSurveyXlsx(survey: Survey, responses: SurveyResponseRecord[]): Uint8Array {
  const analytics = buildSurveyAnalytics(survey, responses);
  const dailyTrend = buildDailyTrend(responses);

  // Sheet 1: 集計サマリー
  const summaryRows: CellValue[][] = [
    ['関原賢樹　集計システム — 集計レポート'],
    ['タイトル', survey.title],
    ['パーマリンク', `/s/${survey.slug}`],
    ['総回答数', responses.length],
    ['エクスポート日時', new Date().toISOString()],
    [],
  ];
  const summaryHeaders = new Set<number>([0]);

  analytics.forEach((q, idx) => {
    summaryHeaders.add(summaryRows.length);
    summaryRows.push([
      `Q${idx + 1}. ${q.label}`,
      QUESTION_TYPE_LABELS[q.type],
      `有効回答: ${q.answeredCount} / ${responses.length}`,
    ]);

    if ((q.type === 'radio' || q.type === 'checkbox' || q.type === 'dropdown') && q.choiceCounts) {
      summaryHeaders.add(summaryRows.length);
      summaryRows.push(['選択肢', '回答数', '割合 (%)']);
      for (const c of q.choiceCounts) {
        summaryRows.push([c.label, c.count, c.percentage]);
      }
    } else if ((q.type === 'linear_scale' || q.type === 'icon_rating') && q.ratingDistribution) {
      summaryRows.push([
        '平均値',
        q.ratingAverage ?? '—',
        '中央値',
        q.ratingMedian ?? '—',
        '標準偏差',
        q.ratingStdDev ?? '—',
        '上位2段階率 (%)',
        q.topTwoBoxPct ?? '—',
      ]);
      summaryHeaders.add(summaryRows.length);
      summaryRows.push(['評価値', '回答数', '割合 (%)']);
      for (const d of q.ratingDistribution) {
        summaryRows.push([d.value, d.count, d.percentage]);
      }
    } else if ((q.type === 'choice_grid' || q.type === 'checkbox_grid') && q.gridStats) {
      const colNames = q.gridStats[0]?.cells.map((c) => c.columnLabel) ?? [];
      summaryHeaders.add(summaryRows.length);
      summaryRows.push(['行項目 \\ 列選択肢', ...colNames]);
      for (const r of q.gridStats) {
        summaryRows.push([r.rowLabel, ...r.cells.map((c) => `${c.count} (${c.percentage}%)`)]);
      }
    } else if (q.signatureAnswers) {
      summaryHeaders.add(summaryRows.length);
      summaryRows.push(['回答日時', '署名方式', '署名テキスト']);
      for (const s of q.signatureAnswers) {
        summaryRows.push([
          s.submittedAt,
          s.signature.mode === 'type' ? '文字入力署名' : '手書き署名',
          s.signature.typedText ?? '（手書き画像）',
        ]);
      }
    } else if (q.textAnswers) {
      summaryHeaders.add(summaryRows.length);
      summaryRows.push(['回答日時', '回答内容']);
      for (const t of q.textAnswers) {
        summaryRows.push([t.submittedAt, t.value]);
      }
    }
    summaryRows.push([]);
  });

  // Sheet 2: 回答一覧 (expand grid rows into dedicated sub-columns for pivot analysis)
  const rawHeaders: CellValue[] = ['回答ID', '送信日時'];
  for (const q of survey.questions) {
    const cType = toCanonicalType(q.type);
    if ((cType === 'choice_grid' || cType === 'checkbox_grid') && q.rows?.length) {
      for (const rowLabel of q.rows) {
        rawHeaders.push(`${q.label} [${rowLabel}]`);
      }
    } else {
      rawHeaders.push(q.label);
    }
  }
  rawHeaders.push('端末メタ情報');

  const rawRows: CellValue[][] = [rawHeaders];
  for (const res of responses) {
    const row: CellValue[] = [res.id, res.submittedAt];
    for (const q of survey.questions) {
      const cType = toCanonicalType(q.type);
      const val = res.answers[q.id];
      if ((cType === 'choice_grid' || cType === 'checkbox_grid') && q.rows?.length) {
        const map =
          val && typeof val === 'object' && !Array.isArray(val)
            ? (val as Record<string, unknown>)
            : {};
        for (const rowLabel of q.rows) {
          const cell = map[rowLabel];
          if (Array.isArray(cell)) row.push(cell.join(' | '));
          else if (typeof cell === 'string') row.push(cell);
          else row.push('');
        }
      } else if (cType === 'linear_scale' || cType === 'icon_rating') {
        row.push(typeof val === 'number' ? val : '');
      } else {
        row.push(formatAnswerDisplay(q, val));
      }
    }
    row.push(res.userAgentOrMeta ?? '');
    rawRows.push(row);
  }

  // Sheet 3: 日別回答推移
  const trendRows: CellValue[][] = [['日付', '回答数']];
  for (const pt of dailyTrend) {
    trendRows.push([pt.date, pt.count]);
  }

  const sheets: SheetData[] = [
    { name: '集計サマリー', rows: summaryRows, headerRowIndices: summaryHeaders },
    { name: '回答データ一覧', rows: rawRows, headerRowIndices: new Set([0]) },
    { name: '日別推移', rows: trendRows, headerRowIndices: new Set([0]) },
  ];

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('\n  ')}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheets
      .map(
        (s, i) =>
          `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
      )
      .join('\n    ')}
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
    )
    .join('\n  ')}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Yu Gothic"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Yu Gothic"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`;

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(contentTypesXml),
    '_rels/.rels': strToU8(rootRelsXml),
    'xl/workbook.xml': strToU8(workbookXml),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRelsXml),
    'xl/styles.xml': strToU8(stylesXml),
  };

  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(buildWorksheetXml(s));
  });

  return zipSync(files, { level: 6 });
}
