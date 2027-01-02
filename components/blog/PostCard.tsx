import Link from 'next/link';
import { Post, postLine } from '@/lib/blog/posts';

/** One post in a list. The whole card is the link. */
export default function PostCard({ post, showImage = false }: { post: Post; showImage?: boolean }) {
  return (
    <Link
      href={`/blog/${post.slug}/`}
      className="group flex h-full flex-col overflow-hidden rounded-[14px] border border-slate-700 bg-gray-900 transition-colors hover:border-indigo-400 focus-visible:border-indigo-400 focus-visible:outline-none sm:flex-row"
    >
      {showImage && post.image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={post.image}
          alt=""
          className="h-44 w-full shrink-0 border-b border-slate-700 object-cover object-left-top sm:h-auto sm:max-h-56 sm:w-64 sm:border-b-0 sm:border-r"
        />
      )}
      <div className="p-6">
        <p className="text-sm text-slate-400">
          {post.isDraft && <span className="mr-2 font-semibold text-amber-300">Draft</span>}
          {postLine(post)}
        </p>
        <h3 className="mt-1 text-xl font-bold text-slate-100 group-hover:text-indigo-400">{post.title}</h3>
        <p className="mt-2 text-slate-300">{post.summary}</p>
      </div>
    </Link>
  );
}
