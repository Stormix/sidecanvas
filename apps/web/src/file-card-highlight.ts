/** A tiny regex highlighter for file card snippets: comments, strings, numbers and keywords. */

export type TokenKind = "plain" | "comment" | "string" | "number" | "keyword";
export type Token = { kind: TokenKind; text: string };

type Grammar = {
  line?: string[];
  block?: [string, string][];
  strings: string[];
  keywords: Set<string>;
};

const words = (list: string) => new Set(list.split(" "));

const C_LIKE = {
  line: ["//"],
  block: [["/*", "*/"]] as [string, string][],
};

const GRAMMARS = new Map<string, Grammar>(
  Object.entries({
    ts: {
      ...C_LIKE,
      strings: ['"', "'", "`"],
      keywords: words(
        "abstract as async await break case catch class const continue debugger declare default delete do else enum export extends false finally for from function if implements import in instanceof interface keyof let new null of override private protected public readonly return satisfies static super switch this throw true try type typeof undefined var void while yield",
      ),
    },
    js: {
      ...C_LIKE,
      strings: ['"', "'", "`"],
      keywords: words(
        "async await break case catch class const continue default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield",
      ),
    },
    json: { strings: ['"'], keywords: words("true false null") },
    py: {
      line: ["#"],
      strings: ['"', "'"],
      keywords: words(
        "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return self True try while with yield",
      ),
    },
    rb: {
      line: ["#"],
      strings: ['"', "'"],
      keywords: words(
        "alias and begin break case class def do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield",
      ),
    },
    go: {
      ...C_LIKE,
      strings: ['"', "'", "`"],
      keywords: words(
        "break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var",
      ),
    },
    rust: {
      ...C_LIKE,
      strings: ['"'],
      keywords: words(
        "as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while",
      ),
    },
    java: {
      ...C_LIKE,
      strings: ['"', "'"],
      keywords: words(
        "abstract boolean break case catch class const continue default do double else enum extends false final finally float for fun if implements import int interface long namespace new null override package private protected public return static string super switch this throw true try val var void while",
      ),
    },
    c: {
      ...C_LIKE,
      line: ["//", "#"],
      strings: ['"', "'"],
      keywords: words(
        "auto bool break case char class const constexpr continue default delete do double else enum extern false float for if inline int long namespace new nullptr private protected public return short signed sizeof static struct switch template this true typedef union unsigned using virtual void volatile while",
      ),
    },
    swift: {
      ...C_LIKE,
      strings: ['"'],
      keywords: words(
        "as break case class continue default defer do else enum extension false for func guard if import in init let nil private protocol public return self static struct switch throw true try var where while",
      ),
    },
    css: {
      block: [["/*", "*/"]],
      strings: ['"', "'"],
      keywords: words("important inherit initial none auto"),
    },
    html: {
      block: [["<!--", "-->"]],
      strings: ['"', "'"],
      keywords: new Set(),
    },
    sh: {
      line: ["#"],
      strings: ['"', "'"],
      keywords: words(
        "case do done elif else esac export fi for function if in local return then until while",
      ),
    },
    yaml: {
      line: ["#"],
      strings: ['"', "'"],
      keywords: words("true false null"),
    },
    toml: { line: ["#"], strings: ['"', "'"], keywords: words("true false") },
    sql: {
      line: ["--"],
      block: [["/*", "*/"]],
      strings: ["'", '"'],
      keywords: words(
        "select from where and or not insert into values update set delete create table index join left right inner outer on group by order limit as null primary key SELECT FROM WHERE AND OR NOT INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE INDEX JOIN LEFT RIGHT INNER OUTER ON GROUP BY ORDER LIMIT AS NULL PRIMARY KEY",
      ),
    },
    lua: {
      line: ["--"],
      strings: ['"', "'"],
      keywords: words(
        "and break do else elseif end false for function if in local nil not or repeat return then true until while",
      ),
    },
  } satisfies Record<string, Grammar>),
);

const NUMBER = /^(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)/;
const WORD = /^[A-Za-z_$][\w$]*/;

/**
 * Splits code into lines of tokens. Block comments and template strings may span lines; the
 * state carries over. Unknown languages come back as plain text.
 */
export function highlight(code: string, lang: string): Token[][] {
  const lines = code.split("\n");
  const grammar = GRAMMARS.get(lang);
  if (!grammar) return lines.map((text) => [{ kind: "plain", text }]);
  const result: Token[][] = [];
  let open: { kind: "comment" | "string"; close: string } | null = null;
  for (const line of lines) {
    const tokens: Token[] = [];
    const push = (kind: TokenKind, text: string) => {
      if (!text) return;
      const last = tokens.at(-1);
      if (last && last.kind === kind) last.text += text;
      else tokens.push({ kind, text });
    };
    let i = 0;
    while (i < line.length) {
      if (open) {
        const end = findClose(line, i, open.close, open.kind === "string");
        if (end === -1) {
          push(open.kind, line.slice(i));
          i = line.length;
        } else {
          push(open.kind, line.slice(i, end));
          i = end;
          open = null;
        }
        continue;
      }
      const rest = line.slice(i);
      const lineComment = grammar.line?.find((m) => rest.startsWith(m));
      if (lineComment) {
        push("comment", rest);
        break;
      }
      const block = grammar.block?.find(([start]) => rest.startsWith(start));
      if (block) {
        push("comment", block[0]);
        i += block[0].length;
        open = { kind: "comment", close: block[1] };
        continue;
      }
      const quote = grammar.strings.find((q) => rest.startsWith(q));
      if (quote) {
        push("string", quote);
        i += quote.length;
        open = { kind: "string", close: quote };
        continue;
      }
      const previous = line[i - 1];
      const startsWord = previous === undefined || !/[\w$]/.test(previous);
      const number = startsWord ? NUMBER.exec(rest) : null;
      if (number) {
        push("number", number[0]);
        i += number[0].length;
        continue;
      }
      const word = startsWord ? WORD.exec(rest) : null;
      if (word) {
        push(grammar.keywords.has(word[0]) ? "keyword" : "plain", word[0]);
        i += word[0].length;
        continue;
      }
      push("plain", line[i] ?? "");
      i++;
    }
    // Plain quotes end with their line; template strings and block comments carry on.
    if (open?.kind === "string" && open.close !== "`") open = null;
    result.push(tokens.length > 0 ? tokens : [{ kind: "plain", text: "" }]);
  }
  return result;
}

/** Index just past `close` at or after `from`, skipping backslash escapes in strings; -1 if absent. */
function findClose(
  line: string,
  from: number,
  close: string,
  escapes: boolean,
): number {
  for (let i = from; i < line.length; i++) {
    if (escapes && line[i] === "\\") {
      i++;
      continue;
    }
    if (line.startsWith(close, i)) return i + close.length;
  }
  return -1;
}
