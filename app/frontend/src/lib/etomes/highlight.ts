export interface Token {
  text: string;
  cls?: string;
}

const PATTERN =
  /(\/\/.*$|\/\*.*?\*\/|<!--.*?-->)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(import|from|export|default|const|let|var|function|return|if|else|for|while|type|interface|extends|implements|new|class|async|await|try|catch|finally|switch|case|break|continue|true|false|null|undefined|as|of|in|typeof|void)\b|(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|rem|em|%|ms|s|vh|vw)?\b)|(<\/?[A-Za-z][\w.-]*|\/?>)/g;

const CLASSES = ['tok-com', 'tok-str', 'tok-kw', 'tok-num', 'tok-tag'];

/** Lightweight, dependency-free single-line syntax colouring. */
export function highlightLine(line: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PATTERN.exec(line)) !== null) {
    if (match[0] === '') {
      PATTERN.lastIndex += 1;
      continue;
    }
    if (match.index > last) tokens.push({ text: line.slice(last, match.index) });
    const group = match.slice(1).findIndex((g) => g !== undefined);
    tokens.push({ text: match[0], cls: CLASSES[group] });
    last = match.index + match[0].length;
  }
  if (last < line.length) tokens.push({ text: line.slice(last) });
  return tokens;
}
