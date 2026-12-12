// app/api/instagram/weekly-schedule/route.tsx
//
// Renders the weekly tournament schedule as an Instagram-ready JPEG
// (1080x1350, 4:5 portrait), built from the FreerollAtlanta.com WordPress
// schedule feed (freeroll-recurring-events plugin: /wp-json/freeroll/v1/schedule).
//
// GET /api/instagram/weekly-schedule
//   start  Optional Y-m-d. Defaults to the coming Monday (today if it's Monday),
//          in Atlanta time, so a Sunday automation posts the week ahead.
//   days   Optional, 1-14. Defaults to 7.
//
// Instagram's publishing API only accepts JPEG, hence the sharp conversion.

import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";
import { readFile } from "fs/promises";
import { join } from "path";
import sharp from "sharp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WIDTH = 1080;
const HEIGHT = 1350;
const TIMEZONE = "America/New_York";
const WP_BASE_URL = (process.env.FREEROLL_WP_URL || "https://freerollatlanta.com").replace(/\/$/, "");

// Matches the logo's own background so the logo blends into the page.
const BG = "#201b17";
const RED = "#e0313f";
const TEXT = "#f5f1ed";
const MUTED = "#a69c94";

interface ScheduleEvent {
  id: number;
  title: string;
  start: string;
  time: string;
  time_display: string;
  venue: { name: string; address: string; url: string | null };
  info: string | null;
}

interface ScheduleDay {
  date: string;
  weekday: string;
  label: string;
  events: ScheduleEvent[];
}

interface ScheduleResponse {
  timezone: string;
  start: string;
  end: string;
  days: ScheduleDay[];
}

// --- dates -----------------------------------------------------------------

function todayInTimezone(): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

// Pure calendar arithmetic on Y-m-d strings (UTC noon avoids DST edge cases).
function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function weekdayOf(ymd: string): number {
  return new Date(`${ymd}T12:00:00Z`).getUTCDay();
}

function defaultStart(): string {
  const today = todayInTimezone();
  const daysUntilMonday = (8 - weekdayOf(today)) % 7;
  return addDays(today, daysUntilMonday);
}

function shortDate(ymd: string): string {
  return new Date(`${ymd}T12:00:00Z`)
    .toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
    .toUpperCase();
}

function dayHeading(ymd: string): { weekday: string; date: string } {
  const d = new Date(`${ymd}T12:00:00Z`);
  return {
    weekday: d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }).toUpperCase(),
    date: `${d.getUTCMonth() + 1}/${d.getUTCDate()}`,
  };
}

// --- assets ----------------------------------------------------------------

type FontDef = { name: string; data: ArrayBuffer; weight: 400 | 500 | 600 | 700; style: "normal" };

let fontsPromise: Promise<FontDef[]> | null = null;
let logoPromise: Promise<string> | null = null;

async function loadGoogleFont(family: string, weight: number): Promise<ArrayBuffer> {
  // Without a browser User-Agent, Google Fonts serves TrueType, which Satori needs.
  const css = await fetch(
    `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@${weight}`
  ).then((r) => r.text());
  const url = css.match(/src: url\((.+?)\) format\('(?:opentype|truetype)'\)/)?.[1];
  if (!url) throw new Error(`No TrueType source for ${family} ${weight}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Font download failed for ${family} ${weight}: ${res.status}`);
  return res.arrayBuffer();
}

async function loadFonts(): Promise<FontDef[]> {
  try {
    const [oswald, inter] = await Promise.all([
      loadGoogleFont("Oswald", 700),
      loadGoogleFont("Inter", 500),
    ]);
    return [
      { name: "Oswald", data: oswald, weight: 700, style: "normal" },
      { name: "Inter", data: inter, weight: 500, style: "normal" },
    ];
  } catch (error) {
    console.error("[instagram/weekly-schedule] Falling back to bundled font:", error);
    const buf = await readFile(
      join(process.cwd(), "node_modules/next/dist/compiled/@vercel/og/noto-sans-v27-latin-regular.ttf")
    );
    const data = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    return [
      { name: "Oswald", data, weight: 700, style: "normal" },
      { name: "Inter", data, weight: 500, style: "normal" },
    ];
  }
}

function getFonts(): Promise<FontDef[]> {
  if (!fontsPromise) {
    fontsPromise = loadFonts().catch((error) => {
      fontsPromise = null; // retry on the next request
      throw error;
    });
  }
  return fontsPromise;
}

function getLogo(): Promise<string> {
  if (!logoPromise) {
    logoPromise = readFile(join(process.cwd(), "public/images/freeroll-atlanta/Freeroll-Atlanta.jpg")).then(
      (buf) => `data:image/jpeg;base64,${buf.toString("base64")}`
    );
  }
  return logoPromise;
}

// --- route -----------------------------------------------------------------

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  const startParam = params.get("start");
  if (startParam && !/^\d{4}-\d{2}-\d{2}$/.test(startParam)) {
    return Response.json({ error: "start must be YYYY-MM-DD" }, { status: 400 });
  }
  const start = startParam || defaultStart();
  const days = Math.min(14, Math.max(1, parseInt(params.get("days") || "7", 10) || 7));
  const end = addDays(start, days - 1);

  let schedule: ScheduleResponse;
  try {
    const res = await fetch(`${WP_BASE_URL}/wp-json/freeroll/v1/schedule?start=${start}&days=${days}`, {
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`WordPress schedule feed returned ${res.status}`);
    schedule = await res.json();
  } catch (error) {
    console.error("[instagram/weekly-schedule] Failed to load schedule:", error);
    return Response.json({ error: "Could not load schedule from WordPress" }, { status: 502 });
  }

  const [fonts, logo] = await Promise.all([getFonts(), getLogo()]);

  const scheduleDays = schedule.days.filter((d) => d.events.length > 0);

  // Shrink text when the week is busy so everything fits in the list area.
  // Heights below are the rendered sizes at scale 1 (see the styles further down).
  const listHeight = 770;
  const naturalHeight = scheduleDays.reduce((total, day) => {
    const eventsHeight = day.events.reduce((h, e) => h + 54 + (e.info ? 32 : 0), 0);
    return total + 35 + Math.max(82, eventsHeight);
  }, 0);
  const scale = Math.max(0.55, Math.min(1, listHeight / Math.max(1, naturalHeight)));
  const px = (n: number) => Math.round(n * scale);

  const range = start === end ? shortDate(start) : `${shortDate(start)} – ${shortDate(end)}`;

  const image = new ImageResponse(
    (
      <div
        style={{
          width: WIDTH,
          height: HEIGHT,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          backgroundColor: BG,
          color: TEXT,
          fontFamily: "Inter",
          padding: "28px 64px 40px",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logo} width={380} height={243} alt="" style={{ objectFit: "contain", flexShrink: 0 }} />

        <div
          style={{
            display: "flex",
            fontFamily: "Oswald",
            fontSize: 66,
            letterSpacing: 2,
            color: RED,
            marginTop: 8,
            lineHeight: 1.1,
            flexShrink: 0,
          }}
        >
          THIS WEEK&apos;S GAMES
        </div>
        <div
          style={{
            display: "flex",
            fontFamily: "Oswald",
            fontSize: 34,
            letterSpacing: 4,
            color: MUTED,
            marginTop: 4,
            flexShrink: 0,
          }}
        >
          {range}
        </div>

        <div style={{ display: "flex", width: "100%", height: 3, backgroundColor: RED, marginTop: 24, opacity: 0.8, flexShrink: 0 }} />

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            width: "100%",
            flexGrow: 1,
            flexShrink: 1,
            minHeight: 0,
            overflow: "hidden",
          }}
        >
          {scheduleDays.length === 0 ? (
            <div style={{ display: "flex", justifyContent: "center", fontSize: 44, color: MUTED }}>
              No games scheduled this week
            </div>
          ) : (
            scheduleDays.map((day, dayIndex) => {
              const heading = dayHeading(day.date);
              return (
                <div
                  key={day.date}
                  style={{
                    display: "flex",
                    width: "100%",
                    paddingTop: px(17),
                    paddingBottom: px(17),
                    borderTop: dayIndex === 0 ? "none" : "1px solid rgba(255,255,255,0.12)",
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", width: px(190) }}>
                    <div style={{ display: "flex", fontFamily: "Oswald", fontSize: px(46), color: RED, lineHeight: 1.05 }}>
                      {heading.weekday}
                    </div>
                    <div style={{ display: "flex", fontFamily: "Oswald", fontSize: px(26), color: MUTED, lineHeight: 1.2 }}>
                      {heading.date}
                    </div>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", flexGrow: 1 }}>
                    {day.events.map((event) => (
                      <div key={`${event.id}-${event.start}`} style={{ display: "flex", flexDirection: "column", marginBottom: px(6) }}>
                        <div style={{ display: "flex", alignItems: "center" }}>
                          <div
                            style={{
                              display: "flex",
                              width: px(190),
                              fontFamily: "Oswald",
                              fontSize: px(40),
                              color: TEXT,
                              lineHeight: 1.2,
                            }}
                          >
                            {event.time_display.toUpperCase()}
                          </div>
                          <div style={{ display: "flex", flex: 1, minWidth: 0, fontSize: px(40), color: TEXT, lineHeight: 1.2 }}>
                            {event.venue.name || event.title}
                          </div>
                        </div>
                        {event.info && (
                          <div style={{ display: "flex", marginLeft: px(190), fontSize: px(26), color: RED, lineHeight: 1.2 }}>
                            {event.info}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div style={{ display: "flex", width: "100%", height: 3, backgroundColor: RED, opacity: 0.8, flexShrink: 0 }} />
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            width: "100%",
            marginTop: 20,
            flexShrink: 0,
            fontFamily: "Oswald",
            fontSize: 32,
            letterSpacing: 2,
          }}
        >
          <div style={{ display: "flex", color: TEXT }}>ATLANTA&apos;S POKER LEAGUE</div>
          <div style={{ display: "flex", color: MUTED }}>FREEROLLATLANTA.COM</div>
        </div>
      </div>
    ),
    { width: WIDTH, height: HEIGHT, fonts }
  );

  const png = Buffer.from(await image.arrayBuffer());
  const jpeg = await sharp(png).jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer();

  return new Response(new Uint8Array(jpeg), {
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Disposition": `inline; filename="freeroll-schedule-${start}.jpg"`,
      "Cache-Control": "public, max-age=600",
    },
  });
}
