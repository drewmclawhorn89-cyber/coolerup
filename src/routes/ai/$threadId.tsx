import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { ArrowLeft, Lock, Phone, SendHorizontal, Video } from "lucide-react";
import { toast } from "sonner";
import { AiVoiceCall } from "@/components/AiVoiceCall";
import { AiVideoCall } from "@/components/AiVideoCall";
import { supabase } from "@/integrations/supabase/client";
import { AiAvatar } from "@/components/AiAvatar";
import { useAuth } from "@/hooks/useAuth";
import { aiCallPlan, hasAiCallAccess, useSubscription } from "@/lib/subscriptions";

export const Route = createFileRoute("/ai/$threadId")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "AI conversation \u2014 Coolerup" },
      { name: "description", content: "Your conversation with Coolerup AI." },
      { property: "og:title", content: "AI conversation \\u2014 Coolerup" },
      { property: "og:description", content: "Your conversation with Coolerup AI." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: AiThread,
});

type Msg = { id: string; role: "user" | "assistant"; content: string };

function AiThread() {
  const { threadId } = Route.useParams();
  return <ChatWindow key={threadId} threadId={threadId} />;
}

function ChatWindow({ threadId }: { threadId: string }) {
  const auth = useAuth();
  const navigate = useNavigate();
  // Keeps this screen in step with the account's plan: the call buttons below
  // are decided from the subscription, and the copy that unlocks them can
  // arrive from the account sync a beat after the first render.
  useSubscription(auth.handle);
  const canCall = hasAiCallAccess(auth.handle);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [title, setTitle] = useState("Coolerup AI");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [calling, setCalling] = useState(false);
  const [videoCalling, setVideoCalling] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void (async () => {
      const [{ data: t }, { data, error }] = await Promise.all([
        supabase.from("ai_threads").select("title").eq("id", threadId).maybeSingle(),
        supabase
          .from("ai_messages")
          .select("id, role, content")
          .eq("thread_id", threadId)
          .order("created_at"),
      ]);
      if (t) setTitle(t.title);
      if (error) setError("Couldn't load this chat.");
      setMessages((data ?? []) as Msg[]);
      inputRef.current?.focus();
    })();
  }, [threadId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, busy]);

  async function send() {
    const body = text.trim();
    if (!body || busy) return;
    setText("");
    setError(null);
    setBusy(true);
    const replyId = `r-${Date.now()}`;
    setMessages((m) => [...m, { id: `u-${Date.now()}`, role: "user", content: body }]);
    try {
      const { data: s } = await supabase.auth.getSession();
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${s.session?.access_token ?? ""}`,
        },
        body: JSON.stringify({ threadId, text: body }),
      });
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error ?? "Coolerup AI couldn't reply.");
      }
      setMessages((m) => [...m, { id: replyId, role: "assistant", content: "" }]);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = dec.decode(value, { stream: true });
        setMessages((m) =>
          m.map((x) => (x.id === replyId ? { ...x, content: x.content + chunk } : x)),
        );
      }
      if (title === "New chat") setTitle(body.length > 40 ? `${body.slice(0, 40)}…` : body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Coolerup AI couldn't reply.");
      setText(body);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  const waiting = busy && messages[messages.length - 1]?.role === "user";

  return (
    <div className="flex h-dvh w-full flex-col bg-black text-white pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col">
        {calling && <AiVoiceCall onClose={() => setCalling(false)} />}
        {videoCalling && <AiVideoCall onClose={() => setVideoCalling(false)} />}
        <div className="grid grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-3 border-b border-white/15 p-4">
          <Link to="/ai" aria-label="Back to Coolerup AI chats">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <AiAvatar size={36} />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">Coolerup AI</p>
            <p className="truncate text-xs text-white/50">{title}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              aria-label={
                canCall
                  ? "FaceTime Coolerup AI"
                  : `FaceTime Coolerup AI — ${aiCallPlan().label} perk`
              }
              onClick={() => {
                if (canCall) return setVideoCalling(true);
                toast.error(`FaceTime with Coolerup AI is a ${aiCallPlan().label} perk.`, {
                  action: { label: "Upgrade", onClick: () => void navigate({ to: "/paywall" }) },
                });
                return undefined;
              }}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10"
            >
              {canCall ? <Video className="h-5 w-5" /> : <Lock className="h-4 w-4" />}
            </button>
            <button
              aria-label={
                canCall ? "Call Coolerup AI" : `Call Coolerup AI — ${aiCallPlan().label} perk`
              }
              onClick={() => {
                if (canCall) return setCalling(true);
                toast.error(`Calling Coolerup AI is a ${aiCallPlan().label} perk.`, {
                  action: { label: "Upgrade", onClick: () => void navigate({ to: "/paywall" }) },
                });
                return undefined;
              }}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10"
            >
              {canCall ? <Phone className="h-5 w-5" /> : <Lock className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {messages.length === 0 && !busy && (
            <div className="mt-16 flex flex-col items-center gap-3 text-center text-white/60">
              <AiAvatar size={64} />
              <p>Hi! I'm Coolerup AI. Ask me for video ideas, captions, or anything else.</p>
            </div>
          )}
          {messages.map((m) =>
            m.role === "user" ? (
              <div
                key={m.id}
                className="ml-auto w-fit max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-3 py-2 text-sm text-primary-foreground"
              >
                {m.content}
              </div>
            ) : (
              <div key={m.id} className="prose prose-invert prose-sm max-w-[90%] text-white">
                <ReactMarkdown>{m.content}</ReactMarkdown>
              </div>
            ),
          )}
          {waiting && (
            <p className="text-sm text-white/50" aria-live="polite">
              Coolerup AI is typing…
            </p>
          )}
          {error && <p className="text-sm text-[#FE2C55]">{error}</p>}
          <div ref={endRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
          className="flex items-end gap-2 border-t border-white/15 p-3"
        >
          <textarea
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            rows={1}
            maxLength={4000}
            placeholder="Message Coolerup AI"
            aria-label="Message Coolerup AI"
            className="max-h-32 min-h-10 flex-1 resize-none rounded-2xl border border-white/20 bg-white/10 px-4 py-2 text-base text-white placeholder:text-white/50 outline-hidden focus:border-white sm:text-sm"
          />
          <button
            type="submit"
            disabled={busy || !text.trim()}
            aria-label="Send"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40"
          >
            <SendHorizontal className="h-5 w-5" />
          </button>
        </form>
      </div>
    </div>
  );
}
