import Link from 'next/link';
import PostCard from '@/components/blog/PostCard';
import type { Post } from '@/lib/blog/posts';

export default function LatestPostsSection({ posts }: { posts: Post[] }) {
  return (
    <section className="px-4 py-12">
      <div className="mx-auto max-w-4xl">
        <h2 className="mb-8 text-center text-2xl font-semibold text-white">What&apos;s new</h2>
        <ul className="space-y-4">
          {posts.map((post) => (
            <li key={post.slug}>
              <PostCard post={post} />
            </li>
          ))}
        </ul>
        <p className="mt-6 text-center">
          <Link href="/blog/" className="text-indigo-400 underline hover:text-indigo-300">
            See all posts
          </Link>
        </p>
      </div>
    </section>
  );
}
