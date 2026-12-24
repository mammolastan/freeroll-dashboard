import { Children } from 'react';
import Link from 'next/link';
import ReactMarkdown from 'react-markdown';

export type ImageSizes = Record<string, { width: number; height: number }>;

/** A post's text. `sizes` keeps the page from jumping while pictures load. */
export default function PostBody({ markdown, sizes }: { markdown: string; sizes: ImageSizes }) {
  return (
    <div className="prose prose-invert max-w-none break-words text-slate-300 prose-headings:text-slate-100 prose-strong:text-slate-100 prose-a:text-indigo-400 prose-li:marker:text-indigo-400">
      <ReactMarkdown
        components={{
          a: ({ href, children }) =>
            href?.startsWith('/') ? (
              <Link href={href}>{children}</Link>
            ) : (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            ),
          // A picture, with the italic line under it as its caption
          p: ({ node, children }) => {
            const first = node?.children[0];
            if (first?.type !== 'element' || first.tagName !== 'img') return <p>{children}</p>;
            const [picture, ...caption] = Children.toArray(children).filter((child) => child !== '\n');
            return (
              <figure>
                {picture}
                {caption.length > 0 && <figcaption className="text-center text-slate-400 [&_em]:not-italic">{caption}</figcaption>}
              </figure>
            );
          },
          img: ({ src, alt }) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={src}
              alt={alt ?? ''}
              {...(typeof src === 'string' ? sizes[src] : undefined)}
              loading="lazy"
              className="mx-auto h-auto max-w-full rounded-[10px] border border-slate-700"
            />
          ),
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
