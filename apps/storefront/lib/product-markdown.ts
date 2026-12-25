import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: false, linkify: false });
markdown.validateLink = (url) => {
  const normalized = url.trim().toLowerCase();
  if (normalized.startsWith('//')) return false;
  return /^(?:https?:|mailto:|\/|#|[^:]+$)/.test(normalized);
};

export function renderProductMarkdown(description: string): string {
  return markdown.render(description);
}
