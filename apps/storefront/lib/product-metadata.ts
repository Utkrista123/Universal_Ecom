export function plainTextDescription(description: string): string {
  return description
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~`-]/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

export function productMetadata(product: {
  title: string;
  description: string;
  seoTitle: string | null;
  seoDescription: string | null;
}): { title: string; description: string } {
  return {
    title: product.seoTitle ?? product.title,
    description: product.seoDescription ?? plainTextDescription(product.description),
  };
}
