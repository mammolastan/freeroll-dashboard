// lib/help/guides.ts
//
// Help & Training guides for league admins, shared by every league.
// Add a guide by appending an entry to HELP_GUIDES. Guide bodies are Markdown.
// In the body, {{admin}} is replaced with the current league's admin base path
// (e.g. /l/freeroll-atlanta/admin) so links work for every league.
// Images live in public/help/<slug>/.

export interface HelpGuide {
  slug: string;
  title: string;
  summary: string;
  category: string;
  /** Google Drive file ID of a demo video, embedded with Drive's player. */
  driveVideoId?: string;
  /** Video length shown on the guide card, e.g. "0:30". */
  videoLength?: string;
  updated: string; // YYYY-MM-DD
  body: string;
}

export const HELP_GUIDES: HelpGuide[] = [
  {
    slug: "award-charity-champ-badge",
    title: "How to award the Charity Champ badge",
    summary:
      "Give the Charity Champ badge to the winner of a charity tournament. Takes about a minute.",
    category: "Badges",
    driveVideoId: "1oCDBodx2eQ3_gqBq7rEHBj1yj5kVxbGc",
    videoLength: "0:30",
    updated: "2026-12-12",
    body: `
The Charity Champ badge goes to the winner of a charity tournament, and you award it by hand from **Admin → Badges**. The app does not give it out automatically, so it takes about a minute after each charity event.

When you award it, the badge shows on the player's profile with a heart icon and the note you write. It does not expire.

## Before you start

- **Access:** you must be signed in as an owner or admin of your league.
- **The winner's name** as it appears in the app. Search also matches nicknames.
- **The tournament date**, which you enter as the date the badge was earned.
- **A short note** naming the event, for example "Winner of the 3D Girls, Inc. charity tournament". Players see this when they open the badge.

## Award the badge, step by step

1. In the admin sidebar, click **[Badges]({{admin}}/badges)** (the star icon). Charity Champ is in the **Available Badges** list.

    ![The admin Badges page, with Charity Champ in the Available Badges list](/help/award-charity-champ-badge/badges-list.jpg)

2. Click **Charity Champ**. A window opens showing the badge, its rule ("Win a charity tournament"), and how many players already have it.

    ![The Charity Champ window with the Assign Badge to Player button](/help/award-charity-champ-badge/charity-champ-window.jpg)

3. Click **Assign Badge to Player**. The assign form opens below the badge.

    ![The assign form: Player search, Earned At date, Description, and the Assign Badge button](/help/award-charity-champ-badge/assign-form.jpg)

4. In **Player**, type at least two letters of the winner's name. Pick the right person from the list. Each result shows their game count, which helps tell apart players with similar names.
5. Check the blue box under the search field. It should show the player you picked. If it's wrong, click the **X** and search again.
6. In **Earned At**, set the date of the charity tournament. It defaults to today.
7. In **Description**, write a one-line note naming the event, for example "Winner of the 3D Girls, Inc. charity tournament".
8. Click **Assign Badge**. A green message, "Badge assigned to [name]", appears at the top right.

## Check that it worked

The player count on the Charity Champ row goes up by one after you assign it. You can also open the player's profile and look for the badge in their badge list.

If you see a message instead:

- **No players found:** the search matched no one. Try fewer letters, a last name, or their nickname.
- **Player does not belong to this league:** you picked someone from another league. Clear the player and pick the one from your league.
- **Forbidden:** your account isn't an owner or admin. Ask a league owner to give you admin access.
- **Failed to assign badge:** something went wrong on the server. Try again in a minute, then contact the site admin.

If you gave the badge to the wrong player, there is no remove button on this page. Contact the site admin to have it removed.
`,
  },
];

export function getHelpGuide(slug: string): HelpGuide | undefined {
  return HELP_GUIDES.find((g) => g.slug === slug);
}

export function renderGuideBody(guide: HelpGuide, adminBase: string): string {
  return guide.body.replaceAll("{{admin}}", adminBase).trim();
}
