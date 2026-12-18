import { useMemo, type ReactElement } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

/** Render trusted-ish markdown (agent text) after DOMPurify sanitisation. */
export function Markdown({ text, className }: { text: string; className?: string }): ReactElement {
  const html = useMemo(() => {
    try {
      const raw = marked.parse(text ?? '', { async: false, gfm: true, breaks: true }) as string;
      return DOMPurify.sanitize(raw, { USE_PROFILES: { html: true } });
    } catch {
      return '';
    }
  }, [text]);
  return (
    <div
      className={`tt-markdown${className ? ` ${className}` : ''}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
