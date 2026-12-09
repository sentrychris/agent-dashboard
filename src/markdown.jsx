import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';

const remarkPlugins = [remarkGfm, remarkBreaks];

const blocks = {
  a({ href, children }) {
    return /^https?:\/\//i.test(href ?? '')
      ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
      : children;
  },
  img({ alt }) {
    // Log content can reference remote resources; viewing it should not load them.
    return <span className="markdown-image">{alt || 'Image'}</span>;
  },
  table({ children }) {
    return <div className="markdown-table" role="region" aria-label="Markdown table" tabIndex={0}>
      <table>{children}</table>
    </div>;
  },
};

const inlineTags = ['strong', 'em', 'del', 'code', 'br', 'img'];
const inline = { br: () => ' ', img: ({ alt }) => alt || '' };

export const Markdown = memo(function Markdown({ text }) {
  return <div className="markdown">
    <ReactMarkdown remarkPlugins={remarkPlugins} components={blocks}>{text}</ReactMarkdown>
  </div>;
});

export const MarkdownPreview = memo(function MarkdownPreview({ text, className }) {
  const preview = text.length > 4096 ? `${text.slice(0, 4096)}…` : text;
  return <span className={className}>
    <ReactMarkdown remarkPlugins={remarkPlugins} allowedElements={inlineTags} components={inline} unwrapDisallowed>
      {preview}
    </ReactMarkdown>
  </span>;
});
