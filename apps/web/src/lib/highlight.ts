/**
 * Tiny line-oriented highlighter for the read-only source pane:
 * TypeScript / TSX / JavaScript, Markdown headings, and plain text for the rest.
 */

export type Tok = { t: string; c?: string };

const KW = new Set(
  "import export from const let var function return if else for of in while async await new type interface extends implements class throw try catch finally true false null undefined void typeof as default switch case break continue".split(
    " ",
  ),
);
const TYPES = new Set("string number boolean Date Promise Set Map Record Omit Partial Error".split(" "));

export function highlightLines(src: string, lang: string): Tok[][] {
  const lines = src.replace(/\n$/, "").split("\n");
  if (lang === "markdown") {
    return lines.map((l) => (/^#{1,6}\s/.test(l) ? [{ t: l, c: "tok-md-h" }] : [{ t: l }]));
  }
  if (!["typescript", "tsx", "javascript", "json"].includes(lang)) return lines.map((l) => [{ t: l }]);

  let inBlock = false;
  return lines.map((line) => {
    const out: Tok[] = [];
    let i = 0;
    const push = (t: string, c?: string) => {
      if (!t) return;
      const last = out[out.length - 1];
      if (last && last.c === c) last.t += t;
      else out.push({ t, c });
    };
    while (i < line.length) {
      if (inBlock) {
        const end = line.indexOf("*/", i);
        if (end === -1) {
          push(line.slice(i), "tok-com");
          i = line.length;
        } else {
          push(line.slice(i, end + 2), "tok-com");
          i = end + 2;
          inBlock = false;
        }
        continue;
      }
      const rest = line.slice(i);
      if (rest.startsWith("//")) {
        push(rest, "tok-com");
        break;
      }
      if (rest.startsWith("/*")) {
        inBlock = true;
        continue;
      }
      const ch = line[i];
      if (ch === '"' || ch === "'" || ch === "`") {
        let j = i + 1;
        while (j < line.length && line[j] !== ch) j += line[j] === "\\" ? 2 : 1;
        push(line.slice(i, j + 1), "tok-str");
        i = j + 1;
        continue;
      }
      const num = rest.match(/^\d[\d_.]*/);
      if (num && !/[\w$]/.test(line[i - 1] ?? "")) {
        push(num[0], "tok-num");
        i += num[0].length;
        continue;
      }
      const word = rest.match(/^[A-Za-z_$][\w$]*/);
      if (word) {
        const w = word[0];
        const after = line.slice(i + w.length);
        if (KW.has(w)) push(w, "tok-kw");
        else if (TYPES.has(w) || /^[A-Z]/.test(w)) push(w, "tok-type");
        else if (/^\s*\(/.test(after)) push(w, "tok-fn");
        else push(w);
        i += w.length;
        continue;
      }
      push(ch);
      i++;
    }
    return out;
  });
}
