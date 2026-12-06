import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { AiAvatar } from "@/components/AiAvatar";

export const Route = createFileRoute("/ai/")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "AI conversations \u2014 Coolerup" },
      { name: "description", content: "Your saved Coolerup AI conversations." },
      { property: "og:title", content: "AI conversations \\u2014 Coolerup" },
      { property: "og:description", content: "Your saved Coolerup AI conversations." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: AiThreads,
});

type Thread = { id: string; title: string; updated_at: string };

function AiThreads() {
  const navigate = useNavigate();
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [signedIn, setSignedIn] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const { data: s } = await supabase.auth.getSession();
      if (!s.session) {
        setSignedIn(false);
        setThreads([]);
        return;
      }
      const { data, error } = await supabase
        .from("ai_threads")
        .select("id, title, updated_at")
        .order("updated_at", { ascending: false });
      if (error) setError("Couldn't load your chats.");
      setThreads(data ?? []);
    })();
  }, []);

  async function newChat() {
    const { data, error } = await supabase.from("ai_threads").insert({}).select("id").single();
    if (error || !data) return setError("Couldn't start a new chat.");
    void navigate({ to: "/ai/$threadId", params: { threadId: data.id } });
  }

  async function remove(id: string) {
    const { error } = await supabase.from("ai_threads").delete().eq("id", id);
    if (error) return setError("Couldn't delete that chat.");
    setThreads((t) => t?.filter((x) => x.id !== id) ?? null);
  }

  return (
    <div className="flex h-dvh w-full flex-col bg-black text-white pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-white/15 p-4">
          <Link to="/messages" aria-label="Back to Messages">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <AiAvatar size={36} />
          <h1 className="min-w-0 flex-1 truncate font-display text-xl">Coolerup AI</h1>
          {signedIn && (
            <button
              type="button"
              onClick={() => void newChat()}
              className="flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-sm font-bold text-primary-foreground"
            >
              <Plus className="h-4 w-4" /> New chat
            </button>
          )}
        </div>
        {error && <p className="px-4 pt-3 text-sm text-[#FE2C55]">{error}</p>}
        <div className="flex-1 overflow-y-auto p-2">
          {!signedIn ? (
            <p className="mt-20 text-center text-white/60">Sign in to chat with Coolerup AI.</p>
          ) : threads === null ? (
            <p className="mt-20 text-center text-white/50">Loading…</p>
          ) : threads.length === 0 ? (
            <div className="mt-20 text-center text-white/60">
              <p>No chats yet.</p>
              <button
                type="button"
                onClick={() => void newChat()}
                className="mt-3 text-primary font-bold"
              >
                Start your first chat
              </button>
            </div>
          ) : (
            threads.map((t) => (
              <div key={t.id} className="flex items-center gap-2 rounded-xl p-2 hover:bg-white/5">
                <Link to="/ai/$threadId" params={{ threadId: t.id }} className="min-w-0 flex-1 p-1">
                  <p className="truncate text-sm font-bold">{t.title}</p>
                  <p className="text-xs text-white/50">{new Date(t.updated_at).toLocaleString()}</p>
                </Link>
                <button
                  type="button"
                  onClick={() => void remove(t.id)}
                  aria-label={`Delete chat ${t.title}`}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/45 hover:text-[#FE2C55]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
