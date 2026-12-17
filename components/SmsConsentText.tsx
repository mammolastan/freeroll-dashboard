"use client";

import { useLeague } from "@/lib/LeagueContext";

/** What a player agrees to when opting in to texts. Names the league each text starts with. */
export function SmsConsentText() {
  const { leagueName } = useLeague();
  return (
    <>
      I agree to receive SMS announcements from {leagueName}. Message frequency varies. Msg &amp;
      Data rates may apply. Reply STOP to opt out, HELP for help.
    </>
  );
}
