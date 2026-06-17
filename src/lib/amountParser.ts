const UNIT_ALIASES: Record<string, number> = {
  k: 1_000,
  ngan: 1_000,
  nghin: 1_000,
  tr: 1_000_000,
  trieu: 1_000_000,
  m: 1_000_000,
};

type Token =
  | { type: 'number'; value: number }
  | { type: 'operator'; value: '+' | '-' | '*' | '/' }
  | { type: 'paren'; value: '(' | ')' };

const normalizeAmountText = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/đ|₫/g, '')
  .replace(/\s+/g, ' ')
  .trim();

const isOperator = (value: string): value is '+' | '-' | '*' | '/' => ['+', '-', '*', '/'].includes(value);

const parsePlainNumber = (value: string) => {
  const raw = value.trim();
  if (!raw || !/\d/.test(raw)) return 0;

  const separators = raw.match(/[.,]/g) || [];
  if (separators.length === 0) return Number(raw.replace(/\D/g, ''));

  const lastSeparatorIndex = Math.max(raw.lastIndexOf('.'), raw.lastIndexOf(','));
  const decimals = raw.slice(lastSeparatorIndex + 1);
  const looksLikeThousands = separators.length > 1 || decimals.length === 3;

  if (looksLikeThousands) return Number(raw.replace(/[.,\s]/g, ''));
  return Number(raw.replace(',', '.'));
};

export function parseSmartAmountLiteral(input: string) {
  const value = normalizeAmountText(input);
  if (!value || /[+\-*/()]/.test(value)) return 0;

  const compact = value.replace(/\s+/g, '');
  const compoundMillion = compact.match(/^(\d+)(tr|trieu|m)(\d+)$/);
  if (compoundMillion) {
    const whole = Number(compoundMillion[1]);
    const fractional = Number(`0.${compoundMillion[3]}`);
    return Math.round((whole + fractional) * 1_000_000);
  }

  const unitMatch = value.match(/^([\d.,]+)\s*(k|ngan|nghin|tr|trieu|m)$/);
  if (unitMatch) {
    const parsed = parsePlainNumber(unitMatch[1]);
    const multiplier = UNIT_ALIASES[unitMatch[2]] || 1;
    return Math.round(parsed * multiplier);
  }

  const numberOnly = value.match(/^[\d.,]+$/);
  if (numberOnly) {
    const parsed = parsePlainNumber(value);
    return Number.isFinite(parsed) ? Math.round(parsed) : 0;
  }

  return 0;
}

const readAmountToken = (input: string, startIndex: number) => {
  let index = startIndex;
  while (index < input.length && /[\d.,]/.test(input[index])) index += 1;

  while (index < input.length && /\s/.test(input[index])) index += 1;

  const unitStart = index;
  while (index < input.length && /[a-z]/i.test(input[index])) index += 1;
  const unit = input.slice(unitStart, index).toLowerCase();

  if (['tr', 'trieu', 'm'].includes(unit)) {
    while (index < input.length && /\d/.test(input[index])) index += 1;
  }

  return {
    raw: input.slice(startIndex, index).trim(),
    endIndex: index,
  };
};

const tokenizeExpression = (input: string): Token[] | null => {
  const normalized = normalizeAmountText(input);
  const tokens: Token[] = [];
  let index = 0;

  while (index < normalized.length) {
    const char = normalized[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }

    if (isOperator(char)) {
      const previous = tokens[tokens.length - 1];
      if (char === '-' && (!previous || previous.type === 'operator' || (previous.type === 'paren' && previous.value === '('))) {
        tokens.push({ type: 'number', value: 0 });
      }
      tokens.push({ type: 'operator', value: char });
      index += 1;
      continue;
    }

    if (char === '(' || char === ')') {
      tokens.push({ type: 'paren', value: char });
      index += 1;
      continue;
    }

    if (/\d/.test(char)) {
      const amount = readAmountToken(normalized, index);
      const parsed = parseSmartAmountLiteral(amount.raw);
      if (!Number.isFinite(parsed) || parsed <= 0) return null;
      tokens.push({ type: 'number', value: parsed });
      index = amount.endIndex;
      continue;
    }

    return null;
  }

  return tokens.length > 0 ? tokens : null;
};

const precedence = (operator: string) => operator === '+' || operator === '-' ? 1 : 2;

const toRpn = (tokens: Token[]) => {
  const output: Token[] = [];
  const operators: Token[] = [];

  for (const token of tokens) {
    if (token.type === 'number') {
      output.push(token);
    } else if (token.type === 'operator') {
      while (operators.length > 0) {
        const top = operators[operators.length - 1];
        if (top.type !== 'operator' || precedence(top.value) < precedence(token.value)) break;
        output.push(operators.pop() as Token);
      }
      operators.push(token);
    } else if (token.value === '(') {
      operators.push(token);
    } else {
      let foundOpen = false;
      while (operators.length > 0) {
        const top = operators.pop() as Token;
        if (top.type === 'paren' && top.value === '(') {
          foundOpen = true;
          break;
        }
        output.push(top);
      }
      if (!foundOpen) return null;
    }
  }

  while (operators.length > 0) {
    const token = operators.pop() as Token;
    if (token.type === 'paren') return null;
    output.push(token);
  }

  return output;
};

const evaluateRpn = (tokens: Token[]) => {
  const stack: number[] = [];

  for (const token of tokens) {
    if (token.type === 'number') {
      stack.push(token.value);
      continue;
    }

    if (token.type !== 'operator' || stack.length < 2) return 0;
    const right = stack.pop() as number;
    const left = stack.pop() as number;
    if (token.value === '+') stack.push(left + right);
    if (token.value === '-') stack.push(left - right);
    if (token.value === '*') stack.push(left * right);
    if (token.value === '/') {
      if (right === 0) return 0;
      stack.push(left / right);
    }
  }

  return stack.length === 1 && Number.isFinite(stack[0]) ? Math.round(stack[0]) : 0;
};

export function evaluateAmountExpression(input: string) {
  const tokens = tokenizeExpression(input);
  if (!tokens) return 0;
  const rpn = toRpn(tokens);
  if (!rpn) return 0;
  return Math.max(0, evaluateRpn(rpn));
}

export function parseSmartAmount(input: string) {
  if (!input) return 0;
  const normalized = normalizeAmountText(input);
  if (!normalized) return 0;

  if (/[+\-*/()]/.test(normalized)) {
    const evaluated = evaluateAmountExpression(normalized);
    if (evaluated > 0) return evaluated;
  }

  return parseSmartAmountLiteral(normalized);
}

export function containsAmountExpression(input: string) {
  return /[+\-*/()]/.test(normalizeAmountText(input));
}
