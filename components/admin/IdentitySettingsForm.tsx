"use client";

import { useState, useRef } from "react";
import { LEAGUE_TIMEZONES, LeagueConfig } from "@/types/league-config";
import Image from "next/image";
import { useRouter } from "next/navigation";

const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/heic",
  "image/heif",
];
const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10MB

function validateImageFile(file: File): string | null {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type))
    return "Invalid file type. Allowed: JPG, PNG, GIF, WebP, HEIC";
  if (file.size > MAX_IMAGE_SIZE) return "File too large. Maximum size is 10MB";
  return null;
}

interface Props {
  leagueSlug: string;
  initialConfig: LeagueConfig;
  initialLeagueName: string;
  /** The signed-in player if they own the league. */
  ownerUid: string | null;
}

export default function IdentitySettingsForm({
  leagueSlug,
  initialConfig,
  initialLeagueName,
  ownerUid,
}: Props) {
  const [form, setForm] = useState({
    leagueName: initialLeagueName,
    timezone: initialConfig.timezone,
    pwaShortName: initialConfig.pwa.shortName ?? "",
    pwaThemeColor: initialConfig.pwa.themeColor ?? "#06b6d4",
    pwaBackgroundColor: initialConfig.pwa.backgroundColor ?? "#0f172a",
    pwaLogoUrl: initialConfig.pwa.logoUrl ?? "",
    weeklyCleanupEmail: initialConfig.weeklyCleanupEmail === true,
    resultEmails: initialConfig.resultEmails === true,
    resultEmailTest:
      ownerUid !== null && initialConfig.resultEmailTestFor === ownerUid,
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // League image saves on its own as soon as it is uploaded or removed
  const router = useRouter();
  const [leagueImageUrl, setLeagueImageUrl] = useState(
    initialConfig.leagueImageUrl ?? "",
  );
  const [leagueImageBusy, setLeagueImageBusy] = useState(false);
  const [leagueImageError, setLeagueImageError] = useState<string | null>(null);
  const leagueImageInputRef = useRef<HTMLInputElement>(null);

  const [savedCleanupEmail, setSavedCleanupEmail] = useState(
    form.weeklyCleanupEmail,
  );
  const [savedResultEmails, setSavedResultEmails] = useState(form.resultEmails);
  const [savedResultTest, setSavedResultTest] = useState(form.resultEmailTest);
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  function handleChange(field: keyof typeof form, value: string | boolean) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setSaved(false);
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const patch: Partial<LeagueConfig> = {
        leagueName: form.leagueName,
        timezone: form.timezone,
        // Only if changed here: the assistant can change it too, and this page may be an old copy
        ...(form.weeklyCleanupEmail !== savedCleanupEmail && {
          weeklyCleanupEmail: form.weeklyCleanupEmail,
        }),
        ...(form.resultEmails !== savedResultEmails && {
          resultEmails: form.resultEmails,
        }),
        ...(form.resultEmailTest !== savedResultTest && {
          resultEmailTestFor: form.resultEmailTest ? ownerUid : null,
        }),
        pwa: {
          shortName: form.pwaShortName || "",
          themeColor: form.pwaThemeColor || "#06b6d4",
          backgroundColor: form.pwaBackgroundColor || "#0f172a",
          logoUrl: form.pwaLogoUrl || "",
        },
      };

      const res = await fetch(`/api/${leagueSlug}/admin/config`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });

      if (!res.ok) throw new Error("Save failed");
      setSavedCleanupEmail(form.weeklyCleanupEmail);
      setSavedResultEmails(form.resultEmails);
      setSavedResultTest(form.resultEmailTest);
      setSaved(true);
    } catch (e) {
      setError("Failed to save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSendTest() {
    setTestBusy(true);
    setTestResult(null);
    try {
      const res = await fetch(`/api/${leagueSlug}/admin/cleanup/test-email/`, {
        method: "POST",
      });
      const data = await res.json().catch(() => null);
      setTestResult(
        res.ok
          ? { ok: true, text: "Sent to the email address of your account." }
          : {
              ok: false,
              text: data?.error || "Something went wrong. Please try again.",
            },
      );
    } catch {
      setTestResult({
        ok: false,
        text: "Something went wrong. Please try again.",
      });
    } finally {
      setTestBusy(false);
    }
  }

  async function sendLeagueImage(init: RequestInit) {
    setLeagueImageBusy(true);
    setLeagueImageError(null);
    try {
      const res = await fetch(`/api/${leagueSlug}/admin/league-image`, init);
      const data = await res.json().catch(() => null);
      if (!res.ok)
        throw new Error(
          data?.error || "Something went wrong. Please try again.",
        );
      setLeagueImageUrl(data?.leagueImageUrl ?? "");
      router.refresh(); // so loading screens pick up the change right away
    } catch (err) {
      setLeagueImageError(
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again.",
      );
    } finally {
      setLeagueImageBusy(false);
    }
  }

  async function handleLeagueImageUpload(
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow picking the same file again
    if (!file) return;

    const invalid = validateImageFile(file);
    if (invalid) {
      setLeagueImageError(invalid);
      return;
    }

    const formData = new FormData();
    formData.append("image", file);
    await sendLeagueImage({ method: "POST", body: formData });
  }

  async function handleLeagueImageDelete() {
    if (!confirm("Remove the league image?")) return;
    await sendLeagueImage({ method: "DELETE" });
  }

  async function handleIconUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    const invalid = validateImageFile(file);
    if (invalid) {
      setUploadError(invalid);
      return;
    }

    setUploading(true);
    setUploadError(null);

    try {
      const formData = new FormData();
      formData.append("icon", file);

      const res = await fetch(`/api/${leagueSlug}/admin/pwa-icon`, {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Upload failed");
      }

      const data = await res.json();
      setForm((prev) => ({ ...prev, pwaLogoUrl: data.logoUrl }));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      // Reset file input
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  async function handleIconDelete() {
    if (!form.pwaLogoUrl) return;
    if (!confirm("Remove the app icon?")) return;

    setUploading(true);
    setUploadError(null);

    try {
      const res = await fetch(`/api/${leagueSlug}/admin/pwa-icon`, {
        method: "DELETE",
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Delete failed");
      }

      setForm((prev) => ({ ...prev, pwaLogoUrl: "" }));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* League Name */}
      <div>
        <label className="block text-sm text-white/60 mb-1">League Name</label>
        <input
          type="text"
          value={form.leagueName}
          onChange={(e) => handleChange("leagueName", e.target.value)}
          className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2 text-white
                     focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/30"
          placeholder="My Poker League"
        />
      </div>

      {/* League Image */}
      <div>
        <label
          htmlFor="league-image-upload"
          className="block text-sm text-white/60 mb-2"
        >
          League Image
        </label>
        <div className="flex items-start gap-4">
          <div className="w-20 h-20 rounded-lg border border-white/10 bg-white/5 flex items-center justify-center overflow-hidden flex-shrink-0">
            {leagueImageUrl ? (
              <Image
                src={leagueImageUrl}
                alt="League image"
                width={80}
                height={80}
                className="w-full h-full object-contain"
                unoptimized
              />
            ) : (
              <span className="text-white/20 text-xs text-center px-2">
                No image
              </span>
            )}
          </div>

          <div className="flex-1 space-y-2">
            <input
              ref={leagueImageInputRef}
              type="file"
              accept={ALLOWED_IMAGE_TYPES.join(",")}
              onChange={handleLeagueImageUpload}
              className="hidden"
              id="league-image-upload"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => leagueImageInputRef.current?.click()}
                disabled={leagueImageBusy}
                className="px-4 py-2 bg-white/10 hover:bg-white/20 disabled:opacity-50
                           text-white rounded-lg text-sm transition-colors"
              >
                {leagueImageBusy ? "Working..." : "Upload Image"}
              </button>
              {leagueImageUrl && (
                <button
                  type="button"
                  onClick={handleLeagueImageDelete}
                  disabled={leagueImageBusy}
                  className="px-4 py-2 bg-red-500/20 hover:bg-red-500/30 disabled:opacity-50
                             text-red-400 rounded-lg text-sm transition-colors"
                >
                  Remove
                </button>
              )}
            </div>
            {leagueImageError && (
              <p className="text-red-400 text-xs">{leagueImageError}</p>
            )}
            <p className="text-xs text-white/30">
              Spins while your league&apos;s pages load. With no image, players
              see the poker chip. The whole picture is kept, and see-through
              backgrounds stay see-through. Saved as soon as you upload it.
            </p>
          </div>
        </div>
      </div>

      {/* Timezone */}
      <div>
        <label className="block text-sm text-white/60 mb-1">Timezone</label>
        <select
          value={form.timezone}
          onChange={(e) => handleChange("timezone", e.target.value)}
          className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2 text-white
                     focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/30"
        >
          {LEAGUE_TIMEZONES.map((tz) => (
            <option
              key={tz}
              value={tz}
              className="bg-gray-900"
            >
              {tz.replace("_", " ")}
            </option>
          ))}
        </select>
      </div>

      {/* Result emails */}
      <div className="pt-4 border-t border-white/10 flex items-center justify-between gap-4">
        <div>
          <p
            id="result-emails-label"
            className="text-sm text-white/60"
          >
            Result emails to players
          </p>
          <p className="text-xs text-white/30 mt-1">
            Send result emails to each player after a game is finalized, showing
            how they did and asking them to rate the night. Players can
            unsubscribe.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={form.resultEmails}
          aria-labelledby="result-emails-label"
          onClick={() => handleChange("resultEmails", !form.resultEmails)}
          className={`relative shrink-0 w-10 h-6 rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
            form.resultEmails ? "bg-cyan-600" : "bg-white/20"
          }`}
        >
          <span
            className={`absolute top-1 left-1 w-4 h-4 bg-white rounded-full transition-transform ${
              form.resultEmails ? "translate-x-4" : "translate-x-0"
            }`}
          />
        </button>
      </div>

      {/* Trial of the result emails, only for the owner who turns it on */}
      {ownerUid && !form.resultEmails && (
        <div className="flex items-center justify-between gap-4">
          <div>
            <p
              id="result-test-label"
              className="text-sm text-white/60"
            >
              Send me a test result email for each game
            </p>
            <p className="text-xs text-white/30 mt-1">
              While the emails to players are off: one email per finalized game,
              only to you, showing what the player in 4th place would get. If
              another owner has this on, it moves to you.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={form.resultEmailTest}
            aria-labelledby="result-test-label"
            onClick={() =>
              handleChange("resultEmailTest", !form.resultEmailTest)
            }
            className={`relative shrink-0 w-10 h-6 rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
              form.resultEmailTest ? "bg-cyan-600" : "bg-white/20"
            }`}
          >
            <span
              className={`absolute top-1 left-1 w-4 h-4 bg-white rounded-full transition-transform ${
                form.resultEmailTest ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      )}

      {/* Weekly cleanup email */}
      <div className="pt-4 border-t border-white/10">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p
              id="weekly-cleanup-label"
              className="text-sm text-white/60"
            >
              Weekly cleanup email
            </p>
            <p className="text-xs text-white/30 mt-1">
              On Monday mornings, emails the league&apos;s owners what needs
              cleaning up, such as games missing a season. No email when nothing
              needs attention. The dashboard shows the same either way.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={form.weeklyCleanupEmail}
            aria-labelledby="weekly-cleanup-label"
            onClick={() =>
              handleChange("weeklyCleanupEmail", !form.weeklyCleanupEmail)
            }
            className={`relative shrink-0 w-10 h-6 rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
              form.weeklyCleanupEmail ? "bg-cyan-600" : "bg-white/20"
            }`}
          >
            <span
              className={`absolute top-1 left-1 w-4 h-4 bg-white rounded-full transition-transform ${
                form.weeklyCleanupEmail ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-3 mt-3">
          <button
            type="button"
            onClick={handleSendTest}
            disabled={testBusy}
            className="px-4 py-2 bg-white/10 hover:bg-white/20 disabled:opacity-50
                       text-white rounded-lg text-sm transition-colors"
          >
            {testBusy ? "Sending..." : "Send me a test"}
          </button>
          <p
            role="status"
            className={`text-xs ${testResult ? (testResult.ok ? "text-cyan-400" : "text-red-400") : "text-white/30"}`}
          >
            {testResult?.text ??
              "Goes only to you. Owners can do this once a week."}
          </p>
        </div>
      </div>

      {/* PWA Settings */}
      <div className="space-y-4 pt-4 border-t border-white/10">
        <div>
          <p className="text-sm text-white/60">App Install Settings (PWA)</p>
          <p className="text-xs text-white/30 mt-1">
            These settings control how your league appears when installed to a
            phone&apos;s home screen.
          </p>
        </div>

        {/* Short Name */}
        <div>
          <label className="block text-xs text-white/40 mb-1">Short Name</label>
          <input
            type="text"
            value={form.pwaShortName}
            onChange={(e) => handleChange("pwaShortName", e.target.value)}
            className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2 text-white
                       focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/30"
            placeholder={initialLeagueName}
            maxLength={12}
          />
          <p className="text-xs text-white/30 mt-1">
            Displayed under the app icon (max 12 characters). Defaults to league
            name.
          </p>
        </div>

        {/* App Icon */}
        <div>
          <label className="block text-xs text-white/40 mb-2">App Icon</label>
          <div className="flex items-start gap-4">
            {/* Icon Preview */}
            <div className="w-20 h-20 rounded-lg border border-white/10 bg-white/5 flex items-center justify-center overflow-hidden flex-shrink-0">
              {form.pwaLogoUrl ? (
                <Image
                  src={form.pwaLogoUrl}
                  alt="App icon"
                  width={80}
                  height={80}
                  className="w-full h-full object-cover"
                  unoptimized
                />
              ) : (
                <span className="text-white/20 text-xs text-center px-2">
                  No icon
                </span>
              )}
            </div>

            {/* Upload Controls */}
            <div className="flex-1 space-y-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp,image/heic,image/heif"
                onChange={handleIconUpload}
                className="hidden"
                id="pwa-icon-upload"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="px-4 py-2 bg-white/10 hover:bg-white/20 disabled:opacity-50
                             text-white rounded-lg text-sm transition-colors"
                >
                  {uploading ? "Uploading..." : "Upload Icon"}
                </button>
                {form.pwaLogoUrl && (
                  <button
                    type="button"
                    onClick={handleIconDelete}
                    disabled={uploading}
                    className="px-4 py-2 bg-red-500/20 hover:bg-red-500/30 disabled:opacity-50
                               text-red-400 rounded-lg text-sm transition-colors"
                  >
                    Remove
                  </button>
                )}
              </div>
              {uploadError && (
                <p className="text-red-400 text-xs">{uploadError}</p>
              )}
              <p className="text-xs text-white/30">
                512x512 PNG recommended. Image will be resized automatically.
              </p>
            </div>
          </div>
        </div>

        {/* Theme and Background Colors */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-white/40 mb-1">
              Theme Color
            </label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={form.pwaThemeColor}
                onChange={(e) => handleChange("pwaThemeColor", e.target.value)}
                className="w-10 h-10 rounded cursor-pointer bg-transparent border border-white/10"
              />
              <input
                type="text"
                value={form.pwaThemeColor}
                onChange={(e) => handleChange("pwaThemeColor", e.target.value)}
                className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-white text-sm
                           focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/30"
                placeholder="#06b6d4"
              />
            </div>
            <p className="text-xs text-white/30 mt-1">Browser toolbar color</p>
          </div>
          <div>
            <label className="block text-xs text-white/40 mb-1">
              Background Color
            </label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={form.pwaBackgroundColor}
                onChange={(e) =>
                  handleChange("pwaBackgroundColor", e.target.value)
                }
                className="w-10 h-10 rounded cursor-pointer bg-transparent border border-white/10"
              />
              <input
                type="text"
                value={form.pwaBackgroundColor}
                onChange={(e) =>
                  handleChange("pwaBackgroundColor", e.target.value)
                }
                className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-white text-sm
                           focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/30"
                placeholder="#0f172a"
              />
            </div>
            <p className="text-xs text-white/30 mt-1">Splash screen color</p>
          </div>
        </div>
      </div>

      {/* Save Button */}
      <div className="flex items-center gap-4 pt-2">
        <button
          onClick={handleSave}
          disabled={saving}
          className="px-6 py-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed
                     text-white rounded-lg text-sm font-medium transition-colors"
        >
          {saving ? "Saving..." : "Save Changes"}
        </button>
        {saved && <p className="text-cyan-400 text-sm">Saved</p>}
        {error && <p className="text-red-400 text-sm">{error}</p>}
      </div>
    </div>
  );
}
