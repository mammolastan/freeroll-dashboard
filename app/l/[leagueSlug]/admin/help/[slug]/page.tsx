// app/l/[leagueSlug]/admin/help/[slug]/page.tsx

import Link from "next/link";
import { notFound } from "next/navigation";
import ReactMarkdown from "react-markdown";
import { ArrowLeft } from "lucide-react";
import { getHelpGuide, renderGuideBody } from "@/lib/help/guides";

interface PageProps {
  params: Promise<{ leagueSlug: string; slug: string }>;
}

export default async function HelpGuidePage({ params }: PageProps) {
  const { leagueSlug, slug } = await params;
  const guide = getHelpGuide(slug);
  if (!guide) notFound();

  const adminBase = `/l/${leagueSlug}/admin`;
  const body = renderGuideBody(guide, adminBase);

  return (
    <div className="max-w-3xl">
      <Link
        href={`${adminBase}/help`}
        className="inline-flex items-center gap-1 text-sm text-white/50 hover:text-white mb-4"
      >
        <ArrowLeft size={14} />
        Help & Training
      </Link>

      <h2 className="text-2xl font-bold text-white mb-1">{guide.title}</h2>
      <p className="text-white/40 text-sm mb-6">
        {guide.category} · Updated {guide.updated}
      </p>

      {guide.driveVideoId && (
        <div className="mb-8">
          <div className="relative w-full overflow-hidden rounded-xl border border-white/10 bg-black aspect-video">
            <iframe
              src={`https://drive.google.com/file/d/${guide.driveVideoId}/preview`}
              title={`${guide.title} (video)`}
              allow="autoplay; fullscreen"
              allowFullScreen
              className="absolute inset-0 w-full h-full"
            />
          </div>
          <p className="text-white/40 text-xs mt-2">
            Watch the demo above, or follow the steps below.
          </p>
        </div>
      )}

      <article className="prose prose-invert max-w-none prose-headings:text-white prose-a:text-cyan-400 prose-img:rounded-lg prose-img:border prose-img:border-white/10">
        <ReactMarkdown
          components={{
            a: ({ href, children }) =>
              href?.startsWith("/") ? (
                <Link href={href}>{children}</Link>
              ) : (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {children}
                </a>
              ),
          }}
        >
          {body}
        </ReactMarkdown>
      </article>
    </div>
  );
}
