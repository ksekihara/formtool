import type { SheetCellFormat } from '../types/workspace';

export function colIndexToLabel(idx: number): string {
  let n = idx + 1;
  let label = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

export function labelToColIndex(label: string): number {
  const clean = label.toUpperCase().replace(/[^A-Z]/g, '');
  let idx = 0;
  for (let i = 0; i < clean.length; i++) {
    idx = idx * 26 + (clean.charCodeAt(i) - 64);
  }
  return idx - 1;
}

export function cellKey(col: number, row: number): string {
  return `${colIndexToLabel(col)}${row + 1}`;
}

export function parseCellKey(key: string): { col: number; row: number } | null {
  const m = /^\$?([A-Z]+)\$?(\d+)$/i.exec(key.trim());
  if (!m) return null;
  const col = labelToColIndex(m[1]);
  const row = parseInt(m[2], 10) - 1;
  if (col < 0 || row < 0 || Number.isNaN(row)) return null;
  return { col, row };
}

export type EvalValue = number | string | boolean;

function toNumber(v: EvalValue): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const trimmed = String(v).replace(/[,¥￥%\s]/g, '');
  if (!trimmed) return 0;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : NaN;
}

function isErrorVal(v: EvalValue): boolean {
  return typeof v === 'string' && /^#[A-Z0-9/!]+!?$/.test(v);
}

function expandRangeKeys(aKey: string, bKey: string): string[] {
  const a = parseCellKey(aKey);
  const b = parseCellKey(bKey);
  if (!a || !b) return [];
  const c0 = Math.min(a.col, b.col);
  const c1 = Math.max(a.col, b.col);
  const r0 = Math.min(a.row, b.row);
  const r1 = Math.max(a.row, b.row);
  const keys: string[] = [];
  const maxCells = 4000;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      keys.push(cellKey(c, r));
      if (keys.length >= maxCells) return keys;
    }
  }
  return keys;
}

function expandRangeMatrix(aKey: string, bKey: string): string[][] {
  const a = parseCellKey(aKey);
  const b = parseCellKey(bKey);
  if (!a || !b) return [];
  const c0 = Math.min(a.col, b.col);
  const c1 = Math.max(a.col, b.col);
  const r0 = Math.min(a.row, b.row);
  const r1 = Math.max(a.row, b.row);
  const matrix: string[][] = [];
  for (let r = r0; r <= r1 && matrix.length < 500; r++) {
    const row: string[] = [];
    for (let c = c0; c <= c1 && row.length < 60; c++) {
      row.push(cellKey(c, r));
    }
    matrix.push(row);
  }
  return matrix;
}

function matchCriteria(val: EvalValue, criteria: EvalValue): boolean {
  const cStr = String(criteria).trim();
  const cmp = /^(<=|>=|<>|!=|<|>|=)(.*)$/.exec(cStr);
  if (cmp) {
    const op = cmp[1];
    const rhs = cmp[2].trim();
    const ln = toNumber(val);
    const rn = Number(rhs.replace(/[,¥￥%\s]/g, ''));
    if (rhs !== '' && !Number.isNaN(ln) && !Number.isNaN(rn)) {
      if (op === '<=') return ln <= rn;
      if (op === '>=') return ln >= rn;
      if (op === '<>' || op === '!=') return ln !== rn;
      if (op === '<') return ln < rn;
      if (op === '>') return ln > rn;
      if (op === '=') return ln === rn;
    }
    const ls = String(val).toLowerCase();
    const rs = rhs.toLowerCase();
    if (op === '<>' || op === '!=') return ls !== rs;
    return ls === rs;
  }
  if (typeof val === 'number' && typeof criteria === 'number') return val === criteria;
  return String(val).trim().toLowerCase() === cStr.toLowerCase();
}

type Token =
  | { type: 'num'; val: number }
  | { type: 'str'; val: string }
  | { type: 'ident'; val: string }
  | { type: 'cell'; val: string }
  | { type: 'op'; val: string }
  | { type: 'paren'; val: '(' | ')' }
  | { type: 'comma' }
  | { type: 'colon' };

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let s = '';
      while (i < expr.length && expr[i] !== quote) {
        if (expr[i] === '\\' && i + 1 < expr.length) {
          s += expr[i + 1];
          i += 2;
        } else {
          s += expr[i];
          i++;
        }
      }
      if (i < expr.length) i++;
      tokens.push({ type: 'str', val: s });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < expr.length && /[0-9]/.test(expr[i + 1]))) {
      let num = '';
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        num += expr[i];
        i++;
      }
      tokens.push({ type: 'num', val: Number(num) });
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', val: ch });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'colon' });
      i++;
      continue;
    }
    if ('+-*/'.includes(ch)) {
      tokens.push({ type: 'op', val: ch });
      i++;
      continue;
    }
    if (ch === '<' || ch === '>' || ch === '=') {
      const two = expr.slice(i, i + 2);
      if (two === '<=' || two === '>=' || two === '<>' || two === '==') {
        tokens.push({ type: 'op', val: two === '==' ? '=' : two });
        i += 2;
      } else {
        tokens.push({ type: 'op', val: ch });
        i++;
      }
      continue;
    }
    if (ch === '!' && expr[i + 1] === '=') {
      tokens.push({ type: 'op', val: '<>' });
      i += 2;
      continue;
    }
    if (ch === '&') {
      tokens.push({ type: 'op', val: '&' });
      i++;
      continue;
    }
    if (ch === '$' || /[A-Za-z_]/.test(ch)) {
      let word = '';
      while (i < expr.length && /[$A-Za-z0-9_]/.test(expr[i])) {
        word += expr[i];
        i++;
      }
      const upper = word.toUpperCase();
      if (/^\$?[A-Z]+\$?\d+$/.test(upper)) {
        tokens.push({ type: 'cell', val: upper.replace(/\$/g, '') });
      } else {
        tokens.push({ type: 'ident', val: upper });
      }
      continue;
    }
    i++;
  }
  return tokens;
}

export function evaluateSheetCell(
  key: string,
  cells: Record<string, string>,
  visited = new Set<string>()
): EvalValue {
  const normKey = key.toUpperCase().replace(/\$/g, '');
  const raw = cells[normKey] ?? '';
  if (!raw.startsWith('=')) {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^-?\d+(\.\d+)?$/.test(trimmed.replace(/,/g, ''))) {
      return Number(trimmed.replace(/,/g, ''));
    }
    return raw;
  }
  if (visited.has(normKey)) return '#CIRC!';
  const nextVisited = new Set(visited);
  nextVisited.add(normKey);

  const tokens = tokenize(raw.slice(1));
  if (tokens.length === 0) return '';
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const isRangeTokens = (argTokens: Token[]) =>
    argTokens.length === 3 &&
    argTokens[0].type === 'cell' &&
    argTokens[1].type === 'colon' &&
    argTokens[2].type === 'cell';

  const evalRefValues = (argTokens: Token[]): EvalValue[] => {
    if (isRangeTokens(argTokens)) {
      const a = argTokens[0] as { type: 'cell'; val: string };
      const b = argTokens[2] as { type: 'cell'; val: string };
      return expandRangeKeys(a.val, b.val).map((k) => evaluateSheetCell(k, cells, nextVisited));
    }
    return [evalSlice(argTokens)];
  };

  const evalSlice = (slice: Token[]): EvalValue => {
    if (slice.length === 0) return '';
    const savedTokens = tokens.slice();
    const savedPos = pos;
    tokens.length = 0;
    tokens.push(...slice);
    pos = 0;
    const out = parseComparison();
    tokens.length = 0;
    tokens.push(...savedTokens);
    pos = savedPos;
    return out;
  };

  const toTruthy = (cond: EvalValue): boolean =>
    typeof cond === 'boolean'
      ? cond
      : typeof cond === 'number'
        ? cond !== 0
        : String(cond).trim() !== '' && String(cond).toUpperCase() !== 'FALSE';

  const parseComparison = (): EvalValue => {
    let left = parseConcat();
    while (
      peek()?.type === 'op' &&
      ['=', '<>', '<', '<=', '>', '>='].includes((peek() as { type: 'op'; val: string }).val)
    ) {
      const op = (consume() as { type: 'op'; val: string }).val;
      const right = parseConcat();
      const ln = typeof left === 'number' ? left : toNumber(left);
      const rn = typeof right === 'number' ? right : toNumber(right);
      const bothNum =
        String(left).trim() !== '' &&
        String(right).trim() !== '' &&
        !Number.isNaN(ln) &&
        !Number.isNaN(rn);
      if (bothNum) {
        if (op === '=') left = ln === rn;
        else if (op === '<>') left = ln !== rn;
        else if (op === '<') left = ln < rn;
        else if (op === '<=') left = ln <= rn;
        else if (op === '>') left = ln > rn;
        else if (op === '>=') left = ln >= rn;
      } else {
        const ls = String(left);
        const rs = String(right);
        if (op === '=') left = ls === rs;
        else if (op === '<>') left = ls !== rs;
        else if (op === '<') left = ls < rs;
        else if (op === '<=') left = ls <= rs;
        else if (op === '>') left = ls > rs;
        else if (op === '>=') left = ls >= rs;
      }
    }
    return left;
  };

  const parseConcat = (): EvalValue => {
    let left = parseAddSub();
    while (peek()?.type === 'op' && (peek() as { type: 'op'; val: string }).val === '&') {
      consume();
      const right = parseAddSub();
      left = `${left}${right}`;
    }
    return left;
  };

  const parseAddSub = (): EvalValue => {
    let left = parseMulDiv();
    while (
      peek()?.type === 'op' &&
      ((peek() as { type: 'op'; val: string }).val === '+' ||
        (peek() as { type: 'op'; val: string }).val === '-')
    ) {
      const op = (consume() as { type: 'op'; val: string }).val;
      const right = parseMulDiv();
      const ln = toNumber(left);
      const rn = toNumber(right);
      if (Number.isNaN(ln) || Number.isNaN(rn)) return '#VALUE!';
      left = op === '+' ? ln + rn : ln - rn;
    }
    return left;
  };

  const parseMulDiv = (): EvalValue => {
    let left = parseUnary();
    while (
      peek()?.type === 'op' &&
      ((peek() as { type: 'op'; val: string }).val === '*' ||
        (peek() as { type: 'op'; val: string }).val === '/')
    ) {
      const op = (consume() as { type: 'op'; val: string }).val;
      const right = parseUnary();
      const ln = toNumber(left);
      const rn = toNumber(right);
      if (Number.isNaN(ln) || Number.isNaN(rn)) return '#VALUE!';
      if (op === '/') {
        if (rn === 0) return '#DIV/0!';
        left = ln / rn;
      } else {
        left = ln * rn;
      }
    }
    return left;
  };

  const parseUnary = (): EvalValue => {
    const tk = peek();
    if (tk?.type === 'op' && (tk.val === '+' || tk.val === '-')) {
      consume();
      const v = toNumber(parseUnary());
      if (Number.isNaN(v)) return '#VALUE!';
      return tk.val === '-' ? -v : v;
    }
    return parsePrimary();
  };

  const readFuncArgs = (): Token[][] => {
    const args: Token[][] = [];
    let current: Token[] = [];
    let depth = 0;
    while (pos < tokens.length) {
      const t = consume();
      if (t.type === 'paren' && t.val === '(') {
        depth++;
        current.push(t);
      } else if (t.type === 'paren' && t.val === ')') {
        if (depth === 0) {
          if (current.length > 0 || args.length > 0) args.push(current);
          return args;
        }
        depth--;
        current.push(t);
      } else if (t.type === 'comma' && depth === 0) {
        args.push(current);
        current = [];
      } else {
        current.push(t);
      }
    }
    if (current.length > 0) args.push(current);
    return args;
  };

  const parsePrimary = (): EvalValue => {
    const tk = consume();
    if (!tk) return '';
    if (tk.type === 'num') return tk.val;
    if (tk.type === 'str') return tk.val;
    if (tk.type === 'cell') {
      const v = evaluateSheetCell(tk.val, cells, nextVisited);
      return v === '' ? 0 : v;
    }
    if (tk.type === 'paren' && tk.val === '(') {
      const val = parseComparison();
      if (peek()?.type === 'paren' && (peek() as { type: 'paren'; val: '(' | ')' }).val === ')') {
        consume();
      }
      return val;
    }
    if (tk.type === 'ident') {
      if (tk.val === 'TRUE') return true;
      if (tk.val === 'FALSE') return false;
      if (peek()?.type === 'paren' && (peek() as { type: 'paren'; val: '(' | ')' }).val === '(') {
        consume();
        const rawArgs = readFuncArgs();
        const fn = tk.val;

        if (fn === 'TODAY') {
          const d = new Date();
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }
        if (fn === 'IF') {
          const cond = rawArgs[0] ? evalSlice(rawArgs[0]) : false;
          if (toTruthy(cond)) return rawArgs[1] ? evalSlice(rawArgs[1]) : true;
          return rawArgs[2] ? evalSlice(rawArgs[2]) : false;
        }
        if (fn === 'IFERROR') {
          const val = rawArgs[0] ? evalSlice(rawArgs[0]) : '';
          if (isErrorVal(val)) return rawArgs[1] ? evalSlice(rawArgs[1]) : '';
          return val;
        }
        if (fn === 'AND') {
          return rawArgs.every((a) => toTruthy(evalSlice(a)));
        }
        if (fn === 'OR') {
          return rawArgs.some((a) => toTruthy(evalSlice(a)));
        }
        if (fn === 'NOT') {
          return !toTruthy(rawArgs[0] ? evalSlice(rawArgs[0]) : false);
        }
        if (fn === 'ROUND' || fn === 'ROUNDUP' || fn === 'ROUNDDOWN') {
          const num = rawArgs[0] ? toNumber(evalSlice(rawArgs[0])) : 0;
          const digits = rawArgs[1] ? Math.round(toNumber(evalSlice(rawArgs[1]))) : 0;
          if (Number.isNaN(num) || Number.isNaN(digits)) return '#VALUE!';
          const f = Math.pow(10, digits);
          if (fn === 'ROUNDUP') return (num >= 0 ? Math.ceil(num * f) : Math.floor(num * f)) / f;
          if (fn === 'ROUNDDOWN') return (num >= 0 ? Math.floor(num * f) : Math.ceil(num * f)) / f;
          return Math.round(num * f) / f;
        }
        if (fn === 'INT') {
          const num = rawArgs[0] ? toNumber(evalSlice(rawArgs[0])) : 0;
          return Number.isNaN(num) ? '#VALUE!' : Math.floor(num);
        }
        if (fn === 'ABS') {
          const num = rawArgs[0] ? toNumber(evalSlice(rawArgs[0])) : 0;
          return Number.isNaN(num) ? '#VALUE!' : Math.abs(num);
        }
        if (fn === 'MOD') {
          const a = rawArgs[0] ? toNumber(evalSlice(rawArgs[0])) : 0;
          const b = rawArgs[1] ? toNumber(evalSlice(rawArgs[1])) : 0;
          if (Number.isNaN(a) || Number.isNaN(b) || b === 0) return '#DIV/0!';
          return a % b;
        }
        if (fn === 'LEN') {
          return String(rawArgs[0] ? evalSlice(rawArgs[0]) : '').length;
        }
        if (fn === 'LEFT') {
          const s = String(rawArgs[0] ? evalSlice(rawArgs[0]) : '');
          const n = rawArgs[1] ? Math.max(0, Math.floor(toNumber(evalSlice(rawArgs[1])))) : 1;
          return s.slice(0, n);
        }
        if (fn === 'RIGHT') {
          const s = String(rawArgs[0] ? evalSlice(rawArgs[0]) : '');
          const n = rawArgs[1] ? Math.max(0, Math.floor(toNumber(evalSlice(rawArgs[1])))) : 1;
          return n === 0 ? '' : s.slice(-n);
        }
        if (fn === 'UPPER') return String(rawArgs[0] ? evalSlice(rawArgs[0]) : '').toUpperCase();
        if (fn === 'LOWER') return String(rawArgs[0] ? evalSlice(rawArgs[0]) : '').toLowerCase();
        if (fn === 'TRIM') return String(rawArgs[0] ? evalSlice(rawArgs[0]) : '').trim();
        if (fn === 'CONCAT' || fn === 'CONCATENATE') {
          return rawArgs.flatMap((a) => evalRefValues(a)).map(String).join('');
        }
        if (fn === 'COUNTIF') {
          const vals = rawArgs[0] ? evalRefValues(rawArgs[0]) : [];
          const criteria = rawArgs[1] ? evalSlice(rawArgs[1]) : '';
          return vals.filter((v) => matchCriteria(v, criteria)).length;
        }
        if (fn === 'SUMIF') {
          const rangeVals = rawArgs[0] ? evalRefValues(rawArgs[0]) : [];
          const criteria = rawArgs[1] ? evalSlice(rawArgs[1]) : '';
          const sumVals = rawArgs[2] ? evalRefValues(rawArgs[2]) : rangeVals;
          let sum = 0;
          for (let i = 0; i < rangeVals.length; i++) {
            if (matchCriteria(rangeVals[i], criteria)) {
              const n = toNumber(sumVals[i] ?? 0);
              if (!Number.isNaN(n)) sum += n;
            }
          }
          return sum;
        }
        if (fn === 'VLOOKUP') {
          const needle = rawArgs[0] ? evalSlice(rawArgs[0]) : '';
          if (!rawArgs[1] || !isRangeTokens(rawArgs[1])) return '#VALUE!';
          const a = rawArgs[1][0] as { type: 'cell'; val: string };
          const b = rawArgs[1][2] as { type: 'cell'; val: string };
          const colIdx = rawArgs[2] ? Math.floor(toNumber(evalSlice(rawArgs[2]))) - 1 : 0;
          const matrix = expandRangeMatrix(a.val, b.val);
          if (colIdx < 0 || !matrix[0] || colIdx >= matrix[0].length) return '#REF!';
          for (const rowKeys of matrix) {
            const keyVal = evaluateSheetCell(rowKeys[0], cells, nextVisited);
            if (String(keyVal).trim().toLowerCase() === String(needle).trim().toLowerCase()) {
              return evaluateSheetCell(rowKeys[colIdx], cells, nextVisited);
            }
          }
          return '#N/A';
        }

        const flat: EvalValue[] = [];
        for (const a of rawArgs) {
          if (a.length === 0) continue;
          flat.push(...evalRefValues(a));
        }

        if (fn === 'COUNTA') {
          return flat.filter((v) => String(v).trim() !== '').length;
        }
        if (fn === 'COUNT') {
          return flat.filter((v) => {
            if (typeof v === 'number') return Number.isFinite(v);
            const s = String(v).trim();
            if (!s) return false;
            return !Number.isNaN(Number(s.replace(/[,¥￥%]/g, '')));
          }).length;
        }

        const nums = flat
          .filter((v) => !(typeof v === 'string' && v.trim() === ''))
          .map((v) => (typeof v === 'number' ? v : Number(String(v).replace(/[,¥￥%]/g, ''))))
          .filter((n) => Number.isFinite(n));

        if (fn === 'SUM') return nums.reduce((acc, n) => acc + n, 0);
        if (fn === 'AVERAGE' || fn === 'AVG') {
          if (nums.length === 0) return '#DIV/0!';
          return nums.reduce((acc, n) => acc + n, 0) / nums.length;
        }
        if (fn === 'MIN') return nums.length === 0 ? 0 : Math.min(...nums);
        if (fn === 'MAX') return nums.length === 0 ? 0 : Math.max(...nums);
        return '#NAME?';
      }
      return tk.val;
    }
    return '#ERROR!';
  };

  try {
    const result = parseComparison();
    if (typeof result === 'number' && !Number.isFinite(result)) return '#NUM!';
    return result;
  } catch {
    return '#ERROR!';
  }
}

export function formatSheetDisplayValue(
  raw: string,
  evaluated: EvalValue,
  format?: SheetCellFormat
): string {
  if (!raw && (evaluated === '' || evaluated === undefined)) return '';
  if (typeof evaluated === 'string' && isErrorVal(evaluated)) return evaluated;
  if (typeof evaluated === 'boolean') return evaluated ? 'TRUE' : 'FALSE';

  const fmt = format?.fmt;
  if (fmt === 'yen') {
    const n = typeof evaluated === 'number' ? evaluated : toNumber(evaluated);
    if (!Number.isNaN(n)) return `¥${Math.round(n).toLocaleString('ja-JP')}`;
  } else if (fmt === 'percent') {
    const n = typeof evaluated === 'number' ? evaluated : toNumber(evaluated);
    if (!Number.isNaN(n)) return `${(n * 100).toFixed(1).replace(/\.0$/, '')}%`;
  } else if (fmt === 'number2') {
    const n = typeof evaluated === 'number' ? evaluated : toNumber(evaluated);
    if (!Number.isNaN(n))
      return n.toLocaleString('ja-JP', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  } else if (fmt === 'number') {
    const n = typeof evaluated === 'number' ? evaluated : toNumber(evaluated);
    if (!Number.isNaN(n)) return n.toLocaleString('ja-JP', { maximumFractionDigits: 4 });
  } else if (fmt === 'date') {
    return String(evaluated);
  }

  if (typeof evaluated === 'number') {
    return Number.isInteger(evaluated)
      ? evaluated.toLocaleString('ja-JP')
      : String(Math.round(evaluated * 10000) / 10000);
  }
  return String(evaluated);
}

export function exportSheetToCsv(
  colCount: number,
  rowCount: number,
  cells: Record<string, string>
): string {
  const esc = (v: string) => {
    if (/[",\n\r]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
    return v;
  };
  let lastRow = -1;
  let lastCol = -1;
  for (let r = 0; r < rowCount; r++) {
    for (let c = 0; c < colCount; c++) {
      const k = cellKey(c, r);
      if ((cells[k] ?? '').trim() !== '') {
        if (r > lastRow) lastRow = r;
        if (c > lastCol) lastCol = c;
      }
    }
  }
  if (lastRow < 0 || lastCol < 0) return '';
  const lines: string[] = [];
  for (let r = 0; r <= lastRow; r++) {
    const rowVals: string[] = [];
    for (let c = 0; c <= lastCol; c++) {
      const k = cellKey(c, r);
      const raw = cells[k] ?? '';
      const val = raw.startsWith('=') ? String(evaluateSheetCell(k, cells)) : raw;
      rowVals.push(esc(val));
    }
    lines.push(rowVals.join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

export function parseCsvToCells(text: string): {
  cells: Record<string, string>;
  colCount: number;
  rowCount: number;
} {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur);
    rows.push(row);
  }
  const cells: Record<string, string> = {};
  let maxCols = 0;
  rows.forEach((rVals, r) => {
    if (r >= 250) return;
    rVals.forEach((val, c) => {
      if (c >= 40) return;
      if (val !== '') {
        cells[cellKey(c, r)] = val;
        if (c + 1 > maxCols) maxCols = c + 1;
      }
    });
  });
  return {
    cells,
    colCount: Math.max(14, maxCols + 2),
    rowCount: Math.max(35, Math.min(250, rows.length + 10)),
  };
}
