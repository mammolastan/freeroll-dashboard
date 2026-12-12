// app/l/[leagueSlug]/admin/help/page.tsx

import Link from "next/link";
import { BookOpen, PlayCircle, ChevronRight } from "lucide-react";
import { HELP_GUIDES } from "@/lib/help/guides";

interface PageProps {
  params: Promise<{ leagueSlug: string }>;
}

export default async function HelpIndexPage({ params }: PageProps) {
  const { leagueSlug } = await params;
  const base = `/l/${leagueSlug}/admin/help`;

  return (
    <div className="max-w-3xl">
      <div className="mb-6">
        <h2 className="text-xl font-bold text-white mb-1 flex items-center gap-2">
          <BookOpen size={20} />
          Help & Training
        </h2>
        <p className="text-white/40 text-sm">
          Step-by-step guides for running your league.
        </p>
      </div>

      <div className="bg-white/5 border border-white/10 rounded-xl overflow-hidden divide-y divide-white/5">
        {HELP_GUIDES.map((guide) => (
          <Link
            key={guide.slug}
            href={`${base}/${guide.slug}`}
            className="px-4 py-4 flex items-center gap-4 hover:bg-white/5 transition-colors"
          >
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <span className="px-1.5 py-0.5 bg-white/10 text-white/60 text-xs rounded">
                  {guide.category}
                </span>
                {guide.driveVideoId && (
                  <span className="flex items-center gap-1 text-xs text-cyan-400">
                    <PlayCircle size={12} />
                    Video{guide.videoLength ? ` · ${guide.videoLength}` : ""}
                  </span>
                )}
              </div>
              <p className="text-white font-medium">{guide.title}</p>
              <p className="text-white/40 text-sm mt-0.5">{guide.summary}</p>
            </div>
            <ChevronRight size={18} className="text-white/30 flex-shrink-0" />
          </Link>
        ))}
      </div>
    </div>
  );
}
