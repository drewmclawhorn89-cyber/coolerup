/* eslint-disable react-refresh/only-export-components */
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, refreshProfile } from "@/hooks/useAuth";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Camera, Check, Copy, LayoutGrid, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { errorText } from "@/lib/uploadErrors";
import { checkCustomizationTextSafety } from "@/lib/profileCustomization";
import { FacebookProfileAddonsDialog } from "@/components/FacebookProfileAddonsDialog";
import { extractFacebookPageAddons, FACEBOOK_PAGE_ADDONS_KEY } from "@/lib/facebookProfileAddons";
import { VIDEO_TEMPLATES_KEY } from "@/lib/videoTemplates";
import { safeCopyText } from "@/lib/browserSafe";
import { profileShareUrl } from "@/lib/siteIdentity";

export const LINK_FIELDS = [
  { key: "tiktok", label: "TikTok", placeholder: "https://tiktok.com/@you" },
  { key: "instagram", label: "Instagram", placeholder: "https://instagram.com/you" },
  { key: "youtube", label: "YouTube", placeholder: "https://youtube.com/@you" },
  { key: "snapchat", label: "Snapchat", placeholder: "https://snapchat.com/add/you" },
  { key: "facebook", label: "Facebook", placeholder: "https://facebook.com/you" },
  { key: "x", label: "X", placeholder: "https://x.com/you" },
  { key: "website", label: "Website", placeholder: "https://yoursite.com" },
] as const;

export type LinkFieldKey = (typeof LINK_FIELDS)[number]["key"];

/** Only allow http(s) links; add https:// when missing. */
export function normalizeLink(v: string): string | null {
  const t = v.trim();
  if (!t) return null;
  if (/^(javascript|data|vbscript|file|blob|about):/i.test(t)) return null;
  const u = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const p = new URL(u);
    if (p.protocol !== "http:" && p.protocol !== "https:") return null;
    if (!p.hostname.includes(".")) return null;
    return p.toString();
  } catch {
    return null;
  }
}

/** Expand @handles for supported social platforms before http(s) validation. */
export function normalizeSocialLink(key: LinkFieldKey, v: string): string | null {
  const t = v.trim();
  if (!t) return null;
  if (t.startsWith("@")) {
    const handle = t.slice(1).trim();
    if (!handle || /[\s/?#]/.test(handle)) return null;
    if (key === "snapchat") {
      return normalizeLink(`https://www.snapchat.com/add/${encodeURIComponent(handle)}`);
    }
    if (key === "facebook") {
      return normalizeLink(`https://www.facebook.com/${encodeURIComponent(handle)}`);
    }
    if (key === "tiktok") {
      return normalizeLink(`https://www.tiktok.com/@${encodeURIComponent(handle)}`);
    }
    if (key === "instagram") {
      return normalizeLink(`https://www.instagram.com/${encodeURIComponent(handle)}`);
    }
    if (key === "youtube") {
      return normalizeLink(`https://www.youtube.com/@${encodeURIComponent(handle)}`);
    }
    if (key === "x") {
      return normalizeLink(`https://x.com/${encodeURIComponent(handle)}`);
    }
  }
  return normalizeLink(t);
}

export type ProfileWebsiteInput = { url: string; label: string };

/** Derive a clean display label from a website URL when no custom label is provided. */
export function fallbackWebsiteLabel(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./i, "");
    return host || "Website";
  } catch {
    return "Website";
  }
}

/** Read primary `website` + any extra entries in `websites` from stored profile links. */
export function extractProfileWebsites(
  rawLinks: Record<string, unknown> | null | undefined,
): ProfileWebsiteInput[] {
  if (!rawLinks || typeof rawLinks !== "object") return [];
  const items: ProfileWebsiteInput[] = [];
  const primaryUrl = typeof rawLinks["website"] === "string" ? rawLinks["website"].trim() : "";
  const primaryLabel =
    typeof rawLinks["website_label"] === "string" ? rawLinks["website_label"].trim() : "";
  if (primaryUrl) {
    items.push({ url: primaryUrl, label: primaryLabel });
  }
  const extra = rawLinks["websites"];
  if (Array.isArray(extra)) {
    for (const entry of extra) {
      if (typeof entry === "string") {
        const u = entry.trim();
        if (u) items.push({ url: u, label: "" });
      } else if (entry && typeof entry === "object") {
        const obj = entry as Record<string, unknown>;
        const u = typeof obj["url"] === "string" ? obj["url"].trim() : "";
        const l = typeof obj["label"] === "string" ? obj["label"].trim() : "";
        if (u) items.push({ url: u, label: l });
      }
    }
  }
  return items;
}

/** Validate link updates while preserving non-link profile metadata keys. */
export function mergeProfileLinks(
  existingRawLinks: Record<string, unknown> | null | undefined,
  updates: Partial<Record<LinkFieldKey, string>>,
  websiteEntries?: Array<{ url: string; label?: string }>,
): { links: Record<string, unknown> } | { error: string } {
  const cleanLinks: Record<string, unknown> = {};
  if (existingRawLinks && typeof existingRawLinks === "object") {
    if (existingRawLinks["_customization"] !== undefined) {
      cleanLinks["_customization"] = existingRawLinks["_customization"];
    }
    if (existingRawLinks["_backgrounds"] !== undefined) {
      cleanLinks["_backgrounds"] = existingRawLinks["_backgrounds"];
    }
    if (existingRawLinks[FACEBOOK_PAGE_ADDONS_KEY] !== undefined) {
      cleanLinks[FACEBOOK_PAGE_ADDONS_KEY] = existingRawLinks[FACEBOOK_PAGE_ADDONS_KEY];
    }
    if (existingRawLinks[VIDEO_TEMPLATES_KEY] !== undefined) {
      cleanLinks[VIDEO_TEMPLATES_KEY] = existingRawLinks[VIDEO_TEMPLATES_KEY];
    }
  }
  const manageWebsitesList = Array.isArray(websiteEntries);
  for (const f of LINK_FIELDS) {
    if (manageWebsitesList && f.key === "website") continue;
    const hasUpdate = Object.prototype.hasOwnProperty.call(updates, f.key);
    const source = hasUpdate ? (updates[f.key] ?? "") : existingRawLinks?.[f.key];
    const raw = typeof source === "string" ? source.trim() : "";
    if (!raw) continue;
    if (!hasUpdate) {
      const existingValid = normalizeLink(raw);
      if (existingValid) cleanLinks[f.key] = existingValid;
      continue;
    }
    const n = normalizeSocialLink(f.key, raw);
    if (!n) {
      return { error: `Invalid ${f.label} link` };
    }
    cleanLinks[f.key] = n;
  }

  if (manageWebsitesList) {
    const cleanedWebsites: ProfileWebsiteInput[] = [];
    for (let i = 0; i < websiteEntries.length; i += 1) {
      const rawUrl = (websiteEntries[i]?.url ?? "").trim();
      const rawLabel = (websiteEntries[i]?.label ?? "").trim().slice(0, 40);
      if (!rawUrl && !rawLabel) continue;
      if (!rawUrl) {
        return { error: `Enter a URL for Website ${i + 1}` };
      }
      const normalized = normalizeLink(rawUrl);
      if (!normalized) {
        return { error: i === 0 ? "Invalid Website link" : `Invalid Website ${i + 1} link` };
      }
      if (rawLabel) {
        const labelSafety = checkCustomizationTextSafety(rawLabel, "website label");
        if (!labelSafety.safe) {
          return { error: labelSafety.reason || "Website label contains blocked words" };
        }
      }
      cleanedWebsites.push({ url: normalized, label: rawLabel });
    }
    const first = cleanedWebsites[0];
    if (first) {
      cleanLinks["website"] = first.url;
      if (first.label) {
        cleanLinks["website_label"] = first.label;
      }
      if (cleanedWebsites.length > 1) {
        cleanLinks["websites"] = cleanedWebsites
          .slice(1)
          .map((w) => (w.label ? { url: w.url, label: w.label } : { url: w.url }));
      }
    }
  } else {
    const preserveLabel =
      typeof existingRawLinks?.["website_label"] === "string"
        ? existingRawLinks["website_label"].trim().slice(0, 40)
        : "";
    if (
      typeof cleanLinks["website"] === "string" &&
      preserveLabel &&
      checkCustomizationTextSafety(preserveLabel, "website label").safe
    ) {
      cleanLinks["website_label"] = preserveLabel;
    }
    const existingExtras = existingRawLinks?.["websites"];
    if (Array.isArray(existingExtras)) {
      const preservedExtras: Array<{ url: string; label?: string }> = [];
      for (const entry of existingExtras) {
        if (typeof entry === "string") {
          const valid = normalizeLink(entry);
          if (valid) preservedExtras.push({ url: valid });
        } else if (entry && typeof entry === "object") {
          const obj = entry as Record<string, unknown>;
          const valid = typeof obj["url"] === "string" ? normalizeLink(obj["url"]) : null;
          const lbl = typeof obj["label"] === "string" ? obj["label"].trim().slice(0, 40) : "";
          if (valid) {
            preservedExtras.push(
              lbl && checkCustomizationTextSafety(lbl, "website label").safe
                ? { url: valid, label: lbl }
                : { url: valid },
            );
          }
        }
      }
      if (preservedExtras.length > 0) {
        cleanLinks["websites"] = preservedExtras;
      }
    }
  }
  return { links: cleanLinks };
}

const AVATAR_PREFIX = "avatars:";

/** Turn a stored avatar reference into a viewable URL (signed, 6h). */
export async function resolveAvatarUrl(url: string | null | undefined) {
  if (!url) return null;
  if (!url.startsWith(AVATAR_PREFIX)) return url;
  const { data } = await supabase.storage
    .from("avatars")
    .createSignedUrl(url.slice(AVATAR_PREFIX.length), 60 * 60 * 6);
  return data?.signedUrl ?? null;
}

export function EditProfileDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const auth = useAuth();
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [links, setLinks] = useState<Record<string, string>>({});
  const [websiteEntries, setWebsiteEntries] = useState<ProfileWebsiteInput[]>([
    { url: "", label: "" },
  ]);
  const [preview, setPreview] = useState<string | null>(null);
  const [showLiked, setShowLiked] = useState(true);
  const [photo, setPhoto] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [fbAddonsOpen, setFbAddonsOpen] = useState(false);
  const [copiedProfileLink, setCopiedProfileLink] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const revokePreviewObjectUrl = () => {
    if (previewObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = null;
    }
  };

  const profileSnapshotRef = useRef({ profile: auth.profile, name: auth.name });
  profileSnapshotRef.current = { profile: auth.profile, name: auth.name };
  const profileId = auth.profile?.id ?? null;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      revokePreviewObjectUrl();
      setCopiedProfileLink(false);
      return;
    }
    let alive = true;
    const { profile: p, name } = profileSnapshotRef.current;
    revokePreviewObjectUrl();
    setDisplayName(p?.display_name || name || "");
    setBio(p?.bio || "");
    setLinks({ ...(p?.links ?? {}) });
    const existingWebsites = extractProfileWebsites(
      p?.links as Record<string, unknown> | null | undefined,
    );
    setWebsiteEntries(existingWebsites.length > 0 ? existingWebsites : [{ url: "", label: "" }]);
    setShowLiked(p?.show_liked !== false);
    setPhoto(null);
    resolveAvatarUrl(p?.avatar_url)
      .then((u) => {
        if (alive) setPreview(u);
      })
      .catch(() => {
        if (alive) setPreview(null);
      });
    return () => {
      alive = false;
      revokePreviewObjectUrl();
    };
  }, [open, profileId]);

  const pickPhoto = (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Pick an image file");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Photos must be under 5 MB");
      return;
    }
    revokePreviewObjectUrl();
    const objectUrl = URL.createObjectURL(file);
    previewObjectUrlRef.current = objectUrl;
    setPhoto(file);
    setPreview(objectUrl);
  };

  const save = async () => {
    if (!auth.user || !auth.profile) return;
    const name = displayName.trim();
    if (name.length > 60) {
      toast.error("Display name must be 60 characters or less");
      return;
    }
    if (bio.length > 160) {
      toast.error("Bio must be 160 characters or less");
      return;
    }
    const bioSafety = checkCustomizationTextSafety(bio, "bio");
    if (!bioSafety.safe) {
      toast.error(bioSafety.reason || "Bio contains blocked words");
      return;
    }
    const linkUpdates = Object.fromEntries(
      LINK_FIELDS.filter((f) => f.key !== "website").map((f) => [f.key, links[f.key] ?? ""]),
    ) as Partial<Record<LinkFieldKey, string>>;
    const merged = mergeProfileLinks(
      auth.profile?.links as Record<string, unknown> | null | undefined,
      linkUpdates,
      websiteEntries,
    );
    if ("error" in merged) {
      toast.error(merged.error);
      return;
    }
    const cleanLinks = merged.links;
    setSaving(true);
    try {
      let avatarUrl = auth.profile.avatar_url;
      if (photo) {
        const ext = photo.name.split(".").pop() || "jpg";
        const path = `${auth.user.id}/avatar.${ext}`;
        const { error: upErr } = await supabase.storage
          .from("avatars")
          .upload(path, photo, { contentType: photo.type, upsert: true });
        if (upErr) throw upErr;
        avatarUrl = AVATAR_PREFIX + path;
      }
      const { error } = await supabase
        .from("profiles")
        .update({
          display_name: name || null,
          bio: bio.trim() || null,
          avatar_url: avatarUrl,
          links: cleanLinks as never,
          show_liked: showLiked,
        })
        .eq("id", auth.user.id);
      if (error) throw error;
      refreshProfile();
      toast.success("Profile updated");
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e) || "Couldn't save your profile");
    } finally {
      setSaving(false);
    }
  };

  const coolerupProfileUrl = auth.handle ? profileShareUrl(auth.handle) : "";

  const copyCoolerupLink = async () => {
    if (!coolerupProfileUrl) return;
    const ok = await safeCopyText(coolerupProfileUrl);
    if (!ok) {
      toast.error("Couldn't copy your profile link");
      return;
    }
    setCopiedProfileLink(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedProfileLink(false), 2000);
    toast.success("Coolerup link copied! Paste it on Facebook or anywhere.");
  };

  const initial = (displayName || auth.handle || "?").charAt(0).toUpperCase() || "?";

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-sm flex-col gap-0 overflow-hidden overscroll-none border-white/15 bg-zinc-950 p-0 text-white">
          <DialogHeader className="shrink-0 touch-none border-b border-white/10 px-5 py-4 pr-11">
            <DialogTitle>Edit profile</DialogTitle>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain touch-pan-y px-5 py-4">
            <div className="flex min-w-0 flex-col items-center gap-4">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="group relative h-24 w-24 overflow-hidden rounded-full bg-primary text-3xl uppercase text-primary-foreground"
              >
                {preview ? (
                  <img src={preview} alt="Profile photo" className="h-full w-full object-cover" />
                ) : (
                  <span className="flex h-full w-full items-center justify-center">{initial}</span>
                )}
                <span className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition group-hover:opacity-100">
                  <Camera className="h-6 w-6 text-white" />
                </span>
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => pickPhoto(e.target.files?.[0] ?? null)}
              />

              <div className="w-full space-y-3">
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">Display name</label>
                  <Input
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    maxLength={60}
                    placeholder="Your name"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    Bio <span className="opacity-60">({bio.length}/160)</span>
                  </label>
                  <Textarea
                    value={bio}
                    onChange={(e) => setBio(e.target.value.slice(0, 160))}
                    rows={3}
                    placeholder="Tell people a little about you"
                  />
                </div>
                {coolerupProfileUrl && (
                  <div className="rounded-lg border border-white/15 bg-white/[0.03] p-3">
                    <label className="mb-1 block text-xs font-medium text-white/80">
                      Your Coolerup link
                    </label>
                    <div className="flex items-center gap-2">
                      <Input
                        readOnly
                        value={coolerupProfileUrl}
                        onClick={(e) => e.currentTarget.select()}
                        aria-label="Your Coolerup profile link"
                        className="h-9 text-xs text-white/90"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void copyCoolerupLink()}
                        className="shrink-0 border-white/25"
                      >
                        {copiedProfileLink ? (
                          <>
                            <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-400" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="mr-1.5 h-3.5 w-3.5" /> Copy
                          </>
                        )}
                      </Button>
                    </div>
                    <p className="mt-1.5 text-[11px] text-muted-foreground">
                      Paste this link on Facebook, Instagram, Snapchat, or anywhere else.
                    </p>
                  </div>
                )}
                {LINK_FIELDS.filter((f) => f.key !== "website").map((f) => (
                  <div key={f.key}>
                    <label className="mb-1 block text-xs text-muted-foreground">{f.label}</label>
                    <Input
                      value={links[f.key] ?? ""}
                      onChange={(e) => setLinks((l) => ({ ...l, [f.key]: e.target.value }))}
                      maxLength={200}
                      inputMode="url"
                      placeholder={f.placeholder}
                    />
                  </div>
                ))}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs text-muted-foreground">Websites</label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setWebsiteEntries((prev) => [...prev, { url: "", label: "" }])}
                      className="h-7 gap-1 border-white/25 px-2.5 text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add a website
                    </Button>
                  </div>
                  <div className="space-y-2">
                    {websiteEntries.map((entry, idx) => (
                      <div
                        key={idx}
                        className="space-y-1.5 rounded-lg border border-white/10 bg-white/[0.02] p-2.5"
                      >
                        <div className="flex items-center gap-2">
                          <Input
                            value={entry.url}
                            onChange={(e) =>
                              setWebsiteEntries((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, url: e.target.value } : item,
                                ),
                              )
                            }
                            maxLength={200}
                            inputMode="url"
                            aria-label={idx === 0 ? "Website URL" : `Website ${idx + 1} URL`}
                            placeholder="https://yoursite.com"
                          />
                          {(websiteEntries.length > 1 || entry.url || entry.label) && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() =>
                                setWebsiteEntries((prev) =>
                                  prev.length <= 1
                                    ? [{ url: "", label: "" }]
                                    : prev.filter((_, i) => i !== idx),
                                )
                              }
                              aria-label={`Remove website ${idx + 1}`}
                              className="h-9 w-9 shrink-0 text-white/60 hover:text-white"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                        <Input
                          value={entry.label}
                          onChange={(e) =>
                            setWebsiteEntries((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, label: e.target.value.slice(0, 40) } : item,
                              ),
                            )
                          }
                          maxLength={40}
                          aria-label={idx === 0 ? "Website label" : `Website ${idx + 1} label`}
                          placeholder="Label (optional, e.g. My Shop)"
                          className="h-8 text-xs"
                        />
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex items-start justify-between gap-3 rounded-lg border border-border p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">Show liked videos</p>
                    <p className="text-xs text-muted-foreground">
                      Let people see the videos you've liked on your profile.
                    </p>
                  </div>
                  <Switch
                    checked={showLiked}
                    onCheckedChange={setShowLiked}
                    aria-label="Show liked videos on your profile"
                  />
                </div>
                <p className="text-xs text-muted-foreground">Username: @{auth.handle}</p>
              </div>

              {auth.user?.id && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    onOpenChange(false);
                    setFbAddonsOpen(true);
                  }}
                  className="min-h-[44px] w-full gap-2 border-white/25"
                >
                  <LayoutGrid className="h-4 w-4 text-[#2563EB]" />
                  Add to Page (Intro, Hobbies, Life events)
                </Button>
              )}

              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  onOpenChange(false);
                  void navigate({ to: "/customize-profile" as never });
                }}
                className="min-h-[44px] w-full gap-2 border-white/25"
              >
                <Sparkles className="h-4 w-4 text-[#fe2c55]" />
                Customize Profile
              </Button>
            </div>
          </div>

          <div className="shrink-0 touch-none border-t border-white/10 bg-zinc-950 px-5 py-3">
            <Button onClick={save} disabled={saving} className="min-h-[44px] w-full">
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {auth.user?.id && (
        <FacebookProfileAddonsDialog
          open={fbAddonsOpen}
          onOpenChange={setFbAddonsOpen}
          userId={auth.user.id}
          initialAddons={extractFacebookPageAddons(auth.profile?.links)}
        />
      )}
    </>
  );
}
