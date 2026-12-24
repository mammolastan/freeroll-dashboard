import type { Metadata } from 'next';
import PostCard from '@/components/blog/PostCard';
import { getPosts } from '@/lib/blog/posts';

// Made once, by the build: the posts are not on the server
export const dynamic = 'force-static';

export const metadata: Metadata = {
  metadataBase: new URL('https://openbarleague.com'),
  title: 'Blog',
  description: 'New features in Open Bar League, and how league owners, TDs and players can use them.',
  alternates: { canonical: '/blog/' },
};

export default function BlogPage() {
  const posts = getPosts();
  return (
    <main className="min-h-screen bg-[#0b1120] px-4 py-12 sm:py-16">
      <div className="mx-auto max-w-3xl">
        <h1 className="text-3xl font-bold text-slate-100 md:text-4xl">What&apos;s new</h1>
        <p className="mt-2 text-lg text-slate-400">New features in Open Bar League, and how to use them.</p>
        {posts.length === 0 ? (
          <p className="mt-10 text-slate-300">No posts yet.</p>
        ) : (
          <ul className="mt-10 space-y-6">
            {posts.map((post) => (
              <li key={post.slug}>
                <PostCard post={post} showImage />
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
