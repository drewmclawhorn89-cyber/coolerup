import { useEffect, useState } from "react";
import { useAuth, refreshProfile } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import {
  PROFILE_SECTIONS,
  readProfileVisibility,
  type ProfileSection,
} from "@/lib/profileVisibility";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Globe, Lock } from "lucide-react";
import { toast } from "sonner";

export function ProfileVisibilitySettings() {
  const auth = useAuth();
  const [visibility, setVisibility] = useState(
    readProfileVisibility(auth.profile?.profile_visibility),
  );
  const [showLiked, setShowLiked] = useState(auth.profile?.show_liked !== false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setVisibility(readProfileVisibility(auth.profile?.profile_visibility));
    setShowLiked(auth.profile?.show_liked !== false);
  }, [auth.profile]);

  async function save(section: ProfileSection | "liked", value: string) {
    if (!auth.user || saving || (value !== "public" && value !== "private")) return;
    const next = { ...visibility, ...(section === "liked" ? {} : { [section]: value }) };
    setSaving(true);
    try {
      const patch =
        section === "liked" ? { show_liked: value === "public" } : { profile_visibility: next };
      const { error } = await supabase.from("profiles").update(patch).eq("id", auth.user.id);
      if (error) throw error;
      if (section === "liked") setShowLiked(value === "public");
      else setVisibility(next);
      refreshProfile();
      toast.success("Profile visibility saved");
    } catch {
      toast.error("Couldn't save profile visibility");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Profile visibility" className="border-y border-border py-4">
      <h2 className="font-semibold">Profile visibility</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Private sections are visible only to you on your profile. Posts can still appear in feeds.
      </p>
      {!auth.user ? (
        <Button variant="outline" className="mt-3" onClick={() => auth.signIn()}>
          Sign in to change visibility
        </Button>
      ) : (
        <div className="mt-3 divide-y divide-border">
          {[...PROFILE_SECTIONS, { key: "liked" as const, label: "Liked videos" }].map(
            ({ key, label }) => (
              <div key={key} className="flex min-w-0 items-center justify-between gap-3 py-3">
                <span className="min-w-0 text-sm">{label}</span>
                <Select
                  value={
                    key === "liked"
                      ? showLiked
                        ? "public"
                        : "private"
                      : (visibility[key] ?? "public")
                  }
                  disabled={saving}
                  onValueChange={(value) => void save(key, value)}
                >
                  <SelectTrigger aria-label={`${label} visibility`} className="w-32 shrink-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="public">
                      <span className="flex items-center gap-2">
                        <Globe className="size-4" />
                        Public
                      </span>
                    </SelectItem>
                    <SelectItem value="private">
                      <span className="flex items-center gap-2">
                        <Lock className="size-4" />
                        Private
                      </span>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ),
          )}
        </div>
      )}
    </section>
  );
}
