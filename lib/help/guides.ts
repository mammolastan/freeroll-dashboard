// lib/help/guides.ts
//
// Help & Training guides for league admins, shared by every league.
// Add a guide by appending an entry to HELP_GUIDES. Guide bodies are Markdown.
// In the body, {{admin}} is replaced with the current league's admin base path
// (e.g. /l/freeroll-atlanta/admin) so links work for every league.
// Images live in public/help/<slug>/.
// The league assistant reads these guides too (lib/mcp/tools.ts). The build
// checks that their {{admin}} links and setting keys exist.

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
  /** Settings the guide uses: keys from types/settings-catalog.ts. */
  settings?: string[];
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
    updated: "2026-12-18",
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

If you gave the badge to the wrong player, there is no remove button on this page. If you connected an AI Assistant, a league owner can ask it to remove the badge; it shows what will go and waits for a yes. Otherwise, contact the site admin.
`,
  },
  {
    slug: "points-for-top-10-only",
    title: "How to give points to the top 10 only",
    summary:
      "Set points for places 1 to 10 and make sure everyone else gets nothing. League owners only.",
    category: "Scoring",
    updated: "2026-12-17",
    settings: [
      "scoringSystem.rules",
      "scoringSystem.defaultPoints",
      "gameDefaults.defaultStartPoints",
    ],
    body: `
Three settings decide who gets points: the points table, **Default Points** for everyone below the table, and **Default Start Points**, which every player gets just for playing. For a true top 10, the last two must be 0.

Only league owners can open the Scoring page.

## Before you start

- **Past games do not change.** Points are stored when a game is finalized, so the new table counts for games finalized after you save, including one being played right now.
- **Pick a good moment.** Changing the table in the middle of a season mixes two point systems in one ranking. The start of a new season is best.

## Steps

1. Open **[Scoring]({{admin}}/scoring)** and turn on the lock switch to edit.
2. Click **10-point spread** for a ready-made top 10 (100 points for first, down to 10 for tenth). For your own numbers, change the points in the table and click **Add placement** until you have 10 places. The bin icon removes the last place.
3. Set **Default Points** to 0.
4. Click **Save scoring system**.
5. Open **[Game Defaults]({{admin}}/game-defaults)**, set **Default Start Points** to 0 and click **Save Changes**.

## Good to know

- Games that already exist keep their own start points. Check **Start Points** in a game that was created earlier.
- Players outside the top 10 can still get points from bonus triggers, if your league uses them.
- If you later edit the placements of a past game, or revert it to draft and finalize it again, it is scored with the table you have at that moment.
`,
  },
  {
    slug: "bonus-points-for-special-hands",
    title: "How to give bonus points for special hands",
    summary:
      "Create a bonus such as a royal flush, and give it to players during a game. League owners set it up.",
    category: "Scoring",
    updated: "2026-12-17",
    settings: ["bonusPointsEnabled", "bonusTriggers"],
    body: `
A bonus trigger is a named bonus with a number of points. The app cannot see the cards, so the tournament director gives each bonus by hand during the game.

Only league owners see the Bonus Triggers page in the menu.

## Set it up once

1. Open **[Bonus Triggers]({{admin}}/bonus-triggers)** and turn on **Enable Bonus Triggers**.
2. Click **Add Trigger**.
3. Fill in **Name** (for example "Royal Flush") and **Points**. **Description** and **Icon (Emoji)** are optional. Leave **Active** on.
4. Save it. Repeat for each special hand.

Compare the points with your [Scoring]({{admin}}/scoring) table first. If a win is worth 10 points, a bonus of 500 decides the whole season.

## Give it to a player during a game

1. Open the game in **[tournament entry]({{admin}}/tournament-entry)**.
2. On the **Who's Here** tab, tap the player and choose **Assign Bonus**.
3. Pick the bonus. You can give the same bonus more than once.
4. Do this before the game is finalized. That is when the points are stored.

## Good to know

- Changing the points of a trigger later does not alter past games.
- Turning off **Enable Bonus Triggers** hides the buttons. It does not take back points already given.
- **Bounty Chip** is provided by Open Bar League and can be given right away. Check its points on the Bonus Triggers page first, and edit it if they don't suit your league.
`,
  },
  {
    slug: "venues-on-different-nights",
    title: "How to run several venues on different nights",
    summary: "Add your venues, then create a game for each venue and date.",
    category: "Games",
    updated: "2026-12-17",
    settings: ["venues", "gameDefaults.defaultBlindScheduleId", "gameDefaults.defaultStartPoints", "homepageTiles.venues"],
    body: `
A venue is only a place. It has no day or time of its own, and games do not repeat by themselves. You choose the venue and the date each time you create a game.

## Add the venues once

1. Open **[Venues]({{admin}}/venues)** and click **Add Venue**.
2. Enter the **Venue Name**. Address and notes are optional and only admins see them. Leave **Active** on.
3. Save, and repeat for each place.

If the name is refused although you don't have that venue, another league on the site uses it. Add your city or league name to it.

## Create a game for each night

1. Open **[tournament entry]({{admin}}/tournament-entry)** and click **Create New Tournament**.
2. Choose the **Venue**, **Date** and **Time**, and the **Tournament Director**.
3. Check that the right season is ticked under **Competition Periods**. This decides which rankings the game counts in.
4. Click **Create Tournament**.

## Good to know

- All games of a league use the same [scoring]({{admin}}/scoring). Start points, chat, self check-in and the blind schedule can differ for each game; **[Game Defaults]({{admin}}/game-defaults)** sets what they start with.
- Two venues can play on the same night. With **Other Active Games** on the [TV screen layout]({{admin}}/tv-screen-layout) page switched on, each TV screen also shows the other game.
- When you stop going somewhere, switch **Active** off instead of deleting the venue. Past results stay.
- **Venue Location** on the venue form is for the weather on the TV screen. Without it, no weather shows. It does not limit who can check in.
`,
  },
  {
    slug: "start-a-new-season",
    title: "How to start a new season",
    summary: "Create the next season before its first game, so new games count in it.",
    category: "Seasons",
    updated: "2026-12-17",
    settings: ["seasons", "scoringSystem.rules"],
    body: `
Rankings start at zero in a new season, because only games that belong to it count. Nothing from earlier seasons is deleted.

A game joins a season **when the game is created**. So create the season first, then its games.

## Steps

1. Open **[Seasons]({{admin}}/seasons)** and click **New Season**.
2. Click **Current Month** or **Current Quarter** to fill in the form, or enter a **Season Name**, **Period Type**, **Start Date** and **End Date** yourself.
3. For **Period Type**, use the same type as your earlier seasons. Each type has its own rankings page, where players can switch between seasons. Use **+ New** only for a new kind of ranking.
4. Click **Create Season**. It is active right away.
5. If you want to change the points, do it now, before the first game, on the **[Scoring]({{admin}}/scoring)** page (league owners only).

## Good to know

- Games you already created for dates in the new season are **not** added to it. You can fix this in each game: use **Periods** in tournament entry, or **[Tournaments]({{admin}}/tournaments)** once the game is finalized.
- Seasons of type monthly work the same way: Monthly Rankings counts the games that belong to the month.
- You can leave the old season active, so players can still look at it. Switching it off hides it from the rankings.
- Two active seasons may overlap. A new game then counts in both.
- The rankings page can take up to an hour to show a new season.
`,
  },
  {
    slug: "clean-up-league-data",
    title: "How to clean up your league's data",
    summary: "What the weekly check and the AI Assistant's cleanup report look for, and how to fix each finding.",
    category: "Housekeeping",
    updated: "2027-01-01",
    settings: ["seasons", "venues", "bonusTriggers", "weeklyCleanupEmail"],
    body: `
League data drifts over a season: a game misses its season, a tournament is never finalized, a venue you left stays active. If you connected an AI Assistant, ask it **"What needs cleaning up?"** and it runs these checks. The report only reads. Some fixes you can ask the assistant for: it shows you the change first and waits for your yes. The others you make yourself, on the page below. Some findings may be on purpose, such as a charity game left out of the season. Then leave them, or dismiss them.

## Every Monday

The site runs the same checks by itself every Monday from 9:00 in the morning, in your league's time zone. Your **[dashboard]({{admin}})** shows what it found and when it was checked.

Owners can also get it by email: turn on **Weekly cleanup email** on **[Identity]({{admin}}/settings)** and click **Save Changes**. It is off until you do. The email goes only to the league's owners, has no player names, and is not sent when nothing needs attention. To see one first, click **Send me a test** on the same page (once a week).

## Dismiss what you don't want to fix

League owners can click **Dismiss** on the **[dashboard]({{admin}})**, next to a whole line, or under **Details** next to a single game, venue or other item. It is then hidden for everyone who runs the league, and left out of the Monday email and the assistant's report. Nothing in your league changes.

- A dismissed line comes back when a later check finds something new, with only the new items.
- An item comes back when its problem changes, such as a game that misses another season.
- To bring something back yourself, click **Show dismissed** at the bottom of the box, then **Restore**.

## Seasons

- **Games missing a season.** A game dated inside an active season that does not belong to it. Rankings only count the games that belong to the season, so these are left out. Tell the assistant which of the games should count: it adds only those, after your yes, and can take them out again. Or do it on **[Tournaments]({{admin}}/tournaments)**: search for the game's date, open it, tick the season under Competition Periods and save.
- **Games in the wrong season.** The game's date is outside the season's dates, usually because the date was changed later. The assistant can't move it. On **[Tournaments]({{admin}}/tournaments)**, correct the date or move the game to the right season.
- **Gaps and overlaps.** In the next four weeks, days that no active season covers, or two active seasons of one type that overlap. Ask the assistant to propose the season or the new dates, or do it on **[Seasons]({{admin}}/seasons)**.
- **Seasons ending soon.** An active season ends within 14 days and there is no next one. Ask the assistant to create the next season, or add it on **[Seasons]({{admin}}/seasons)**, before its first game.

## Games

- **Unfinished tournaments.** Still not finalized two days after their date, so their points are missing. Open them in **[tournament entry]({{admin}}/tournament-entry)** and finalize them, or delete those that never happened.
- **Incomplete results.** Games from the last 12 months with no players, a player without a place, two players on one place, or places that skip a number. A game finalized in tournament entry can be reopened there with **Revert to Draft**, corrected and finalized again. This recalculates the whole game. Older games often share places on purpose and are not checked.

## Venues, players and setup

- **Venue data.** An unfinished tournament whose venue was typed instead of picked from the list cannot be finalized: pick the venue in tournament entry. On **[Venues]({{admin}}/venues)**, switch **Active** off for places without a game in 60 days, and set **Venue Location** for the TV weather. The assistant can propose a location too, but not switch a venue off.
- **Players who may be the same person.** Two players with the same or nearly the same name, such as different capitals, a missing accent or a common nickname (Mike and Michael), who never played in the same game. You see each one's number of games and first and last game. If they are one person, ask the assistant to merge them: it shows both side by side, says what moves and waits for your yes to that pair. Everything the duplicate has, such as games, knockouts and badges, moves to the player you keep, and their points are added together. It can't merge players who were in the same game, who are in a tournament that isn't finalized yet, or a duplicate who is an owner or admin. You can undo a merge for 30 days. If they are two people, make their names easier to tell apart on **[Members]({{admin}}/members)**.
- **Bonus triggers never used.** Only checked while bonus triggers are on. Switch off the ones you don't use on **[Bonus Triggers]({{admin}}/bonus-triggers)**, or ask the assistant to, so directors see fewer buttons.

## Good to know

- The assistant sees players' names, nicknames and photos, never their email addresses or phone numbers.
`,
  },
  {
    slug: "let-players-check-in",
    title: "How to let players check themselves in",
    summary: "Switch on self check-in, choose when it closes, and show players where to go.",
    category: "Games",
    updated: "2026-12-17",
    settings: ["gameDefaults.allowSelfCheckIn", "blindSchedules", "homepageTiles.activeGames"],
    body: `
With self check-in, players add themselves to a game from their phone. They don't need an account: guests can always check in. You can't limit it to members or to people at the venue.

## Switch it on for new games

1. Open **[Game Defaults]({{admin}}/game-defaults)**, turn on **Allow Self Check-In** and click **Save Changes**.
2. Open **[Navigation]({{admin}}/navigation)** (league owners only) and make sure **Active Games** is on, so players can find the game.

Games that already exist keep their own choice. Change it in the game itself: open it in **[tournament entry]({{admin}}/tournament-entry)** and switch **Self Check-In** there.

## Choose when check-in closes

Check-in closes after a level of the blind schedule. If there is no cutoff, players can check in all game long.

1. Open **[Blind Schedules]({{admin}}/blind-schedules)**.
2. Edit your own schedule, or click **New Schedule** and start from a preset. The schedules provided by Open Bar League can't be edited.
3. Choose the level under **Self Check-in Cutoff** and click **Save Schedule**.
4. If it is a new schedule, select it as **Default Blind Schedule** in [Game Defaults]({{admin}}/game-defaults).

## On the night

Until the game is finalized, the director can click **QR** on the Admin tab of tournament entry to get a code that opens the game page. Players tap **Check In** there. The director can also add players on the **Check-In** tab at any time.
`,
  },
];

export function getHelpGuide(slug: string): HelpGuide | undefined {
  return HELP_GUIDES.find((g) => g.slug === slug);
}

export function renderGuideBody(guide: HelpGuide, adminBase: string): string {
  return guide.body.replaceAll("{{admin}}", adminBase).trim();
}
