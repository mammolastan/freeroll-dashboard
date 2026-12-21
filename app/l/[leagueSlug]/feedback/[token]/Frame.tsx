import Link from 'next/link';

export const Frame = ({ children }: { children: React.ReactNode }) => (
  <main className="min-h-screen bg-[#0b1120] px-4 py-6 sm:py-12">
    <div className="mx-auto w-full max-w-md rounded-[14px] border border-[#334155] bg-[#111827] p-6 text-center text-[#f1f5f9]">{children}</div>
  </main>
);

export const BadLink = ({ leagueSlug }: { leagueSlug: string }) => (
  <Frame>
    <h1 className="text-2xl font-bold text-[#f1f5f9]">This link doesn&apos;t work</h1>
    <p className="mt-2 text-[#94a3b8]">It may have been cut off. Try the link in your result email again.</p>
    <Link href={`/l/${leagueSlug}/games`} className="mt-6 inline-block font-medium text-[#818cf8] underline">
      See recent games
    </Link>
  </Frame>
);
