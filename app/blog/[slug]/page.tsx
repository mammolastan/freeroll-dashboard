import path from 'node:path';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import sharp from 'sharp';
import PostBody, { ImageSizes } from '@/components/blog/PostBody';
import { getPosts, postLine } from '@/lib/blog/posts';

// Made once, by the build: the posts are not on the server. Any other address is a 404
export const dynamic = 'force-static';
export const dynamicParams = false;

interface PageProps {
  params: Promise<{ slug: string }>;
}

export const generateStaticParams = () => getPosts().map(({ slug }) => ({ slug }));

const findPost = async (params: PageProps['params']) => {
  const { slug } = await params;
  return getPosts().find((post) => post.slug === slug) ?? notFound();
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug, title, summary, image } = await findPost(params);
  const url = `/blog/${slug}/`;
  return {
    metadataBase: new URL('https://openbarleague.com'),
    title,
    description: summary,
    alternates: { canonical: url },
    openGraph: { type: 'article', siteName: 'Open Bar League', title, description: summary, url, images: image ? [image] : [] },
    twitter: { card: image ? 'summary_large_image' : 'summary' },
  };
}

/** Screenshots are taken at double size, so each picture is shown at half its width, or smaller if that is too tall. */
async function imageSizes(markdown: string): Promise<ImageSizes> {
  const files = [...markdown.matchAll(/!\[[^\]]*\]\((\/images\/[^)\s]+)\)/g)].map((match) => match[1]);
  const sizes = files.map(async (file) => {
    const { width, height } = await sharp(path.join(process.cwd(), 'public', file)).metadata();
    return [file, { width: Math.round(width! / 2), height: Math.round(height! / 2) }] as const;
  });
  return Object.fromEntries(await Promise.all(sizes));
}

export default async function PostPage({ params }: PageProps) {
  const post = await findPost(params);
  return (
    <main className="min-h-screen bg-[#0b1120] px-4 py-10 sm:py-14">
      <article className="mx-auto max-w-3xl">
        <Link href="/blog/" className="inline-flex min-h-11 items-center gap-1 text-sm text-slate-400 hover:text-slate-100">
          <ArrowLeft size={14} aria-hidden />
          All posts
        </Link>
        <h1 className="mt-4 text-3xl font-bold text-slate-100 md:text-4xl">{post.title}</h1>
        <p className="mb-8 mt-2 text-slate-400">
          {post.isDraft && <span className="mr-2 font-semibold text-amber-300">Draft</span>}
          {postLine(post)}
        </p>
        <PostBody markdown={post.body} sizes={await imageSizes(post.body)} />
      </article>
    </main>
  );
}
