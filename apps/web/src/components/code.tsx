import { type CodeLine, useHighlight } from '../lib/highlight';

export function Line({ text, line }: { text: string; line: CodeLine | undefined }) {
  // Files from Windows end their lines with a character that is not part of the code.
  if (line?.text !== text.replace(/\r$/, '')) return text;
  return line.spans.map(({ text, style }, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a line never move.
    <span key={i} className="hl" style={style}>
      {text}
    </span>
  ));
}
// `name` is a language or a file name.
export function Code({ text, name }: { text: string; name: string }) {
  const lines = useHighlight(text, name);
  if (!lines.length) return text;
  return text.split('\n').map((line, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: lines are only added at the end.
    <span key={i}>
      {i > 0 && '\n'}
      <Line text={line} line={lines[i]} />
    </span>
  ));
}
