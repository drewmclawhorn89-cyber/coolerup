import { useEffect, useRef, useState } from "react";
import { Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { validateCreatorAd } from "@/lib/creatorVideoAds";

export function CreatorAdPicker({ file, onChange, disabled = false, progress = null }: {
  file: File | null;
  onChange: (file: File | null) => void;
  disabled?: boolean;
  progress?: number | null;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!file) { setPreview(""); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <section aria-label="Video ad" className="space-y-2 border-t border-border pt-4">
      <h3 className="text-sm font-semibold">Your video ad <span className="font-normal text-muted-foreground">(optional)</span></h3>
      <p className="text-xs text-muted-foreground">MP4, WebM or Ogg · Up to 15 seconds · 50 MB max</p>
      {preview && <video src={preview} controls playsInline className="aspect-video w-full rounded-lg bg-background object-contain" />}
      {file && <p className="truncate text-xs text-muted-foreground">{file.name}</p>}
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => inputRef.current?.click()}>
          <Upload className="size-4" /> {file ? "Replace ad" : "Upload ad"}
        </Button>
        {file && <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => { onChange(null); setError(""); }}>
          <X className="size-4" /> Remove ad
        </Button>}
      </div>
      <input ref={inputRef} type="file" accept="video/mp4,video/webm,video/ogg" aria-label="Upload video ad" disabled={disabled} className="hidden" onChange={(event) => {
        const picked = event.target.files?.[0];
        event.target.value = "";
        if (!picked) return;
        const invalid = validateCreatorAd(picked);
        setError(invalid ?? "");
        if (!invalid) onChange(picked);
      }} />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {progress !== null && <p role="status" className="text-xs text-muted-foreground">Uploading ad… {Math.round(progress)}%</p>}
    </section>
  );
}