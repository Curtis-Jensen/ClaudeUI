import { memo, useCallback, useRef, useState } from 'react'
import ReactMarkdown, { defaultUrlTransform, type UrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MarkdownImage, localImagePath } from './MarkdownImage'

const plugins = [remarkGfm]

// The default transform strips `file:`, `data:` and Windows drive paths
// (`C:` reads as a protocol). Keep them for images only; MarkdownImage decides
// what actually loads.
const urlTransform: UrlTransform = (url, key, node) => {
  if (node.tagName === 'img' && key === 'src') {
    if (/^data:image\//i.test(url) || localImagePath(url)) return url
  }
  return defaultUrlTransform(url)
}

// A fenced code block with a Copy button in its corner. The text is read from
// the rendered <pre> on click, so it copies exactly what is shown.
function CodeBlock({ children }: { children?: React.ReactNode }): React.JSX.Element {
  const preRef = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)

  const handleCopy = useCallback(() => {
    const text = preRef.current?.textContent?.replace(/\n$/, '') ?? ''
    navigator.clipboard.writeText(text).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }, [])

  return (
    <div className="relative group my-2">
      <pre
        ref={preRef}
        className="bg-bg-secondary border border-border rounded-md p-3 pr-14 overflow-x-auto text-[11px] font-mono leading-[1.6]"
      >
        {children}
      </pre>
      <button
        type="button"
        onClick={handleCopy}
        data-testid="CodeBlock-copy"
        className="absolute top-1.5 right-1.5 text-[10px] px-1.5 py-0.5 rounded bg-bg-hover/80 text-text-muted hover:text-text-primary hover:bg-bg-hover transition-colors cursor-pointer backdrop-blur-sm"
        title="Copy"
      >
        {copied ? 'Copied!' : 'Copy'}
      </button>
    </div>
  )
}

const components = {
  img: ({ src, alt }: { src?: string | Blob; alt?: string }) => (
    <MarkdownImage src={typeof src === 'string' ? src : undefined} alt={alt} />
  ),
  pre: ({ children }: { children?: React.ReactNode }) => <CodeBlock>{children}</CodeBlock>,
  code: ({ children, className }: { children?: React.ReactNode; className?: string }) => {
    if (!className) {
      return (
        <code className="bg-bg-tertiary px-1 py-px rounded text-[12px] font-mono text-accent">
          {children}
        </code>
      )
    }
    return <code className="text-text-primary">{children}</code>
  },
  a: ({ href, children }: { href?: string; children?: React.ReactNode }) => (
    <a href={href} className="text-accent hover:underline" target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
  p: ({ children }: { children?: React.ReactNode }) => <p className="mb-2 last:mb-0">{children}</p>,
  ul: ({ children }: { children?: React.ReactNode }) => (
    <ul className="list-disc pl-5 mb-2 space-y-0.5">{children}</ul>
  ),
  ol: ({ children }: { children?: React.ReactNode }) => (
    <ol className="list-decimal pl-5 mb-2 space-y-0.5">{children}</ol>
  ),
  li: ({ children }: { children?: React.ReactNode }) => <li>{children}</li>,
  h1: ({ children }: { children?: React.ReactNode }) => (
    <h1 className="text-[15px] font-semibold mb-2 mt-3 first:mt-0">{children}</h1>
  ),
  h2: ({ children }: { children?: React.ReactNode }) => (
    <h2 className="text-[14px] font-semibold mb-1.5 mt-2.5 first:mt-0">{children}</h2>
  ),
  h3: ({ children }: { children?: React.ReactNode }) => (
    <h3 className="text-[13px] font-semibold mb-1 mt-2 first:mt-0">{children}</h3>
  ),
  blockquote: ({ children }: { children?: React.ReactNode }) => (
    <blockquote className="border-l-2 border-border pl-3 my-2 text-text-secondary">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="border-border my-3" />,
  table: ({ children }: { children?: React.ReactNode }) => (
    <div className="overflow-x-auto my-2 rounded-md border border-border">
      <table className="w-full text-[12px]">{children}</table>
    </div>
  ),
  thead: ({ children }: { children?: React.ReactNode }) => (
    <thead className="bg-bg-secondary">{children}</thead>
  ),
  th: ({ children }: { children?: React.ReactNode }) => (
    <th className="border-b border-border px-3 py-1.5 text-left text-[11px] font-semibold text-text-secondary">
      {children}
    </th>
  ),
  td: ({ children }: { children?: React.ReactNode }) => (
    <td className="border-b border-border px-3 py-1.5">{children}</td>
  ),
  strong: ({ children }: { children?: React.ReactNode }) => (
    <strong className="font-semibold">{children}</strong>
  )
}

export const MarkdownRenderer = memo(function MarkdownRenderer({
  content
}: {
  content: string
}): React.JSX.Element {
  return (
    <div data-testid="MarkdownRenderer">
      <ReactMarkdown remarkPlugins={plugins} components={components} urlTransform={urlTransform}>
        {content}
      </ReactMarkdown>
    </div>
  )
})
