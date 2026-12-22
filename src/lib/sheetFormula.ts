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

type EvalValue = number | string | boolean;

function toNumber(v: EvalValue): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const trimmed = String(v).replace(/[,¥￥%\s]/g, '');
  if (!trimmed) return 0;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : NaN;
}

function expandRange(aKey: string, bKey: string): string[] {
  const a = parseCellKey(aKey);
  const b = parseCellKey(bKey);
  if (!a || !b) return [];
  const c0 = Math.min(a.col, b.col);
  const c1 = Math.max(a.col, b.col);
  const r0 = Math.min(a.row, b.row);
  const r1 = Math.max(a.row, b.row);
  const keys: string[] = [];
  const maxCells = 2000;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      keys.push(cellKey(c, r));
      if (keys.length >= maxCells) return keys;
    }
  }
  return keys;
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
    // Unsupported char -> skip safely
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

  const evalRefValues = (argTokens: Token[]): EvalValue[] => {
    if (
      argTokens.length === 3 &&
      argTokens[0].type === 'cell' &&
      argTokens[1].type === 'colon' &&
      argTokens[2].type === 'cell'
    ) {
      const keys = expandRange(argTokens[0].val, argTokens[2].val);
      return keys.map((k) => evaluateSheetCell(k, cells, nextVisited));
    }
    return [evalSlice(argTokens)];
  };

  const evalSlice = (slice: Token[]): EvalValue => {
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

  const parseComparison = (): EvalValue => {
    let left = parseConcat();
    while (peek()?.type === 'op' && ['=', '<>', '<', '<=', '>', '>='].includes((peek() as { type: 'op'; val: string }).val)) {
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
    while (peek()?.type === 'op' && ((peek() as { type: 'op'; val: string }).val === '+' || (peek() as { type: 'op'; val: string }).val === '-')) {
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
    while (peek()?.type === 'op' && ((peek() as { type: 'op'; val: string }).val === '*' || (peek() as { type: 'op'; val: string }).val === '/')) {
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
        if (fn === 'IF') {
          const cond = rawArgs[0] ? evalSlice(rawArgs[0]) : false;
          const truthy =
            typeof cond === 'boolean'
              ? cond
              : typeof cond === 'number'
                ? cond !== 0
                : String(cond).trim() !== '' && String(cond).toUpperCase() !== 'FALSE';
          if (truthy) return rawArgs[1] ? evalSlice(rawArgs[1]) : true;
          return rawArgs[2] ? evalSlice(rawArgs[2]) : false;
        }
        if (fn === 'ROUND') {
          const num = rawArgs[0] ? toNumber(evalSlice(rawArgs[0])) : 0;
          const digits = rawArgs[1] ? Math.round(toNumber(evalSlice(rawArgs[1]))) : 0;
          if (Number.isNaN(num) || Number.isNaN(digits)) return '#VALUE!';
          const factor = Math.pow(10, digits);
          return Math.round(num * factor) / factor;
        }
        if (fn === 'ABS') {
          const num = rawArgs[0] ? toNumber(evalSlice(rawArgs[0])) : 0;
          return Number.isNaN(num) ? '#VALUE!' : Math.abs(num);
        }

        const flat: EvalValue[] = [];
        for (const a of rawArgs) {
          if (a.length === 0) continue;
          flat.push(...evalRefValues(a));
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

        if (fn === 'SUM') {
          return nums.reduce((acc, n) => acc + n, 0);
        }
        if (fn === 'AVERAGE' || fn === 'AVG') {
          if (nums.length === 0) return '#DIV/0!';
          return nums.reduce((acc, n) => acc + n, 0) / nums.length;
        }
        if (fn === 'MIN') {
          return nums.length === 0 ? 0 : Math.min(...nums);
        }
        if (fn === 'MAX') {
          return nums.length === 0 ? 0 : Math.max(...nums);
        }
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
  if (typeof evaluated === 'string' && evaluated.startsWith('#')) return evaluated;
  if (typeof evaluated === 'boolean') return evaluated ? 'TRUE' : 'FALSE';

  const fmt = format?.fmt;
  if (fmt === 'yen') {
    const n = typeof evaluated === 'number' ? evaluated : toNumber(evaluated);
    if (!Number.isNaN(n)) return `¥${Math.round(n).toLocaleString('ja-JP')}`;
  } else if (fmt === 'percent') {
    const n = typeof evaluated === 'number' ? evaluated : toNumber(evaluated);
    if (!Number.isNaN(n)) return `${(n * 100).toFixed(1).replace(/\.0$/, '')}%`;
  } else if (fmt === 'number') {
    const n = typeof evaluated === 'number' ? evaluated : toNumber(evaluated);
    if (!Number.isNaN(n)) return n.toLocaleString('ja-JP', { maximumFractionDigits: 4 });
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
