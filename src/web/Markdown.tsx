import type { ReactNode } from 'react';

/** A small Markdown view. It builds elements, never HTML, so model text cannot inject anything. */
export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r/g, '').split('\n');
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((p, i) =>
    p.startsWith('**') && p.endsWith('**') && p.length > 4 ? <b key={i}>{p.slice(2, -2)}</b>
      : p.startsWith('`') && p.endsWith('`') && p.length > 2 ? <code key={i}>{p.slice(1, -1)}</code> : p);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) {
      const code: string[] = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      blocks.push(<pre key={i}>{code.join('\n')}</pre>);
    } else if (/^#{1,6} /.test(line)) blocks.push(<h4 key={i}>{inline(line.replace(/^#+ /, ''))}</h4>);
    else if (/^\s*([-*]|\d+\.) /.test(line)) blocks.push(<div className="li" key={i}>{inline(line.replace(/^\s*([-*]|\d+\.) /, ''))}</div>);
    else if (line.trim()) blocks.push(<p key={i}>{inline(line)}</p>);
  }
  return <div className="md">{blocks}</div>;
}
