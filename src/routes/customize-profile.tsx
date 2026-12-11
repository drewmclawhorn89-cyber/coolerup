import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  ArrowLeft,
  Check,
  Eye,
  Film,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Music,
  Palette,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Type,
  Upload,
  Users,
  Video as VideoIcon,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ProfilePreviewSurface } from "@/components/ProfilePreviewSurface";
import { ProfileSongPlayer } from "@/components/ProfileSongPlayer";
import { resolveAvatarUrl } from "@/components/EditProfileDialog";
import { useAuth } from "@/hooks/useAuth";
import {
  fetchUserGalleryMedia,
  isVideoCoverFile,
  resolveProfileCoverUrl,
  uploadProfileCover,
  type GalleryMediaItem,
} from "@/lib/profileCover";
import {
  BIO_FONT_OPTIONS,
  MAX_BACKGROUND_IMAGE_BYTES,
  MAX_BACKGROUND_VIDEO_BYTES,
  MAX_TOP_FRIENDS,
  checkCustomizationTextSafety,
  createDefaultCustomization,
  fetchMyProfileBackgrounds,
  fetchProfileCustomization,
  fetchTopFriendProfiles,
  normalizeHexColor,
  resetProfileCustomization,
  saveProfileCustomization,
  searchFriendsForTop8,
  uploadProfileBackground,
  validateYouTubeMusicUrl,
  type BackgroundType,
  type BioFont,
  type LayoutStyle,
  type ProfileCustomization,
  type SavedProfileBackground,
  type TopFriendProfile,
} from "@/lib/profileCustomization";
import { normaliseHandle } from "@/lib/safety";

export const Route = createFileRoute("/customize-profile")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Customize Profile — Coolerup" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: CustomizeProfilePage,
});

function CustomizeProfilePage() {
  const auth = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const [draft, setDraft] = useState<ProfileCustomization>(() => createDefaultCustomization(""));
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [bannerPreviewUrl, setBannerPreviewUrl] = useState<string | null>(null);

  const [savedBackgrounds, setSavedBackgrounds] = useState<SavedProfileBackground[]>([]);
  const [galleryMedia, setGalleryMedia] = useState<GalleryMediaItem[]>([]);
  const [topFriendProfiles, setTopFriendProfiles] = useState<TopFriendProfile[]>([]);
  const [friendQuery, setFriendQuery] = useState("");
  const [friendResults, setFriendResults] = useState<TopFriendProfile[]>([]);
  const [searchingFriends, setSearchingFriends] = useState(false);

  const bgImageInputRef = useRef<HTMLInputElement>(null);
  const bgVideoInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!auth.ready) return;
    if (!auth.user?.id) {
      setLoading(false);
      return;
    }

    let alive = true;
    const uid = auth.user.id;
    const handle = auth.handle ?? "";
    setLoading(true);

    void Promise.all([
      fetchProfileCustomization(uid),
      fetchMyProfileBackgrounds(uid),
      handle ? fetchUserGalleryMedia(handle, uid) : Promise.resolve([]),
      resolveAvatarUrl(auth.profile?.avatar_url),
    ])
      .then(async ([cust, bgs, gallery, av]) => {
        if (!alive) return;
        setDraft({ ...cust, user_id: uid });
        setSavedBackgrounds(bgs);
        setGalleryMedia(gallery);
        setAvatarUrl(av);
        if (cust.top_friends.length > 0) {
          const friends = await fetchTopFriendProfiles(cust.top_friends);
          if (alive) setTopFriendProfiles(friends);
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [auth.ready, auth.user?.id, auth.handle, auth.profile?.avatar_url]);

  useEffect(() => {
    let alive = true;
    if (!draft.banner_image_url) {
      setBannerPreviewUrl(null);
      return;
    }
    void resolveProfileCoverUrl(draft.banner_image_url).then((u) => {
      if (alive) setBannerPreviewUrl(u ?? draft.banner_image_url);
    });
    return () => {
      alive = false;
    };
  }, [draft.banner_image_url]);

  useEffect(() => {
    if (!draft.show_top_friends || !auth.user?.id) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      setSearchingFriends(true);
      void searchFriendsForTop8(friendQuery, auth.handle)
        .then((rows) => {
          if (alive) setFriendResults(rows);
        })
        .finally(() => {
          if (alive) setSearchingFriends(false);
        });
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [friendQuery, draft.show_top_friends, auth.user?.id, auth.handle]);

  const handleUploadBgImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (!file || !auth.user?.id) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please pick an image file");
      return;
    }
    if (file.size > MAX_BACKGROUND_IMAGE_BYTES) {
      toast.error("Background image must be under 10 MB");
      return;
    }
    setUploadingMedia("bg-image");
    try {
      const url = await uploadProfileBackground(auth.user.id, file, {
        fileName: file.name,
        contentType: file.type,
      });
      setDraft((prev) => ({
        ...prev,
        background_type: "image",
        background_value: url,
      }));
      setSavedBackgrounds(await fetchMyProfileBackgrounds(auth.user.id));
      toast.success("Background image uploaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't upload background image");
    } finally {
      setUploadingMedia(null);
    }
  };

  const handleUploadBgVideo = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (!file || !auth.user?.id) return;
    if (!isVideoCoverFile(file)) {
      toast.error("Please pick a video file (MP4, MOV, WebM)");
      return;
    }
    if (file.size > MAX_BACKGROUND_VIDEO_BYTES) {
      toast.error("Background video must be under 50 MB");
      return;
    }
    setUploadingMedia("bg-video");
    try {
      const url = await uploadProfileBackground(auth.user.id, file, {
        fileName: file.name,
        contentType: file.type,
      });
      setDraft((prev) => ({
        ...prev,
        background_type: "video",
        background_value: url,
      }));
      setSavedBackgrounds(await fetchMyProfileBackgrounds(auth.user.id));
      toast.success("Background video uploaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't upload background video");
    } finally {
      setUploadingMedia(null);
    }
  };

  const handleUploadBanner = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (!file || !auth.user?.id) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please pick an image file for your banner");
      return;
    }
    if (file.size > MAX_BACKGROUND_IMAGE_BYTES) {
      toast.error("Banner image must be under 10 MB");
      return;
    }
    setUploadingMedia("banner");
    try {
      const url = await uploadProfileCover(auth.user.id, file, {
        fileName: file.name,
        contentType: file.type,
      });
      setDraft((prev) => ({ ...prev, banner_image_url: url }));
      toast.success("Banner uploaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't upload banner");
    } finally {
      setUploadingMedia(null);
    }
  };

  const toggleTopFriend = (friend: TopFriendProfile) => {
    const clean = normaliseHandle(friend.handle);
    if (!clean) return;
    const exists = draft.top_friends.includes(clean);
    if (exists) {
      setDraft((prev) => ({
        ...prev,
        top_friends: prev.top_friends.filter((h) => h !== clean),
      }));
      setTopFriendProfiles((prev) => prev.filter((p) => normaliseHandle(p.handle) !== clean));
      return;
    }
    if (draft.top_friends.length >= MAX_TOP_FRIENDS) {
      toast.error("Top Friends can include up to 8 friends");
      return;
    }
    setDraft((prev) => ({
      ...prev,
      top_friends: [...prev.top_friends, clean],
    }));
    setTopFriendProfiles((prev) => {
      if (prev.some((p) => normaliseHandle(p.handle) === clean)) return prev;
      return [...prev, friend];
    });
  };

  const handleSave = async () => {
    if (!auth.user?.id || saving) return;

    const songUrlCheck = validateYouTubeMusicUrl(draft.profile_song_url ?? "");
    if (!songUrlCheck.valid) {
      toast.error(songUrlCheck.error || "Paste a valid YouTube Music link");
      return;
    }
    if (songUrlCheck.normalizedUrl && !(draft.profile_song_name ?? "").trim()) {
      toast.error("Add a song name for your profile song");
      return;
    }
    const songSafety = checkCustomizationTextSafety(draft.profile_song_name, "song name");
    if (!songSafety.safe) {
      toast.error(songSafety.reason || "Song name isn't allowed");
      return;
    }

    setSaving(true);
    try {
      const res = await saveProfileCustomization(auth.user.id, {
        ...draft,
        profile_song_url: songUrlCheck.normalizedUrl,
      });
      if (!res.ok) {
        toast.error(res.error || "Couldn't save profile customization");
        return;
      }
      if (res.data) setDraft(res.data);
      toast.success("Profile customization saved");
      if (auth.handle) {
        void navigate({ to: "/u/$username", params: { username: auth.handle } });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleResetToDefault = async () => {
    if (!auth.user?.id || saving) return;
    setSaving(true);
    try {
      const res = await resetProfileCustomization(auth.user.id);
      if (!res.ok) {
        toast.error(res.error || "Couldn't reset profile");
        return;
      }
      setDraft(createDefaultCustomization(auth.user.id));
      setTopFriendProfiles([]);
      toast.success("Reset to default black");
    } finally {
      setSaving(false);
    }
  };

  if (!auth.ready || loading) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background text-sm text-white/75">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading profile studio…
      </main>
    );
  }

  if (!auth.user) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-6 text-center text-white">
        <h1 className="text-xl font-bold">Sign in to customize your profile</h1>
        <Button type="button" onClick={() => void auth.signIn()} className="min-h-[44px]">
          Sign in
        </Button>
      </main>
    );
  }

  const backTarget = auth.handle ? `/u/${auth.handle}` : "/";
  const galleryVideos = galleryMedia.filter((m) => m.kind === "video");
  const galleryImages = galleryMedia.filter((m) => m.kind === "image");
  const songUrlCheck = validateYouTubeMusicUrl(draft.profile_song_url ?? "");
  const savedVideoBgs = savedBackgrounds.filter((b) => b.media_type === "video");
  const savedImageBgs = savedBackgrounds.filter((b) => b.media_type === "image");

  return (
    <main className="min-h-dvh w-full bg-background pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] text-white">
      <div className="mx-auto max-w-3xl space-y-6 px-4">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div className="flex items-center gap-3">
            <Link
              to={backTarget as never}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-white/15 bg-zinc-900 text-white"
              aria-label="Back to profile"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div>
              <h1 className="flex items-center gap-2 text-lg font-bold">
                <Sparkles className="h-5 w-5 text-[#fe2c55]" aria-hidden />
                Customize Profile
              </h1>
              <p className="text-xs text-white/65">
                MySpace-style background, music, Top Friends, and layout for @{auth.handle}
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            onClick={() => setPreviewOpen(true)}
            className="min-h-[44px] gap-2 border-white/25 bg-zinc-900 text-white"
          >
            <Eye className="h-4 w-4" /> Preview
          </Button>
        </header>

        {/* 1. BACKGROUND */}
        <section className="space-y-4 rounded-2xl border border-white/15 bg-zinc-950 p-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold">
              <Palette className="h-4 w-4 text-[#fe2c55]" aria-hidden />
              Background
            </h2>
            <p className="text-xs text-white/60">
              Applies only to your profile page. Text gets a readability overlay automatically if
              needed.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(
              [
                ["color", "Color", Palette],
                ["image", "Image", ImageIcon],
                ["video", "Video", VideoIcon],
                ["default", "Default Black", RotateCcw],
              ] as Array<[BackgroundType, string, typeof Palette]>
            ).map(([type, label, Icon]) => {
              const active = draft.background_type === type;
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => {
                    if (type === "default") {
                      setDraft((prev) => ({
                        ...prev,
                        background_type: "default",
                        background_color: "#000000",
                        background_value: null,
                      }));
                    } else {
                      setDraft((prev) => ({ ...prev, background_type: type }));
                    }
                  }}
                  aria-pressed={active}
                  className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold ${
                    active
                      ? "border-[#fe2c55] bg-[#fe2c55]/20 text-white"
                      : "border-white/15 bg-black text-white/80"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {draft.background_type === "color" && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-black p-3">
              <label className="flex items-center gap-3 text-sm font-medium">
                <span>Pick background color</span>
                <input
                  type="color"
                  aria-label="Background Color"
                  value={normalizeHexColor(draft.background_color, "#000000")}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      background_type: "color",
                      background_color: normalizeHexColor(e.target.value, "#000000"),
                    }))
                  }
                  className="h-11 w-14 cursor-pointer rounded border border-white/20 bg-transparent p-1"
                />
              </label>
              <span className="rounded bg-zinc-900 px-2.5 py-1 font-mono text-xs uppercase text-white/80">
                {draft.background_color}
              </span>
            </div>
          )}

          {draft.background_type === "image" && (
            <div className="space-y-3 rounded-xl border border-white/10 bg-black p-3">
              <input
                ref={bgImageInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleUploadBgImage(e)}
              />
              <Button
                type="button"
                variant="outline"
                disabled={uploadingMedia !== null}
                onClick={() => bgImageInputRef.current?.click()}
                className="min-h-[44px] w-full justify-center gap-2 border-white/25 bg-zinc-900 text-white"
              >
                {uploadingMedia === "bg-image" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                Upload Picture Background
              </Button>

              {(savedImageBgs.length > 0 || galleryImages.length > 0) && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-white/70">Or pick a saved image</p>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {savedImageBgs.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            background_type: "image",
                            background_value: item.media_url,
                          }))
                        }
                        className={`relative aspect-video overflow-hidden rounded-lg border-2 ${
                          draft.background_value === item.media_url
                            ? "border-[#fe2c55]"
                            : "border-white/15"
                        }`}
                      >
                        <img
                          src={item.media_url}
                          alt="Saved background"
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                    {galleryImages.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            background_type: "image",
                            background_value: item.rawUrl,
                          }))
                        }
                        className={`relative aspect-video overflow-hidden rounded-lg border-2 ${
                          draft.background_value === item.rawUrl
                            ? "border-[#fe2c55]"
                            : "border-white/15"
                        }`}
                      >
                        <img
                          src={item.url}
                          alt={item.caption || "Gallery image"}
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {draft.background_type === "video" && (
            <div className="space-y-3 rounded-xl border border-white/10 bg-black p-3">
              <input
                ref={bgVideoInputRef}
                type="file"
                accept="video/*,.mp4,.mov,.webm,.m4v"
                className="hidden"
                onChange={(e) => void handleUploadBgVideo(e)}
              />
              <Button
                type="button"
                variant="outline"
                disabled={uploadingMedia !== null}
                onClick={() => bgVideoInputRef.current?.click()}
                className="min-h-[44px] w-full justify-center gap-2 border-white/25 bg-zinc-900 text-white"
              >
                {uploadingMedia === "bg-video" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <VideoIcon className="h-4 w-4" />
                )}
                Upload Video Background
              </Button>

              {(savedVideoBgs.length > 0 || galleryVideos.length > 0) && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-white/70">Or pick a video from Coolerup</p>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {savedVideoBgs.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            background_type: "video",
                            background_value: item.media_url,
                          }))
                        }
                        className={`relative aspect-video overflow-hidden rounded-lg border-2 bg-zinc-900 ${
                          draft.background_value === item.media_url
                            ? "border-[#fe2c55]"
                            : "border-white/15"
                        }`}
                      >
                        <video
                          src={item.media_url}
                          muted
                          playsInline
                          preload="metadata"
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                    {galleryVideos.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            background_type: "video",
                            background_value: item.rawUrl,
                          }))
                        }
                        className={`relative aspect-video overflow-hidden rounded-lg border-2 bg-zinc-900 ${
                          draft.background_value === item.rawUrl
                            ? "border-[#fe2c55]"
                            : "border-white/15"
                        }`}
                      >
                        <video
                          src={item.url}
                          muted
                          playsInline
                          preload="metadata"
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* 2. TEXT & BUTTONS */}
        <section className="space-y-4 rounded-2xl border border-white/15 bg-zinc-950 p-4">
          <div>
            <h2 className="text-base font-bold">Text &amp; Buttons</h2>
            <p className="text-xs text-white/60">
              Changes your profile text, Follow button, links, and highlights on your profile only.
              Buttons never change color on tap.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex min-h-[56px] items-center justify-between gap-3 rounded-xl border border-white/15 bg-black p-3">
              <div>
                <span className="block text-sm font-semibold">Text Color</span>
                <span className="font-mono text-xs uppercase text-white/60">
                  {draft.text_color}
                </span>
              </div>
              <input
                type="color"
                aria-label="Text Color"
                value={normalizeHexColor(draft.text_color, "#ffffff")}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    text_color: normalizeHexColor(e.target.value, "#ffffff"),
                  }))
                }
                className="h-11 w-14 cursor-pointer rounded border border-white/20 bg-transparent p-1"
              />
            </label>

            <label className="flex min-h-[56px] items-center justify-between gap-3 rounded-xl border border-white/15 bg-black p-3">
              <div>
                <span className="block text-sm font-semibold">Accent Color</span>
                <span className="font-mono text-xs uppercase text-white/60">
                  {draft.accent_color}
                </span>
              </div>
              <input
                type="color"
                aria-label="Accent Color"
                value={normalizeHexColor(draft.accent_color, "#fe2c55")}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    accent_color: normalizeHexColor(e.target.value, "#fe2c55"),
                  }))
                }
                className="h-11 w-14 cursor-pointer rounded border border-white/20 bg-transparent p-1"
              />
            </label>
          </div>
        </section>

        {/* 3. BANNER */}
        <section className="space-y-3 rounded-2xl border border-white/15 bg-zinc-950 p-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold">
              <ImageIcon className="h-4 w-4 text-[#fe2c55]" aria-hidden />
              Banner Image
            </h2>
            <p className="text-xs text-white/60">
              Wide banner at the top of your profile, MySpace &amp; YouTube style.
            </p>
          </div>

          <input
            ref={bannerInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void handleUploadBanner(e)}
          />

          {bannerPreviewUrl && (
            <div className="relative aspect-[16/6] w-full overflow-hidden rounded-xl border border-white/15 bg-black">
              <img
                src={bannerPreviewUrl}
                alt="Banner preview"
                className="h-full w-full object-cover"
              />
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={uploadingMedia !== null}
              onClick={() => bannerInputRef.current?.click()}
              className="min-h-[44px] gap-2 border-white/25 bg-black text-white"
            >
              {uploadingMedia === "banner" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Upload className="h-4 w-4" />
              )}
              {draft.banner_image_url ? "Change Banner" : "Upload Banner"}
            </Button>
            {draft.banner_image_url && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setDraft((prev) => ({ ...prev, banner_image_url: null }))}
                className="min-h-[44px] gap-2 border-white/20 bg-black text-white/80"
              >
                <Trash2 className="h-4 w-4" /> Remove Banner
              </Button>
            )}
          </div>
        </section>

        {/* 4. PROFILE SONG */}
        <section className="space-y-3 rounded-2xl border border-white/15 bg-zinc-950 p-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold">
              <Music className="h-4 w-4 text-[#fe2c55]" aria-hidden />
              Profile Song (YouTube Music)
            </h2>
            <p className="text-xs text-white/60">
              Shows “♫ Song Name” under your name. Never autoplays for visitors — sound stays off
              until they tap Play.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-white/70">Song Name</label>
              <Input
                value={draft.profile_song_name ?? ""}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, profile_song_name: e.target.value.slice(0, 140) }))
                }
                maxLength={140}
                placeholder="Song title - Artist"
                className="min-h-[44px] border-white/20 bg-black text-base text-white sm:text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-white/70">
                YouTube Music Link
              </label>
              <Input
                value={draft.profile_song_url ?? ""}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, profile_song_url: e.target.value.slice(0, 500) }))
                }
                inputMode="url"
                placeholder="https://music.youtube.com/watch?v=..."
                className="min-h-[44px] border-white/20 bg-black text-base text-white sm:text-sm"
              />
            </div>
          </div>

          {(draft.profile_song_url ?? "").trim() && !songUrlCheck.valid && (
            <p className="text-xs text-red-400">{songUrlCheck.error}</p>
          )}

          {songUrlCheck.valid &&
            songUrlCheck.normalizedUrl &&
            (draft.profile_song_name ?? "").trim() && (
              <div className="pt-1">
                <ProfileSongPlayer
                  songUrl={songUrlCheck.normalizedUrl}
                  songName={(draft.profile_song_name ?? "").trim()}
                  accentColor={draft.accent_color}
                  textColor={draft.text_color}
                />
              </div>
            )}
        </section>

        {/* 5. BIO FONT */}
        <section className="space-y-3 rounded-2xl border border-white/15 bg-zinc-950 p-4">
          <h2 className="flex items-center gap-2 text-base font-bold">
            <Type className="h-4 w-4 text-[#fe2c55]" aria-hidden />
            Bio Font
          </h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {BIO_FONT_OPTIONS.map((font) => {
              const active = draft.bio_font === font.id;
              return (
                <button
                  key={font.id}
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, bio_font: font.id as BioFont }))}
                  aria-pressed={active}
                  className={`flex min-h-[58px] flex-col items-start justify-center rounded-xl border p-2.5 text-left ${
                    active
                      ? "border-[#fe2c55] bg-[#fe2c55]/20 text-white"
                      : "border-white/15 bg-black text-white/80"
                  }`}
                >
                  <span className="text-xs font-bold">{font.label}</span>
                  <span className={`mt-0.5 text-[11px] opacity-80 ${font.className}`}>
                    {font.sample}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* 6. LAYOUT */}
        <section className="space-y-3 rounded-2xl border border-white/15 bg-zinc-950 p-4">
          <h2 className="flex items-center gap-2 text-base font-bold">
            <LayoutGrid className="h-4 w-4 text-[#fe2c55]" aria-hidden />
            Layout
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ["classic", "Classic Coolerup", "Normal header and full-width video grid."],
                [
                  "myspace",
                  "MySpace Style",
                  "Bio on left, videos on right, Top Friends row on top.",
                ],
              ] as Array<[LayoutStyle, string, string]>
            ).map(([style, title, desc]) => {
              const active = draft.layout_style === style;
              return (
                <button
                  key={style}
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, layout_style: style }))}
                  aria-pressed={active}
                  className={`flex min-h-[64px] flex-col items-start justify-center rounded-xl border p-3.5 text-left ${
                    active
                      ? "border-[#fe2c55] bg-[#fe2c55]/20 text-white"
                      : "border-white/15 bg-black text-white/80"
                  }`}
                >
                  <span className="text-sm font-bold">{title}</span>
                  <span className="mt-0.5 text-xs text-white/65">{desc}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* 7. TOP FRIENDS (MySpace Top 8) */}
        <section className="space-y-3 rounded-2xl border border-white/15 bg-zinc-950 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold">
                <Users className="h-4 w-4 text-[#fe2c55]" aria-hidden />
                Top Friends (Top 8)
              </h2>
              <p className="text-xs text-white/60">
                Pick up to 8 friends to showcase in a row on your profile.
              </p>
            </div>
            <Switch
              checked={draft.show_top_friends}
              onCheckedChange={(checked) =>
                setDraft((prev) => ({ ...prev, show_top_friends: checked }))
              }
              aria-label="Show Top Friends on your profile"
            />
          </div>

          {draft.show_top_friends && (
            <div className="space-y-3 rounded-xl border border-white/10 bg-black p-3">
              <div className="flex items-center justify-between text-xs text-white/75">
                <span>Selected friends</span>
                <span className="font-semibold tabular-nums">
                  {draft.top_friends.length} / {MAX_TOP_FRIENDS}
                </span>
              </div>

              {draft.top_friends.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {draft.top_friends.map((handle) => {
                    const prof = topFriendProfiles.find(
                      (p) => normaliseHandle(p.handle) === handle,
                    );
                    return (
                      <div
                        key={handle}
                        className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-zinc-900 px-3 py-1 text-xs font-medium text-white"
                      >
                        <span>{prof?.display_name || `@${handle}`}</span>
                        <button
                          type="button"
                          onClick={() =>
                            toggleTopFriend(
                              prof ?? {
                                user_id: "",
                                handle,
                                display_name: null,
                                avatar_url: null,
                              },
                            )
                          }
                          aria-label={`Remove @${handle} from Top Friends`}
                          className="rounded-full p-0.5 text-white/70"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/50" />
                <Input
                  value={friendQuery}
                  onChange={(e) => setFriendQuery(e.target.value)}
                  placeholder="Search creators by @username or name…"
                  className="min-h-[44px] border-white/20 bg-zinc-950 pl-9 text-base text-white sm:text-sm"
                />
              </div>

              <div className="max-h-56 space-y-1.5 overflow-y-auto">
                {searchingFriends ? (
                  <p className="py-3 text-center text-xs text-white/60">Searching…</p>
                ) : friendResults.length === 0 ? (
                  <p className="py-3 text-center text-xs text-white/60">No users found.</p>
                ) : (
                  friendResults.map((u) => {
                    const clean = normaliseHandle(u.handle);
                    const picked = draft.top_friends.includes(clean);
                    return (
                      <button
                        key={u.user_id}
                        type="button"
                        onClick={() => toggleTopFriend(u)}
                        className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left text-sm ${
                          picked
                            ? "border-[#fe2c55] bg-[#fe2c55]/15 text-white"
                            : "border-white/10 bg-zinc-950 text-white/85"
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold">
                            {u.display_name || `@${u.handle}`}
                          </p>
                          <p className="truncate text-xs text-white/60">@{u.handle}</p>
                        </div>
                        <span className="shrink-0 text-xs font-bold">
                          {picked ? (
                            <span className="inline-flex items-center gap-1 text-[#fe2c55]">
                              <Check className="h-4 w-4" /> Added
                            </span>
                          ) : (
                            "Add"
                          )}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Bottom fixed action bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/15 bg-black/95 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => void handleResetToDefault()}
            className="min-h-[44px] gap-1.5 border-white/25 bg-zinc-900 text-white"
          >
            <RotateCcw className="h-4 w-4" /> Reset to Default
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPreviewOpen(true)}
              className="min-h-[44px] gap-1.5 border-white/25 bg-zinc-900 text-white"
            >
              <Eye className="h-4 w-4" /> Preview
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="min-h-[44px] gap-1.5 bg-[#fe2c55] px-5 font-bold text-white"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save
            </Button>
          </div>
        </div>
      </div>

      {/* Live Preview Modal */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto border-white/15 bg-black text-white">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between text-white">
              <span>Profile Preview</span>
              <span className="text-xs font-normal text-white/60">
                {draft.layout_style === "myspace" ? "MySpace Style" : "Classic Coolerup"}
              </span>
            </DialogTitle>
          </DialogHeader>
          <ProfilePreviewSurface
            customization={draft}
            username={auth.handle ?? "you"}
            displayName={auth.profile?.display_name || auth.handle || "You"}
            bio={auth.profile?.bio ?? null}
            avatarUrl={avatarUrl}
            topFriends={topFriendProfiles}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPreviewOpen(false)}
              className="min-h-[44px] border-white/25 bg-zinc-900 text-white"
            >
              Keep Editing
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={() => {
                setPreviewOpen(false);
                void handleSave();
              }}
              className="min-h-[44px] bg-[#fe2c55] font-bold text-white"
            >
              Save Changes
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
}
