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
import { Camera, LayoutGrid, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { errorText } from "@/lib/uploadErrors";
import { checkCustomizationTextSafety } from "@/lib/profileCustomization";
import { FacebookProfileAddonsDialog } from "@/components/FacebookProfileAddonsDialog";
import { extractFacebookPageAddons, FACEBOOK_PAGE_ADDONS_KEY } from "@/lib/facebookProfileAddons";
import { VIDEO_TEMPLATES_KEY } from "@/lib/videoTemplates";

export const LINK_FIELDS = [
  { key: "tiktok", label: "TikTok", placeholder: "https://tiktok.com/@you" },
  { key: "instagram", label: "Instagram", placeholder: "https://instagram.com/you" },
  { key: "youtube", label: "YouTube", placeholder: "https://youtube.com/@you" },
  { key: "x", label: "X", placeholder: "https://x.com/you" },
  { key: "website", label: "Website", placeholder: "https://yoursite.com" },
] as const;

/** Only allow http(s) links; add https:// when missing. */
export function normalizeLink(v: string): string | null {
  const t = v.trim();
  if (!t) return null;
  const u = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const p = new URL(u);
    return p.protocol === "http:" || p.protocol === "https:" ? p.toString() : null;
  } catch {
    return null;
  }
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
  const [preview, setPreview] = useState<string | null>(null);
  const [showLiked, setShowLiked] = useState(true);
  const [photo, setPhoto] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [fbAddonsOpen, setFbAddonsOpen] = useState(false);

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
    if (!open) {
      revokePreviewObjectUrl();
      return;
    }
    let alive = true;
    const { profile: p, name } = profileSnapshotRef.current;
    revokePreviewObjectUrl();
    setDisplayName(p?.display_name || name || "");
    setBio(p?.bio || "");
    setLinks({ ...(p?.links ?? {}) });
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
    const cleanLinks: Record<string, unknown> = {};
    const existingRawLinks = auth.profile?.links as Record<string, unknown> | null | undefined;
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
    for (const f of LINK_FIELDS) {
      const raw = (links[f.key] ?? "").trim();
      if (!raw) continue;
      const n = normalizeLink(raw);
      if (!n) {
        toast.error(`Invalid ${f.label} link`);
        return;
      }
      cleanLinks[f.key] = n;
    }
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
                {LINK_FIELDS.map((f) => (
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
