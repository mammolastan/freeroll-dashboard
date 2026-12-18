import { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { getDisplayName } from "@/lib/playerUtils";
import { getLeagueIdBySlug } from "@/lib/league-utils";

/**
 * Whether the signed-in player still exists. A sign-in lasts 30 days on its own,
 * so without this a player who was merged into another one or deleted would stay
 * signed in. If the database can't answer, nobody is signed out.
 */
async function playerExists(uid: string): Promise<boolean> {
  try {
    return (await prisma.players_v2.count({ where: { uid } })) > 0;
  } catch (error) {
    console.error("Could not check whether a signed-in player still exists:", error);
    return true;
  }
}

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        leagueSlug: { label: "League", type: "text" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          throw new Error("Email and password required");
        }

        const emailLower = credentials.email.toLowerCase();
        let player = null;

        // If leagueSlug is provided, try to find the player in that specific league
        if (credentials.leagueSlug) {
          const leagueId = await getLeagueIdBySlug(credentials.leagueSlug);
          if (leagueId) {
            player = await prisma.players_v2.findFirst({
              where: { email: emailLower, league_id: leagueId },
              include: { leagues: { select: { slug: true } } },
            });
          }
        }

        // Fallback: if no league-specific player found, find any player with this email
        if (!player) {
          player = await prisma.players_v2.findFirst({
            where: { email: emailLower },
            include: { leagues: { select: { slug: true } } },
          });
        }

        if (!player || !player.password_hash) {
          throw new Error("Invalid email or password");
        }

        const isValid = await bcrypt.compare(
          credentials.password,
          player.password_hash
        );

        if (!isValid) {
          throw new Error("Invalid email or password");
        }

        await prisma.players_v2.update({
          where: { uid: player.uid },
          data: { last_login_at: new Date() },
        });

        return {
          id: player.uid,
          email: player.email,
          name: getDisplayName(player),
          nickname: player.nickname,
          image: player.photo_url,
          isAdmin: player.isAdmin,
          leagueId: player.league_id,
          leagueSlug: player.leagues.slug,
        };
      },
    }),
  ],

  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60,
  },

  pages: {
    signIn: "/login",
  },

  callbacks: {
    async jwt({ token, user, trigger, session }) {
      if (user) {
        token.uid = user.id;
        token.name = user.name;
        token.nickname = user.nickname ?? null;
        token.image = user.image;
        token.isAdmin = user.isAdmin ?? false;
        token.leagueId = user.leagueId ?? 1;
        token.leagueSlug = user.leagueSlug ?? "freeroll";
      }

      // An empty token is a signed-out visitor, here and in server.mts
      if (!user && !(token.uid && (await playerExists(token.uid as string)))) return {} as typeof token;

      if (trigger === "update" && session) {
        token.name = session.name;
        token.nickname = session.nickname ?? null;
        token.image = session.image;
      }

      return token;
    },

    async session({ session, token }) {
      // An empty session is how NextAuth says "not signed in"
      if (!token.uid) return {} as typeof session;
      if (session.user) {
        session.user.uid = token.uid as string;
        session.user.name = token.name as string;
        session.user.nickname = token.nickname as string | null;
        session.user.isAdmin = token.isAdmin as boolean;
        session.user.leagueId = token.leagueId as number;
        session.user.leagueSlug = token.leagueSlug as string;
      }
      return session;
    },
  },

  debug: process.env.NODE_ENV === "development",
};
