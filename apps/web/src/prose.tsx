import type { ReactNode } from 'react';

const Code = ({ title, children }: { title?: string; children: string }) => <code title={title} className="rounded bg-sunk px-1 py-px font-mono text-[0.9em] break-words">{children}</code>;
/** What an agent points to: a page of the web, or a file, which is shown with its line. Its words are not trusted, so the site is named. */
function Reference({ text }: { text: string }) {
  const [, name = text, to = ''] = /^\[(.+)\]\(<?(.+?)>?\)$/.exec(text) ?? [];
  const page = /^https?:/i.test(to) && URL.canParse(to) ? new URL(to) : null;
  if (page) return <><a href={page.href} target="_blank" rel="noreferrer" className="text-codex hover:underline">{name}</a>{!name.includes(page.host) && <span className="text-soft"> ({page.host})</span>}</>;
  const file = name.replaceAll('`', '');
  const line = /(?::|#L)(\d+)[\d:L-]*$/.exec(to)?.[1];
  return <Code title={to}>{line && !/:\d+$/.test(file) ? `${file}:${line}` : file}</Code>;
}
/** Bold text, code and references inside a line. Names in brackets may hold brackets themselves, as in `app/[id]/page.tsx`. */
const PARTS = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[(?:[^[\]\n]|\[[^[\]\n]*\])+\]\((?:<[^>\n]+>|[^()\s]+(?:\([^()\s]*\)[^()\s]*)*)\))/;
function inline(text: string): ReactNode[] {
  return text.split(PARTS).map((part, index) =>
    index % 2 === 0 ? part
      : part.startsWith('`') ? <Code key={index}>{part.slice(1, -1)}</Code>
        : part.startsWith('**') ? <strong key={index} className="font-semibold">{inline(part.slice(2, -2))}</strong>
          : <Reference key={index} text={part} />,
  );
}
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());

/** The words of an agent. It writes Markdown: the common parts of it are shown as meant, everything else as it stands, and nothing as HTML. */
export function Prose({ text }: { text: string }) {
  const lines = text.replaceAll('\r\n', '\n').trim().split('\n');
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    const from = i;
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(fence)) i++;
      blocks.push(<pre key={from} className="overflow-x-auto rounded-md bg-sunk px-3 py-2 font-mono text-[12.5px] leading-5">{lines.slice(from + 1, i).join('\n')}</pre>);
      i++;
    } else if (line.includes('|') && /^[\s|:-]+$/.test(lines[i + 1] ?? '') && lines[i + 1]!.includes('-')) {
      i += 2;
      while (lines[i]?.includes('|')) i++;
      blocks.push(
        <div key={from} className="overflow-x-auto">
          <table className="text-left">
            <thead><tr>{cells(line).map((cell, index) => <th key={index} className="border-b border-line py-1 pr-5 align-bottom font-semibold">{inline(cell)}</th>)}</tr></thead>
            <tbody>{lines.slice(from + 2, i).map((row, at) => <tr key={at}>{cells(row).map((cell, index) => <td key={index} className="border-b border-line py-1 pr-5 align-top">{inline(cell)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
    } else if (/^#{1,6} /.test(line)) {
      blocks.push(<h3 key={from} className="mt-1 font-semibold">{inline(line.replace(/^#+ /, ''))}</h3>);
      i++;
    } else if (/^\s*([-*+]|\d+[.)]) /.test(line)) {
      while (i < lines.length && /^\s*([-*+]|\d+[.)]) |^\s{2,}\S/.test(lines[i]!)) i++;
      blocks.push(
        <div key={from} className="grid gap-1">
          {lines.slice(from, i).map((item, at) => {
            const [, space = '', mark = '', rest = item] = /^(\s*)(?:([-*+]|\d+[.)]) )?(.*)$/.exec(item)!;
            return <p key={at} className="grid grid-cols-[1.4rem_minmax(0,1fr)]" style={{ marginLeft: `${Math.min(4, Math.floor(space.length / 2)) * 1.2}rem` }}><span className="text-soft tabular-nums">{/\d/.test(mark) ? mark : mark && '•'}</span><span className="break-words">{inline(rest)}</span></p>;
          })}
        </div>,
      );
    } else if (!line.trim()) i++;
    else {
      while (i < lines.length && lines[i]!.trim() && !/^(\s*([-*+]|\d+[.)]) |#{1,6} |\s*(`{3,}|~{3,}))/.test(lines[i]!)) i++;
      blocks.push(<p key={from} className="break-words whitespace-pre-wrap">{inline(lines.slice(from, i).join('\n'))}</p>);
    }
  }
  return <div className="grid min-w-0 gap-2.5">{blocks}</div>;
}
