// app/page.tsx
import LandingPage from "@/components/Marketing/LandingPage";

// Made once, by the build: the latest blog posts are not on the server
export const dynamic = "force-static";

export default function Home() {
  return <LandingPage />;
}
