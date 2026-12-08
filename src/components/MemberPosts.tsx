import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { ImagePlus, Lock, Loader2, Trash2 } from "lucide-react";
import { membershipEnvironment } from "@/lib/creatorMembership";
import {
  creatorOfferAvailable,
  useCreatorSubscriptionOffer,
} from "@/lib/creatorSubscriptionSettings";
import {
  publishMemberPost,
  deleteMemberPost,
  MEMBER_MEDIA_BUCKET,
  type MemberPost,
} from "@/lib/memberPosts";
import { PENDING_PURCHASES_EVENT } from "@/lib/pendingPurchases";
import { toast } from "sonner";

function MemberMedia({ post }: { post: MemberPost }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      const { data, error } = await supabase.storage
        .from(MEMBER_MEDIA_BUCKET)
        .createSignedUrl(post.media_path, 60);
      if (alive) {
        setFailed(Boolean(error));
        setUrl(data?.signedUrl ?? "");
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 45000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [post.media_path]);
  if (failed)
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        This media is no longer available.
      </p>
    );
  if (!url)
    return (
      <div className="flex aspect-video items-center justify-center bg-secondary">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  return post.media_type === "video" ? (
    <video
      src={url}
      controls
      playsInline
      preload="metadata"
      className="max-h-[65dvh] w-full bg-background"
    />
  ) : (
    <img
      src={url}
      alt={post.caption || "Members-only photo"}
      className="max-h-[65dvh] w-full object-contain"
    />
  );
}
export function MemberPosts({ creatorId, isOwn }: { creatorId: string; isOwn: boolean }) {
  const auth = useAuth();
  const env = membershipEnvironment();
  const cache = useQueryClient();
  const { data: offer, isPending: offerPending } = useCreatorSubscriptionOffer(creatorId);
  const offerReady = creatorOfferAvailable(offer);
  const [open, setOpen] = useState(false);
  const [caption, setCaption] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const access = useQuery({
    queryKey: ["creator-member-access", creatorId, auth.user?.id, env],
    enabled: Boolean(auth.user && env),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("has_creator_membership", {
        _creator: creatorId,
        _environment: env ?? "",
      });
      if (error) throw error;
      return data;
    },
    refetchInterval: 30000,
  });
  const canRead = Boolean(auth.user) && (isOwn || access.data === true);
  const key = ["creator-member-posts", creatorId, auth.user?.id, env];
  const posts = useQuery({
    queryKey: key,
    enabled: canRead && Boolean(env),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("creator_member_posts")
        .select("*")
        .eq("creator_id", creatorId)
        .eq("environment", env ?? "")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data;
    },
    refetchInterval: 45000,
  });

  useEffect(() => {
    const onPending = () => {
      void cache.invalidateQueries({ queryKey: ["creator-member-access", creatorId] });
      void cache.invalidateQueries({ queryKey: ["creator-member-posts", creatorId] });
    };
    window.addEventListener(PENDING_PURCHASES_EVENT, onPending);
    return () => {
      window.removeEventListener(PENDING_PURCHASES_EVENT, onPending);
    };
  }, [cache, creatorId]);
  async function publish() {
    if (!auth.user || !file) return;
    if (!offerReady) {
      toast.error("Turn on Creator subscriptions and set a monthly price in Settings first.");
      return;
    }
    setBusy(true);
    try {
      await publishMemberPost(auth.user.id, caption, file);
      await cache.invalidateQueries({ queryKey: key });
      setOpen(false);
      setFile(null);
      setCaption("");
      toast.success("Members-only post published");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not publish post");
    } finally {
      setBusy(false);
    }
  }
  async function remove(post: MemberPost) {
    if (!window.confirm("Delete this members-only post?")) return;
    try {
      await deleteMemberPost(post);
      await cache.invalidateQueries({ queryKey: key });
    } catch {
      toast.error("Could not delete post");
    }
  }
  if (!env)
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">
        Members-only posts will be available after payment setup is complete.
      </p>
    );
  return (
    <section aria-label="Members-only posts" className="py-5 text-foreground">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-semibold">
          <Lock className="size-4" />
          Members-only posts
        </h2>
        {isOwn && (
          <Button disabled={!offerPending && !offerReady} onClick={() => setOpen(true)}>
            <ImagePlus className="size-4" />
            New member post
          </Button>
        )}
      </div>
      {isOwn && !offerPending && !offerReady && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
          <span>
            Enable Creator subscriptions and set a monthly price in Settings before publishing
            members-only posts.
          </span>
          <Button asChild size="sm" variant="outline">
            <Link to="/settings">Open Settings</Link>
          </Button>
        </div>
      )}
      {env === "sandbox" && (
        <p className="mb-4 text-xs text-muted-foreground">
          Test memberships and posts — no real money is charged.
        </p>
      )}
      {!auth.user ? (
        <Button variant="outline" onClick={() => void auth.signIn()}>
          Sign in to view member posts
        </Button>
      ) : !canRead ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          Subscribe to access this creator's members-only posts.
        </p>
      ) : posts.isPending ? (
        <Loader2 className="mx-auto size-5 animate-spin" />
      ) : posts.isError ? (
        <Button onClick={() => void posts.refetch()}>Retry loading member posts</Button>
      ) : !posts.data?.length ? (
        <p className="py-8 text-center text-sm text-muted-foreground">No members-only posts yet.</p>
      ) : (
        <div className="space-y-6">
          {posts.data.map((post) => (
            <article key={post.id} className="border-b border-border pb-4">
              <MemberMedia post={post} />
              <div className="mt-3 flex items-start justify-between gap-3">
                <p className="min-w-0 whitespace-pre-wrap break-words text-sm">{post.caption}</p>
                {isOwn && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Delete member post"
                    onClick={() => void remove(post)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New members-only post</DialogTitle>
          </DialogHeader>
          <Textarea
            aria-label="Member post caption"
            placeholder="Caption"
            value={caption}
            maxLength={1800}
            onChange={(e) => setCaption(e.target.value)}
          />
          <input
            ref={picker}
            type="file"
            className="hidden"
            accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <Button variant="outline" onClick={() => picker.current?.click()}>
            <ImagePlus className="size-4" />
            Choose photo or video
          </Button>
          {file && <p className="break-all text-sm text-muted-foreground">{file.name}</p>}
          <Button disabled={busy || !file} onClick={() => void publish()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />}
            Publish for members
          </Button>
        </DialogContent>
      </Dialog>
    </section>
  );
}
