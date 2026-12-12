import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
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
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Type,
  Upload,
  Users,
  Video as VideoIcon,
  Volume2,
  VolumeX,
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
  isImageMediaFile,
  normalizeHexColor,
  resetProfileCustomization,
  resolveBackgroundMediaUrl,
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

function videoThumbSrc(url: string): string {
  if (!url || url.startsWith("blob:") || url.startsWith("data:") || url.includes("#")) {
    return url;
  }
  return `${url}#t=0.001`;
}

function ImageThumb({
  src,
  alt,
  className = "h-full w-full object-cover",
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-zinc-900 text-white/40">
        <ImageIcon className="h-5 w-5" aria-hidden />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

function VideoThumb({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-zinc-900 text-white/40">
        <Film className="h-5 w-5" aria-hidden />
      </div>
    );
  }

  return (
    <>
      <video
        src={videoThumbSrc(src)}
        muted
        playsInline
        preload="metadata"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute bottom-1 right-1 rounded bg-black/70 p-1 text-white/85"
      >
        <Film className="h-3 w-3" />
      </span>
    </>
  );
}

function FriendSearchAvatar({
  avatarUrl,
  handle,
  displayName,
}: {
  avatarUrl: string | null;
  handle: string;
  displayName: string | null;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    void resolveAvatarUrl(avatarUrl)
      .then((u) => {
        if (alive) setSrc(u);
      })
      .catch(() => {
        if (alive) setSrc(null);
      });
    return () => {
      alive = false;
    };
  }, [avatarUrl]);

  return (
    <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/15 bg-zinc-900 text-xs font-bold uppercase text-white">
      {src && !failed ? (
        <img
          src={src}
          alt={displayName || handle}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        (displayName || handle || "?").charAt(0)
      )}
    </div>
  );
}

function CustomizeProfilePage() {
  const auth = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const [draft, setDraft] = useState<ProfileCustomization>(() => createDefaultCustomization(""));
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [bannerPreviewUrl, setBannerPreviewUrl] = useState<string | null>(null);
  const [bannerFailed, setBannerFailed] = useState(false);
  const [bgPreviewUrl, setBgPreviewUrl] = useState<string | null>(null);
  const [bgPreviewFailed, setBgPreviewFailed] = useState(false);

  const [savedBackgrounds, setSavedBackgrounds] = useState<SavedProfileBackground[]>([]);
  const [galleryMedia, setGalleryMedia] = useState<GalleryMediaItem[]>([]);
  const [topFriendProfiles, setTopFriendProfiles] = useState<TopFriendProfile[]>([]);
  const [friendQuery, setFriendQuery] = useState("");
  const [friendResults, setFriendResults] = useState<TopFriendProfile[]>([]);
  const [searchingFriends, setSearchingFriends] = useState(false);

  const bgImageInputRef = useRef<HTMLInputElement>(null);
  const bgVideoInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);
  const selectedBgVideoRef = useRef<HTMLVideoElement>(null);
  const [selectedBgVideoMuted, setSelectedBgVideoMuted] = useState(true);
  const localObjectUrlsRef = useRef<string[]>([]);

  const trackLocalObjectUrl = (url: string) => {
    localObjectUrlsRef.current.push(url);
    return url;
  };

  useEffect(() => {
    return () => {
      for (const u of localObjectUrlsRef.current) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          /* ignore */
        }
      }
      localObjectUrlsRef.current = [];
    };
  }, []);

  const loadStudio = useCallback(async () => {
    if (!auth.ready) return;
    if (!auth.user?.id) {
      setLoading(false);
      return;
    }

    const uid = auth.user.id;
    const handle = auth.handle ?? "";
    setLoading(true);
    setLoadError(false);

    const [custRes, bgsRes, galleryRes, avRes] = await Promise.allSettled([
      fetchProfileCustomization(uid),
      fetchMyProfileBackgrounds(uid),
      handle ? fetchUserGalleryMedia(handle, uid) : Promise.resolve([]),
      resolveAvatarUrl(auth.profile?.avatar_url),
    ]);

    if (custRes.status === "fulfilled") {
      const cust = custRes.value;
      setDraft({ ...cust, user_id: uid });
      if (cust.top_friends.length > 0) {
        try {
          const friends = await fetchTopFriendProfiles(cust.top_friends);
          setTopFriendProfiles(friends);
        } catch {
          setTopFriendProfiles([]);
        }
      } else {
        setTopFriendProfiles([]);
      }
    } else {
      setLoadError(true);
      setDraft(createDefaultCustomization(uid));
    }

    if (bgsRes.status === "fulfilled") {
      setSavedBackgrounds(bgsRes.value);
    }
    if (galleryRes.status === "fulfilled") {
      setGalleryMedia(galleryRes.value);
    }
    if (avRes.status === "fulfilled") {
      setAvatarUrl(avRes.value);
    }

    setLoading(false);
  }, [auth.ready, auth.user?.id, auth.handle, auth.profile?.avatar_url]);

  useEffect(() => {
    void loadStudio();
  }, [loadStudio]);

  useEffect(() => {
    let alive = true;
    setBannerFailed(false);
    if (!draft.banner_image_url) {
      setBannerPreviewUrl(null);
      return;
    }
    if (/^(https?:|blob:|data:)/i.test(draft.banner_image_url)) {
      setBannerPreviewUrl(draft.banner_image_url);
      return;
    }
    void resolveProfileCoverUrl(draft.banner_image_url)
      .then((u) => {
        if (alive) setBannerPreviewUrl(u ?? draft.banner_image_url);
      })
      .catch(() => {
        if (alive) setBannerPreviewUrl(null);
      });
    return () => {
      alive = false;
    };
  }, [draft.banner_image_url]);

  useEffect(() => {
    let alive = true;
    setBgPreviewFailed(false);
    if (
      (draft.background_type !== "image" && draft.background_type !== "video") ||
      !draft.background_value
    ) {
      setBgPreviewUrl(null);
      return;
    }
    if (
      /^(https?:|blob:|data:)/i.test(draft.background_value) &&
      !draft.background_value.includes("/object/public/videos/")
    ) {
      setBgPreviewUrl(draft.background_value);
      return;
    }
    void resolveBackgroundMediaUrl(draft.background_value)
      .then((u) => {
        if (alive) setBgPreviewUrl(u);
      })
      .catch(() => {
        if (alive) setBgPreviewUrl(null);
      });
    return () => {
      alive = false;
    };
  }, [draft.background_type, draft.background_value]);

  useEffect(() => {
    if (!draft.show_top_friends || !auth.user?.id) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      setSearchingFriends(true);
      void searchFriendsForTop8(friendQuery, auth.handle)
        .then((rows) => {
          if (alive) setFriendResults(rows);
        })
        .catch(() => {
          if (alive) setFriendResults([]);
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
    if (!isImageMediaFile(file)) {
      toast.error("Please pick an image file");
      return;
    }
    if (file.size > MAX_BACKGROUND_IMAGE_BYTES) {
      toast.error("Background image must be under 10 MB");
      return;
    }
    const instantPreview =
      typeof URL.createObjectURL === "function"
        ? trackLocalObjectUrl(URL.createObjectURL(file))
        : null;
    if (instantPreview) {
      setBgPreviewFailed(false);
      setBgPreviewUrl(instantPreview);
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
    const instantPreview =
      typeof URL.createObjectURL === "function"
        ? trackLocalObjectUrl(URL.createObjectURL(file))
        : null;
    if (instantPreview) {
      setBgPreviewFailed(false);
      setBgPreviewUrl(instantPreview);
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
    if (!isImageMediaFile(file)) {
      toast.error("Please pick an image file for your banner");
      return;
    }
    if (file.size > MAX_BACKGROUND_IMAGE_BYTES) {
      toast.error("Banner image must be under 10 MB");
      return;
    }
    const instantPreview =
      typeof URL.createObjectURL === "function"
        ? trackLocalObjectUrl(URL.createObjectURL(file))
        : null;
    if (instantPreview) {
      setBannerFailed(false);
      setBannerPreviewUrl(instantPreview);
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
      <main className="flex min-h-dvh items-center justify-center bg-background px-4 text-sm text-white/75">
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
    <main className="min-h-dvh w-full overflow-x-hidden bg-background pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] text-white">
      <div className="mx-auto max-w-3xl space-y-5 px-3 sm:px-6 lg:max-w-6xl">
        <header className="flex items-center justify-between gap-3 border-b border-white/10 pb-3.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
            <Link
              to={backTarget as never}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full border border-white/15 bg-zinc-900 text-white"
              aria-label="Back to profile"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div className="min-w-0 flex-1">
              <h1 className="flex items-center gap-2 truncate text-base font-bold sm:text-lg">
                <Sparkles className="h-5 w-5 shrink-0 text-[#fe2c55]" aria-hidden />
                <span className="truncate">Customize Profile</span>
              </h1>
              <p className="truncate text-xs text-white/65">
                MySpace-style background, music, Top Friends &amp; layout for @{auth.handle}
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            onClick={() => setPreviewOpen(true)}
            className="min-h-[44px] shrink-0 gap-2 whitespace-nowrap border-white/25 bg-zinc-900 px-3 text-white sm:px-4"
          >
            <Eye className="h-4 w-4" />
            <span>Preview</span>
          </Button>
        </header>

        {loadError && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            <span>Some saved profile settings couldn&apos;t be loaded right now.</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void loadStudio()}
              className="min-h-[36px] gap-1.5 border-amber-400/40 bg-black/40 text-amber-100"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry
            </Button>
          </div>
        )}

        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start lg:gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
          <div className="min-w-0 space-y-5">
            {/* 1. BACKGROUND */}
            <section className="space-y-4 rounded-2xl border border-white/15 bg-zinc-950 p-3.5 sm:p-4">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <Palette className="h-4 w-4 shrink-0 text-[#fe2c55]" aria-hidden />
                  Background
                </h2>
                <p className="text-xs text-white/60">
                  Applies only to your profile page. Text gets a readability overlay automatically
                  if needed.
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
                      className={`flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-3 py-2 text-sm font-semibold ${
                        active
                          ? "border-[#fe2c55] bg-[#fe2c55]/20 text-white"
                          : "border-white/15 bg-black text-white/80"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>

              {draft.background_type === "color" && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black p-3">
                  <label className="flex min-h-[44px] flex-1 cursor-pointer items-center gap-3 text-sm font-medium">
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
                      className="h-11 w-14 shrink-0 cursor-pointer rounded border border-white/20 bg-transparent p-1"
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
                    accept="image/*,.jpg,.jpeg,.png,.webp,.gif,.heic"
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

                  {draft.background_value && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-white/70">
                          Selected picture background
                        </span>
                        <button
                          type="button"
                          onClick={() => setDraft((prev) => ({ ...prev, background_value: null }))}
                          className="min-h-[32px] text-xs text-white/70 underline"
                        >
                          Clear
                        </button>
                      </div>
                      <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-white/15 bg-zinc-900">
                        {bgPreviewUrl && !bgPreviewFailed ? (
                          <img
                            src={bgPreviewUrl}
                            alt="Selected background"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            onError={() => setBgPreviewFailed(true)}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-xs text-white/60">
                            {bgPreviewFailed ? "Couldn't load preview" : "Loading preview…"}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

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
                            className={`relative aspect-video overflow-hidden rounded-lg border-2 bg-zinc-900 ${
                              draft.background_value === item.media_url
                                ? "border-[#fe2c55]"
                                : "border-white/15"
                            }`}
                          >
                            <ImageThumb
                              src={item.resolved_url || item.media_url}
                              alt="Saved background"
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
                            className={`relative aspect-video overflow-hidden rounded-lg border-2 bg-zinc-900 ${
                              draft.background_value === item.rawUrl
                                ? "border-[#fe2c55]"
                                : "border-white/15"
                            }`}
                          >
                            <ImageThumb src={item.url} alt={item.caption || "Gallery image"} />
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

                  {draft.background_value && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-white/70">
                          Selected video background
                        </span>
                        <button
                          type="button"
                          onClick={() => setDraft((prev) => ({ ...prev, background_value: null }))}
                          className="min-h-[32px] text-xs text-white/70 underline"
                        >
                          Clear
                        </button>
                      </div>
                      <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-white/15 bg-zinc-900">
                        {bgPreviewUrl && !bgPreviewFailed ? (
                          <>
                            <video
                              ref={selectedBgVideoRef}
                              src={bgPreviewUrl}
                              autoPlay
                              loop
                              muted={selectedBgVideoMuted}
                              playsInline
                              preload="auto"
                              onError={() => setBgPreviewFailed(true)}
                              className="h-full w-full object-cover"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const nextMuted = !selectedBgVideoMuted;
                                setSelectedBgVideoMuted(nextMuted);
                                const el = selectedBgVideoRef.current;
                                if (el) {
                                  el.defaultMuted = nextMuted;
                                  el.muted = nextMuted;
                                  el.volume = nextMuted ? 0 : 1;
                                  if (!nextMuted) {
                                    try {
                                      const p = el.play?.();
                                      if (p && typeof p.catch === "function") p.catch(() => {});
                                    } catch {
                                      /* ignore */
                                    }
                                  }
                                }
                              }}
                              aria-label={
                                selectedBgVideoMuted
                                  ? "Unmute background video preview"
                                  : "Mute background video preview"
                              }
                              className="absolute right-2 top-2 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-black/65 text-white"
                            >
                              {selectedBgVideoMuted ? (
                                <VolumeX className="h-4 w-4" aria-hidden />
                              ) : (
                                <Volume2 className="h-4 w-4" aria-hidden />
                              )}
                            </button>
                          </>
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-xs text-white/60">
                            {bgPreviewFailed ? "Couldn't load video preview" : "Loading video…"}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {(savedVideoBgs.length > 0 || galleryVideos.length > 0) && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-white/70">
                        Or pick a video from Coolerup
                      </p>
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
                            <VideoThumb src={item.resolved_url || item.media_url} />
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
                            <VideoThumb src={item.url} />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* 2. TEXT & BUTTONS */}
            <section className="space-y-4 rounded-2xl border border-white/15 bg-zinc-950 p-3.5 sm:p-4">
              <div>
                <h2 className="text-base font-bold">Text &amp; Buttons</h2>
                <p className="text-xs text-white/60">
                  Changes your profile text, Follow button, links, and highlights on your profile
                  only. Buttons never change color on tap.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex min-h-[56px] cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/15 bg-black p-3">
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
                    className="h-11 w-14 shrink-0 cursor-pointer rounded border border-white/20 bg-transparent p-1"
                  />
                </label>

                <label className="flex min-h-[56px] cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/15 bg-black p-3">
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
                    className="h-11 w-14 shrink-0 cursor-pointer rounded border border-white/20 bg-transparent p-1"
                  />
                </label>
              </div>
            </section>

            {/* 3. BANNER */}
            <section className="space-y-3 rounded-2xl border border-white/15 bg-zinc-950 p-3.5 sm:p-4">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <ImageIcon className="h-4 w-4 shrink-0 text-[#fe2c55]" aria-hidden />
                  Banner Image
                </h2>
                <p className="text-xs text-white/60">
                  Wide banner at the top of your profile, MySpace &amp; YouTube style.
                </p>
              </div>

              <input
                ref={bannerInputRef}
                type="file"
                accept="image/*,.jpg,.jpeg,.png,.webp,.gif,.heic"
                className="hidden"
                onChange={(e) => void handleUploadBanner(e)}
              />

              {bannerPreviewUrl && (
                <div className="relative aspect-[16/6] w-full overflow-hidden rounded-xl border border-white/15 bg-black">
                  {bannerFailed ? (
                    <div className="flex h-full w-full items-center justify-center text-xs text-white/60">
                      Couldn&apos;t load banner preview
                    </div>
                  ) : (
                    <img
                      src={bannerPreviewUrl}
                      alt="Banner preview"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={() => setBannerFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  )}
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
            <section className="space-y-3 rounded-2xl border border-white/15 bg-zinc-950 p-3.5 sm:p-4">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <Music className="h-4 w-4 shrink-0 text-[#fe2c55]" aria-hidden />
                  Profile Song (YouTube Music)
                </h2>
                <p className="text-xs text-white/60">
                  Shows “♫ Song Name” under your name. Never autoplays for visitors — sound stays
                  off until they tap Play.
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-white/70">Song Name</label>
                  <Input
                    value={draft.profile_song_name ?? ""}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        profile_song_name: e.target.value.slice(0, 140),
                      }))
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
                      setDraft((prev) => ({
                        ...prev,
                        profile_song_url: e.target.value.slice(0, 500),
                      }))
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
            <section className="space-y-3 rounded-2xl border border-white/15 bg-zinc-950 p-3.5 sm:p-4">
              <h2 className="flex items-center gap-2 text-base font-bold">
                <Type className="h-4 w-4 shrink-0 text-[#fe2c55]" aria-hidden />
                Bio Font
              </h2>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {BIO_FONT_OPTIONS.map((font) => {
                  const active = draft.bio_font === font.id;
                  return (
                    <button
                      key={font.id}
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, bio_font: font.id as BioFont }))
                      }
                      aria-pressed={active}
                      className={`flex min-h-[58px] min-w-0 flex-col items-start justify-center rounded-xl border p-2.5 text-left ${
                        active
                          ? "border-[#fe2c55] bg-[#fe2c55]/20 text-white"
                          : "border-white/15 bg-black text-white/80"
                      }`}
                    >
                      <span className="truncate text-xs font-bold">{font.label}</span>
                      <span
                        className={`mt-0.5 w-full truncate text-[11px] opacity-80 ${font.className}`}
                      >
                        {font.sample}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 6. LAYOUT */}
            <section className="space-y-3 rounded-2xl border border-white/15 bg-zinc-950 p-3.5 sm:p-4">
              <h2 className="flex items-center gap-2 text-base font-bold">
                <LayoutGrid className="h-4 w-4 shrink-0 text-[#fe2c55]" aria-hidden />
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
            <section className="space-y-3 rounded-2xl border border-white/15 bg-zinc-950 p-3.5 sm:p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="flex items-center gap-2 text-base font-bold">
                    <Users className="h-4 w-4 shrink-0 text-[#fe2c55]" aria-hidden />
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
                            className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/20 bg-zinc-900 py-1 pl-3 pr-1.5 text-xs font-medium text-white"
                          >
                            <span className="truncate">{prof?.display_name || `@${handle}`}</span>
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
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white/75 hover:bg-white/10"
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

                  <div className="max-h-60 space-y-1.5 overflow-y-auto overscroll-contain pr-0.5">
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
                            className={`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left text-sm ${
                              picked
                                ? "border-[#fe2c55] bg-[#fe2c55]/15 text-white"
                                : "border-white/10 bg-zinc-950 text-white/85"
                            }`}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                              <FriendSearchAvatar
                                avatarUrl={u.avatar_url}
                                handle={u.handle}
                                displayName={u.display_name}
                              />
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-semibold">
                                  {u.display_name || `@${u.handle}`}
                                </p>
                                <p className="truncate text-xs text-white/60">@{u.handle}</p>
                              </div>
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

          {/* Sticky Live Preview Panel on Desktop / Landscape Tablets */}
          <aside className="hidden lg:sticky lg:top-4 lg:block">
            <div className="space-y-3 rounded-2xl border border-white/15 bg-zinc-950 p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white">Live Preview</h2>
                <span className="text-xs text-white/60">
                  {draft.layout_style === "myspace" ? "MySpace Style" : "Classic Coolerup"}
                </span>
              </div>
              <ProfilePreviewSurface
                customization={draft}
                username={auth.handle ?? "you"}
                displayName={auth.profile?.display_name || auth.handle || "You"}
                bio={auth.profile?.bio ?? null}
                avatarUrl={avatarUrl}
                topFriends={topFriendProfiles}
                compact
              />
            </div>
          </aside>
        </div>
      </div>

      {/* Bottom fixed action bar — single clean row on every screen width */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/15 bg-black/95 px-3 py-2.5 pb-[calc(0.65rem+env(safe-area-inset-bottom))] backdrop-blur-md sm:px-4">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 lg:max-w-6xl">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => void handleResetToDefault()}
            className="min-h-[44px] shrink-0 gap-1.5 whitespace-nowrap border-white/25 bg-zinc-900 px-2.5 text-xs text-white sm:px-4 sm:text-sm"
          >
            <RotateCcw className="h-4 w-4 shrink-0" />
            <span>Reset to Default</span>
          </Button>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPreviewOpen(true)}
              className="min-h-[44px] shrink-0 gap-1.5 whitespace-nowrap border-white/25 bg-zinc-900 px-2.5 text-xs text-white sm:px-4 sm:text-sm"
            >
              <Eye className="h-4 w-4 shrink-0" />
              <span>Preview</span>
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="min-h-[44px] shrink-0 gap-1.5 whitespace-nowrap bg-[#fe2c55] px-4 text-xs font-bold text-white sm:px-5 sm:text-sm"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <Save className="h-4 w-4 shrink-0" />
              )}
              <span>Save</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Live Preview Modal */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-h-[90dvh] w-[calc(100vw-1rem)] max-w-3xl overflow-y-auto border-white/15 bg-black p-3 text-white sm:w-full sm:p-6">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between gap-2 text-white">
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
