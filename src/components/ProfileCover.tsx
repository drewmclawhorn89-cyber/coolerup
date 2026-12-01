import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Camera, Image as ImageIcon, Loader2, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  checkProfileCoverSafety,
  cropCoverToBannerBlob,
  fetchUserGalleryImages,
  MAX_COVER_UPLOAD_BYTES,
  removeProfileCover,
  resolveProfileCoverUrl,
  saveProfileCover,
  uploadProfileCover,
  type GalleryPhotoItem,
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
  const directCover = rawCover && /^https?:\/\//i.test(rawCover.trim()) ? rawCover.trim() : null;
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(directCover);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    let alive = true;
    setImgError(false);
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
        if (alive) setResolvedUrl(u);
      })
      .catch(() => {
        if (alive) setResolvedUrl(null);
      });
    return () => {
      alive = false;
    };
  }, [rawCover, directCover]);

  const activeUrl = effectiveHidden || imgError ? null : (resolvedUrl ?? directCover);

  return (
    <div
      data-testid="profile-banner-backdrop"
      className={`relative h-full w-full overflow-hidden bg-background ${className}`}
    >
      {activeUrl ? (
        <img
          src={activeUrl}
          alt={`${displayName} cover`}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="h-full w-full object-cover"
        />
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
  const [imgError, setImgError] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [galleryItems, setGalleryItems] = useState<GalleryPhotoItem[]>([]);

  const [cropDraft, setCropDraft] = useState<CropDraft | null>(null);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [saving, setSaving] = useState(false);

  const uploadInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    baseOffsetX: number;
    baseOffsetY: number;
  } | null>(null);

  const effectiveHidden = Boolean(coverHidden);
  const rawCover = effectiveHidden ? null : (coverUrl ?? null);
  const directCover = rawCover && /^https?:\/\//i.test(rawCover.trim()) ? rawCover.trim() : null;

  useEffect(() => {
    let alive = true;
    setImgError(false);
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
        if (alive) setResolvedUrl(u);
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

  useEffect(() => {
    const draft = cropDraft;
    return () => {
      if (draft?.revokeOnClose) URL.revokeObjectURL(draft.previewUrl);
    };
  }, [cropDraft]);

  const activeCoverUrl = effectiveHidden || imgError ? null : (resolvedUrl ?? directCover);
  const hasCover = Boolean(activeCoverUrl);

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

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    startCropWithFile(file);
  };

  const openGalleryPicker = async () => {
    if (!isOwn) return;
    setMenuOpen(false);
    setGalleryOpen(true);
    setGalleryLoading(true);
    try {
      const items = await fetchUserGalleryImages(username, userId);
      setGalleryItems(items);
    } catch {
      setGalleryItems([]);
    } finally {
      setGalleryLoading(false);
    }
  };

  const startCropWithGalleryItem = (item: GalleryPhotoItem) => {
    setGalleryOpen(false);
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
            <img
              src={activeCoverUrl}
              alt={`${displayName} cover`}
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="h-full w-full object-cover"
            />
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
          className="absolute left-3 top-[max(0.75rem,env(safe-area-inset-top))] z-20 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-1.5 text-sm font-medium text-white backdrop-blur-sm"
        >
          <ArrowLeft className="h-4 w-4" /> Home
        </Link>

        {isOwn && (
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label={hasCover ? "Change Cover" : "Add Cover"}
            className="absolute bottom-3 right-3 z-20 inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-black/75 px-3.5 py-1.5 text-xs font-semibold text-white backdrop-blur-sm"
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
            onChange={handleFileChange}
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleFileChange}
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
                  onClick={() => uploadInputRef.current?.click()}
                  className="justify-start gap-2.5 border-white/20 bg-zinc-900 text-white"
                >
                  <Upload className="h-4 w-4" />
                  Upload Photo
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void openGalleryPicker()}
                  className="justify-start gap-2.5 border-white/20 bg-zinc-900 text-white"
                >
                  <ImageIcon className="h-4 w-4" />
                  Choose from Gallery
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!hasCover || saving}
                  onClick={() => void handleRemoveCover()}
                  className="justify-start gap-2.5 border-white/20 bg-zinc-900 text-white disabled:opacity-40"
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
                  className="w-full justify-center gap-2 border-white/25 bg-white text-black font-semibold"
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
                    No Coolerup photo posts yet — tap Pick from Phone Gallery above.
                  </p>
                ) : (
                  <div className="grid max-h-[50dvh] grid-cols-3 gap-1.5 overflow-y-auto">
                    {galleryItems.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => startCropWithGalleryItem(item)}
                        className="aspect-[16/9] overflow-hidden rounded-lg bg-zinc-900"
                        aria-label="Use photo as cover"
                      >
                        <img
                          src={item.url}
                          alt={item.caption || "Gallery photo"}
                          className="h-full w-full object-cover"
                        />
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
                    className="relative aspect-[16/6] w-full cursor-grab overflow-hidden rounded-lg border border-white/20 bg-zinc-950 touch-none active:cursor-grabbing"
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
        </>
      )}
    </>
  );
}
