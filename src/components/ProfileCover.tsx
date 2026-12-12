import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
} from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Camera,
  Image as ImageIcon,
  Loader2,
  Trash2,
  Upload,
  Video as VideoIcon,
  Volume2,
  VolumeX,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  checkProfileCoverSafety,
  cropCoverToBannerBlob,
  fetchUserGalleryMedia,
  isVideoCoverFile,
  isVideoCoverUrl,
  MAX_COVER_UPLOAD_BYTES,
  MAX_COVER_VIDEO_BYTES,
  removeProfileCover,
  resolveProfileCoverUrl,
  saveProfileCover,
  uploadProfileCover,
  type GalleryMediaItem,
} from "@/lib/profileCover";
import { refreshProfile } from "@/hooks/useAuth";

type Props = {
  userId?: string | null | undefined;
  username: string;
  displayName: string;
  coverUrl?: string | null | undefined;
  coverHidden?: boolean | null | undefined;
  isOwn: boolean;
  onCoverChanged?: (nextRawUrl: string | null, nextHidden: boolean) => void;
};

type CropDraft = {
  previewUrl: string;
  source: Blob | string;
  fileName: string;
  caption?: string;
  revokeOnClose: boolean;
};

type VideoDraft = {
  previewUrl: string;
  file: File | null;
  existingRawUrl: string | null;
  fileName: string;
  caption?: string;
  revokeOnClose: boolean;
};

function directHttpCover(rawCover: string | null): string | null {
  if (!rawCover) return null;
  const trimmed = rawCover.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  if (trimmed.includes("/object/public/videos/")) return null;
  return trimmed;
}

function CoverVideoElement({
  src,
  label,
  muted = true,
  onError,
  className = "",
  style,
  testId,
}: {
  src: string;
  label: string;
  muted?: boolean;
  onError?: () => void;
  className?: string;
  style?: CSSProperties;
  testId?: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.defaultMuted = muted;
    el.muted = muted;
    el.volume = muted ? 0 : 1;
    el.playsInline = true;
    try {
      const playAttempt = el.play?.();
      if (playAttempt && typeof playAttempt.catch === "function") {
        playAttempt.catch(() => {});
      }
    } catch {
      /* autoplay blocked or unsupported in test DOM */
    }
  }, [src, muted]);

  return (
    <video
      ref={videoRef}
      data-testid={testId}
      src={src}
      aria-label={label}
      autoPlay
      loop
      muted={muted}
      playsInline
      preload="metadata"
      onError={onError}
      style={style}
      className={className}
    />
  );
}

export function DefaultBannerArtwork({
  compact = false,
  testId,
}: {
  compact?: boolean;
  testId?: string;
}) {
  return (
    <div data-testid={testId} className="relative h-full w-full bg-background">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "linear-gradient(135deg, rgba(63, 63, 70, 0.45) 0%, rgba(0, 0, 0, 0.72) 100%)",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex select-none items-center justify-center gap-2 opacity-15"
      >
        <img
          src="/icon-192-coolerup.png"
          alt=""
          className={
            compact
              ? "h-5 w-5 rounded object-contain grayscale"
              : "h-9 w-9 rounded-lg object-contain grayscale"
          }
        />
        <span
          className={
            compact
              ? "font-display text-xs tracking-wider text-white"
              : "font-display text-lg tracking-wider text-white"
          }
        >
          Coolerup
        </span>
      </div>
    </div>
  );
}

export function ProfileBannerBackdrop({
  coverUrl,
  coverHidden,
  displayName,
  compact = false,
  className = "",
}: {
  coverUrl?: string | null | undefined;
  coverHidden?: boolean | null | undefined;
  displayName: string;
  compact?: boolean;
  className?: string;
}) {
  const effectiveHidden = Boolean(coverHidden);
  const rawCover = effectiveHidden ? null : (coverUrl ?? null);
  const directCover = directHttpCover(rawCover);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(directCover);
  const [mediaError, setMediaError] = useState(false);

  useEffect(() => {
    let alive = true;
    setMediaError(false);
    if (!rawCover) {
      setResolvedUrl(null);
      return;
    }
    if (directCover) {
      setResolvedUrl(directCover);
      return;
    }
    void resolveProfileCoverUrl(rawCover)
      .then((u) => {
        if (alive) {
          setMediaError(false);
          setResolvedUrl(u);
        }
      })
      .catch(() => {
        if (alive) setResolvedUrl(null);
      });
    return () => {
      alive = false;
    };
  }, [rawCover, directCover]);

  const activeUrl = effectiveHidden || mediaError ? null : (resolvedUrl ?? directCover);
  const isVideo = Boolean(activeUrl && (isVideoCoverUrl(rawCover) || isVideoCoverUrl(activeUrl)));

  return (
    <div
      data-testid="profile-banner-backdrop"
      className={`relative h-full w-full overflow-hidden bg-background ${className}`}
    >
      {activeUrl ? (
        isVideo ? (
          <CoverVideoElement
            src={activeUrl}
            label={`${displayName} cover`}
            muted
            testId="profile-banner-backdrop-video"
            onError={() => setMediaError(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <img
            src={activeUrl}
            alt={`${displayName} cover`}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setMediaError(true)}
            className="h-full w-full object-cover"
          />
        )
      ) : (
        <DefaultBannerArtwork compact={compact} />
      )}
    </div>
  );
}

export function ProfileCover({
  userId,
  username,
  displayName,
  coverUrl,
  coverHidden,
  isOwn,
  onCoverChanged,
}: Props) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState(false);
  const [coverMuted, setCoverMuted] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [galleryItems, setGalleryItems] = useState<GalleryMediaItem[]>([]);

  const [cropDraft, setCropDraft] = useState<CropDraft | null>(null);
  const [videoDraft, setVideoDraft] = useState<VideoDraft | null>(null);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [saving, setSaving] = useState(false);

  const uploadInputRef = useRef<HTMLInputElement>(null);
  const videoUploadInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    baseOffsetX: number;
    baseOffsetY: number;
  } | null>(null);

  const effectiveHidden = Boolean(coverHidden);
  const rawCover = effectiveHidden ? null : (coverUrl ?? null);
  const directCover = directHttpCover(rawCover);

  useEffect(() => {
    let alive = true;
    setMediaError(false);
    setCoverMuted(true);
    if (!rawCover) {
      setResolvedUrl(null);
      return;
    }
    if (directCover) {
      setResolvedUrl(directCover);
      return;
    }
    void resolveProfileCoverUrl(rawCover)
      .then((u) => {
        if (alive) {
          setMediaError(false);
          setResolvedUrl(u);
        }
      })
      .catch(() => {
        if (alive) setResolvedUrl(null);
      });
    return () => {
      alive = false;
    };
  }, [rawCover, directCover]);

  const closeCropper = useCallback(() => {
    setCropDraft(null);
    setOffsetX(0);
    setOffsetY(0);
    setZoom(1);
  }, []);

  const closeVideoPreview = useCallback(() => {
    setVideoDraft(null);
  }, []);

  useEffect(() => {
    const draft = cropDraft;
    return () => {
      if (draft?.revokeOnClose) URL.revokeObjectURL(draft.previewUrl);
    };
  }, [cropDraft]);

  useEffect(() => {
    const draft = videoDraft;
    return () => {
      if (draft?.revokeOnClose) URL.revokeObjectURL(draft.previewUrl);
    };
  }, [videoDraft]);

  const activeCoverUrl = effectiveHidden || mediaError ? null : (resolvedUrl ?? directCover);
  const hasCover = Boolean(activeCoverUrl);
  const isVideoCover = Boolean(
    activeCoverUrl && (isVideoCoverUrl(rawCover) || isVideoCoverUrl(activeCoverUrl)),
  );

  const startCropWithFile = (file: File | null) => {
    if (!file || !isOwn) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Pick an image file");
      return;
    }
    if (file.size > MAX_COVER_UPLOAD_BYTES) {
      toast.error("Cover photos must be under 10 MB");
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setMenuOpen(false);
    setGalleryOpen(false);
    setVideoDraft(null);
    setOffsetX(0);
    setOffsetY(0);
    setZoom(1);
    setCropDraft({
      previewUrl,
      source: file,
      fileName: file.name,
      revokeOnClose: true,
    });
  };

  const startVideoPreviewWithFile = (file: File | null) => {
    if (!file || !isOwn) return;
    if (!isVideoCoverFile(file)) {
      toast.error("Pick a video file (MP4, MOV, or WebM)");
      return;
    }
    if (file.size > MAX_COVER_VIDEO_BYTES) {
      toast.error("Cover videos must be under 50 MB");
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setMenuOpen(false);
    setGalleryOpen(false);
    setCropDraft(null);
    setVideoDraft({
      previewUrl,
      file,
      existingRawUrl: null,
      fileName: file.name,
      revokeOnClose: true,
    });
  };

  const handlePhotoFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    startCropWithFile(file);
  };

  const handleVideoFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    startVideoPreviewWithFile(file);
  };

  const handleMixedFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (!file) return;
    if (isVideoCoverFile(file)) {
      startVideoPreviewWithFile(file);
    } else {
      startCropWithFile(file);
    }
  };

  const openGalleryPicker = async () => {
    if (!isOwn) return;
    setMenuOpen(false);
    setGalleryOpen(true);
    setGalleryLoading(true);
    try {
      const items = await fetchUserGalleryMedia(username, userId);
      setGalleryItems(items);
    } catch {
      setGalleryItems([]);
    } finally {
      setGalleryLoading(false);
    }
  };

  const startWithGalleryItem = (item: GalleryMediaItem) => {
    setGalleryOpen(false);
    if (item.kind === "video") {
      setCropDraft(null);
      setVideoDraft({
        previewUrl: item.url,
        file: null,
        existingRawUrl: item.rawUrl,
        fileName: "gallery-cover.mp4",
        caption: item.caption,
        revokeOnClose: false,
      });
      return;
    }
    setVideoDraft(null);
    setOffsetX(0);
    setOffsetY(0);
    setZoom(1);
    setCropDraft({
      previewUrl: item.url,
      source: item.url,
      fileName: "gallery-cover.jpg",
      caption: item.caption,
      revokeOnClose: false,
    });
  };

  const handleSaveCroppedCover = async () => {
    if (!isOwn || !userId || !cropDraft || saving) return;

    setSaving(true);
    try {
      const safety = checkProfileCoverSafety(
        { fileName: cropDraft.fileName, text: cropDraft.caption ?? "" },
        username,
      );
      if (!safety.safe) {
        await saveProfileCover(userId, null, { softDelete: true });
        setResolvedUrl(null);
        onCoverChanged?.(null, true);
        refreshProfile();
        toast.warning(safety.reason);
        closeCropper();
        return;
      }

      const croppedBlob = await cropCoverToBannerBlob(cropDraft.source, {
        offsetX,
        offsetY,
        zoom,
      });
      const storedUrl = await uploadProfileCover(userId, croppedBlob);
      const saved = await saveProfileCover(userId, storedUrl, { softDelete: false });
      if (!saved.ok) {
        toast.error(saved.error || "Couldn't save cover photo");
        return;
      }

      const viewable = await resolveProfileCoverUrl(storedUrl);
      setMediaError(false);
      setResolvedUrl(viewable ?? storedUrl);
      onCoverChanged?.(storedUrl, false);
      refreshProfile();
      toast.success("Cover photo saved");
      closeCropper();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save cover photo");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveVideoCover = async () => {
    if (!isOwn || !userId || !videoDraft || saving) return;

    setSaving(true);
    try {
      const safety = checkProfileCoverSafety(
        { fileName: videoDraft.fileName, text: videoDraft.caption ?? "" },
        username,
      );
      if (!safety.safe) {
        await saveProfileCover(userId, null, { softDelete: true });
        setResolvedUrl(null);
        onCoverChanged?.(null, true);
        refreshProfile();
        toast.warning(safety.reason);
        closeVideoPreview();
        return;
      }

      let storedUrl = videoDraft.existingRawUrl;
      if (videoDraft.file) {
        storedUrl = await uploadProfileCover(userId, videoDraft.file, {
          fileName: videoDraft.file.name,
          contentType: videoDraft.file.type,
        });
      }
      if (!storedUrl) {
        toast.error("Couldn't save video background");
        return;
      }

      const saved = await saveProfileCover(userId, storedUrl, { softDelete: false });
      if (!saved.ok) {
        toast.error(saved.error || "Couldn't save video background");
        return;
      }

      const viewable = await resolveProfileCoverUrl(storedUrl);
      setMediaError(false);
      setCoverMuted(true);
      setResolvedUrl(viewable ?? storedUrl);
      onCoverChanged?.(storedUrl, false);
      refreshProfile();
      toast.success("Video background saved");
      closeVideoPreview();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save video background");
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveCover = async () => {
    if (!isOwn || !userId || saving) return;
    setSaving(true);
    try {
      const res = await removeProfileCover(userId);
      if (!res.ok) {
        toast.error(res.error || "Couldn't remove cover");
        return;
      }
      setResolvedUrl(null);
      onCoverChanged?.(null, false);
      refreshProfile();
      setMenuOpen(false);
      toast.success("Cover removed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div
        data-testid="profile-cover"
        className="relative h-[180px] w-full overflow-hidden bg-background md:h-[220px]"
      >
        {hasCover && activeCoverUrl ? (
          <>
            {isVideoCover ? (
              <CoverVideoElement
                src={activeCoverUrl}
                label={`${displayName} cover`}
                muted={coverMuted}
                testId="profile-cover-video"
                onError={() => setMediaError(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <img
                src={activeCoverUrl}
                alt={`${displayName} cover`}
                referrerPolicy="no-referrer"
                onError={() => setMediaError(true)}
                className="h-full w-full object-cover"
              />
            )}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/35 via-transparent to-black/45"
            />
          </>
        ) : (
          <DefaultBannerArtwork testId="profile-default-cover" />
        )}

        <Link
          to="/"
          className="absolute left-3 top-[max(0.75rem,env(safe-area-inset-top))] z-20 inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-black/55 px-3 py-1.5 text-sm font-medium text-white backdrop-blur-sm"
        >
          <ArrowLeft className="h-4 w-4" /> Home
        </Link>

        {isVideoCover && (
          <button
            type="button"
            onClick={() => setCoverMuted((m) => !m)}
            aria-label={coverMuted ? "Unmute background video" : "Mute background video"}
            className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-20 inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm"
          >
            {coverMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
        )}

        {isOwn && (
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label={hasCover ? "Change Cover" : "Add Cover"}
            className="absolute bottom-3 right-3 z-20 inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/25 bg-black/75 px-3.5 py-1.5 text-xs font-semibold text-white backdrop-blur-sm"
          >
            <Camera className="h-3.5 w-3.5" />
            <span>{hasCover ? "Change Cover" : "Add Cover"}</span>
          </button>
        )}
      </div>

      {isOwn && (
        <>
          <input
            ref={uploadInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handlePhotoFileChange}
          />
          <input
            ref={videoUploadInputRef}
            type="file"
            accept="video/*,.mp4,.mov,.webm,.m4v"
            className="hidden"
            onChange={handleVideoFileChange}
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*,video/*,.mp4,.mov,.webm,.m4v"
            className="hidden"
            onChange={handleMixedFileChange}
          />

          <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
            <DialogContent className="max-w-sm border-white/15 bg-black text-white">
              <DialogHeader>
                <DialogTitle className="text-white">
                  {hasCover ? "Change Cover" : "Add Cover"}
                </DialogTitle>
              </DialogHeader>
              <div className="flex flex-col gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => videoUploadInputRef.current?.click()}
                  className="min-h-[44px] justify-start gap-2.5 border-white/20 bg-zinc-900 text-white"
                >
                  <VideoIcon className="h-4 w-4" />
                  Upload Video
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => uploadInputRef.current?.click()}
                  className="min-h-[44px] justify-start gap-2.5 border-white/20 bg-zinc-900 text-white"
                >
                  <Upload className="h-4 w-4" />
                  Upload Photo
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void openGalleryPicker()}
                  className="min-h-[44px] justify-start gap-2.5 border-white/20 bg-zinc-900 text-white"
                >
                  <ImageIcon className="h-4 w-4" />
                  Choose from Gallery
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!hasCover || saving}
                  onClick={() => void handleRemoveCover()}
                  className="min-h-[44px] justify-start gap-2.5 border-white/20 bg-zinc-900 text-white disabled:opacity-40"
                >
                  <Trash2 className="h-4 w-4" />
                  Remove Cover
                </Button>
              </div>
            </DialogContent>
          </Dialog>

          <Dialog open={galleryOpen} onOpenChange={setGalleryOpen}>
            <DialogContent className="max-h-[85dvh] max-w-md overflow-hidden border-white/15 bg-black text-white">
              <DialogHeader>
                <DialogTitle className="text-white">Choose from Gallery</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => galleryInputRef.current?.click()}
                  className="min-h-[44px] w-full justify-center gap-2 border-white/25 bg-white font-semibold text-black"
                >
                  <ImageIcon className="h-4 w-4" />
                  Pick from Phone Gallery
                </Button>
                {galleryLoading ? (
                  <div className="flex justify-center py-8">
                    <Loader2 className="h-6 w-6 animate-spin text-white/70" />
                  </div>
                ) : galleryItems.length === 0 ? (
                  <p className="py-6 text-center text-xs text-white/60">
                    No Coolerup videos or photos yet — tap Pick from Phone Gallery above.
                  </p>
                ) : (
                  <div className="grid max-h-[50dvh] grid-cols-3 gap-1.5 overflow-y-auto">
                    {galleryItems.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => startWithGalleryItem(item)}
                        className="relative aspect-[16/9] overflow-hidden rounded-lg bg-zinc-900"
                        aria-label={
                          item.kind === "video" ? "Use video as cover" : "Use photo as cover"
                        }
                      >
                        {item.kind === "video" ? (
                          <>
                            <video
                              src={item.url}
                              muted
                              playsInline
                              preload="metadata"
                              className="h-full w-full object-cover"
                            />
                            <span
                              aria-hidden="true"
                              className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white"
                            >
                              <VideoIcon className="h-3 w-3" />
                            </span>
                          </>
                        ) : (
                          <img
                            src={item.url}
                            alt={item.caption || "Gallery photo"}
                            className="h-full w-full object-cover"
                          />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </DialogContent>
          </Dialog>

          <Dialog open={cropDraft !== null} onOpenChange={(o) => !o && !saving && closeCropper()}>
            <DialogContent className="max-w-md border-white/15 bg-black text-white">
              <DialogHeader>
                <DialogTitle className="text-white">Adjust Cover Banner (16:6)</DialogTitle>
              </DialogHeader>
              {cropDraft && (
                <div className="space-y-4">
                  <div
                    className="relative aspect-[16/6] w-full cursor-grab touch-none overflow-hidden rounded-lg border border-white/20 bg-zinc-950 active:cursor-grabbing"
                    onPointerDown={(e) => {
                      dragRef.current = {
                        startX: e.clientX,
                        startY: e.clientY,
                        baseOffsetX: offsetX,
                        baseOffsetY: offsetY,
                      };
                    }}
                    onPointerMove={(e) => {
                      const d = dragRef.current;
                      if (!d) return;
                      const dx = (e.clientX - d.startX) / 140;
                      const dy = (e.clientY - d.startY) / 70;
                      setOffsetX(Math.max(-1, Math.min(1, d.baseOffsetX + dx)));
                      setOffsetY(Math.max(-1, Math.min(1, d.baseOffsetY + dy)));
                    }}
                    onPointerUp={() => {
                      dragRef.current = null;
                    }}
                    onPointerCancel={() => {
                      dragRef.current = null;
                    }}
                  >
                    <img
                      src={cropDraft.previewUrl}
                      alt="Cover crop preview"
                      draggable={false}
                      style={{
                        objectPosition: `${50 - offsetX * 50}% ${50 - offsetY * 50}%`,
                        transform: `scale(${zoom})`,
                      }}
                      className="h-full w-full select-none object-cover transition-transform duration-75"
                    />
                  </div>
                  <div className="space-y-2 text-xs text-white/75">
                    <label className="flex items-center justify-between gap-3">
                      <span className="shrink-0">Position</span>
                      <input
                        type="range"
                        min={-1}
                        max={1}
                        step={0.05}
                        value={offsetY}
                        onChange={(e) => setOffsetY(Number(e.target.value))}
                        className="w-full accent-white"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-3">
                      <span className="shrink-0">Zoom</span>
                      <input
                        type="range"
                        min={1}
                        max={2.5}
                        step={0.05}
                        value={zoom}
                        onChange={(e) => setZoom(Number(e.target.value))}
                        className="w-full accent-white"
                      />
                    </label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saving}
                      onClick={closeCropper}
                      className="border-white/25 bg-transparent text-white"
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveCroppedCover()}
                      className="bg-white font-bold text-black"
                    >
                      {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Save Cover
                    </Button>
                  </div>
                </div>
              )}
            </DialogContent>
          </Dialog>

          <Dialog
            open={videoDraft !== null}
            onOpenChange={(o) => !o && !saving && closeVideoPreview()}
          >
            <DialogContent className="max-w-md border-white/15 bg-black text-white">
              <DialogHeader>
                <DialogTitle className="text-white">Preview Video Background</DialogTitle>
              </DialogHeader>
              {videoDraft && (
                <div className="space-y-4">
                  <div className="relative aspect-[16/6] w-full overflow-hidden rounded-lg border border-white/20 bg-zinc-950">
                    <CoverVideoElement
                      src={videoDraft.previewUrl}
                      label="Video background preview"
                      muted
                      testId="profile-cover-video-preview"
                      className="h-full w-full object-cover"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/25 via-transparent to-black/35"
                    />
                  </div>
                  <p className="text-xs text-white/70">
                    Loops automatically as the background on your page. Visitors can tap the sound
                    icon to unmute.
                  </p>
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saving}
                      onClick={closeVideoPreview}
                      className="border-white/25 bg-transparent text-white"
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveVideoCover()}
                      className="bg-white font-bold text-black"
                    >
                      {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Save Video Cover
                    </Button>
                  </div>
                </div>
              )}
            </DialogContent>
          </Dialog>
        </>
      )}
    </>
  );
}
