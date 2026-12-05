import { createFileRoute } from "@tanstack/react-router";
import { GatewayError, streamResponse } from "@lovable.dev/ai-gateway";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { callerFromRequest, jsonError } from "@/lib/tiktokLinkAuth.server";
import { aiDailyLimit, aiLimitMessage } from "@/lib/aiMessageLimits";
import { AI_SYSTEM_PROMPT, threadTitleFrom } from "@/lib/coolerupAi";

/**
 * Coolerup AI text chat. The caller must be signed in and own the thread.
 * Streams plain text deltas; the user and assistant turns are saved server-side.
 */
export const Route = createFileRoute("/api/ai/chat")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const caller = await callerFromRequest(request);
        if (!caller) return jsonError("Sign in to chat with Coolerup AI.", 401);

        let body: { threadId?: unknown; text?: unknown };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          return jsonError("Invalid request body.");
        }
        const threadId = typeof body.threadId === "string" ? body.threadId : "";
        const text = typeof body.text === "string" ? body.text.trim().slice(0, 4000) : "";
        if (!/^[0-9a-f-]{36}$/i.test(threadId) || !text) return jsonError("Missing message.");

        const { data: thread } = await supabaseAdmin
          .from("ai_threads")
          .select("id, title")
          .eq("id", threadId)
          .eq("user_id", caller.userId)
          .maybeSingle();
        if (!thread) return jsonError("Chat not found.", 404);

        // Daily message allowance by plan, counted server-side since UTC midnight.
        const nowIso = new Date().toISOString();
        const { data: subRow } = await supabaseAdmin
          .from("user_subscriptions")
          .select("plan_id, expires_at")
          .eq("user_id", caller.userId)
          .eq("status", "active")
          .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const planId = subRow?.plan_id ?? null;
        const dayStart = new Date();
        dayStart.setUTCHours(0, 0, 0, 0);
        const { count: usedToday } = await supabaseAdmin
          .from("ai_messages")
          .select("id", { count: "exact", head: true })
          .eq("user_id", caller.userId)
          .eq("role", "user")
          .gte("created_at", dayStart.toISOString());
        if ((usedToday ?? 0) >= aiDailyLimit(planId)) return jsonError(aiLimitMessage(planId), 429);

        const { error: insErr } = await supabaseAdmin
          .from("ai_messages")
          .insert({ thread_id: threadId, user_id: caller.userId, role: "user", content: text });
        if (insErr) {
          console.error("ai user message save failed", insErr);
          return jsonError("Couldn't save your message.", 500);
        }
        const updates: { updated_at: string; title?: string } = { updated_at: new Date().toISOString() };
        if (thread.title === "New chat") updates.title = threadTitleFrom(text);
        await supabaseAdmin.from("ai_threads").update(updates).eq("id", threadId);

        const { data: history } = await supabaseAdmin
          .from("ai_messages")
          .select("role, content")
          .eq("thread_id", threadId)
          .order("created_at", { ascending: true })
          .limit(60);

        const input = (history ?? []).map((m) =>
          m.role === "assistant"
            ? { role: "assistant" as const, content: m.content }
            : { role: "user" as const, content: m.content },
        );

        let stream;
        try {
          stream = await streamResponse({
            model: "openai/gpt-6-astra",
            instructions: AI_SYSTEM_PROMPT,
            input,
          });
        } catch (err) {
          console.error("Coolerup AI start failed", err instanceof GatewayError ? err.code : err);
          return jsonError("Coolerup AI is busy right now. Try again in a moment.", 503);
        }

        const encoder = new TextEncoder();
        const out = new ReadableStream<Uint8Array>({
          async start(controller) {
            let full = "";
            try {
              for await (const event of stream) {
                if (event.type === "response.output_text.delta") {
                  full += event.delta;
                  controller.enqueue(encoder.encode(event.delta));
                }
              }
            } catch (err) {
              console.error("Coolerup AI stream failed", err instanceof GatewayError ? err.code : err);
              if (!full) controller.enqueue(encoder.encode("Sorry, something went wrong. Try again."));
            }
            if (full.trim()) {
              const { error } = await supabaseAdmin.from("ai_messages").insert({
                thread_id: threadId,
                user_id: caller.userId,
                role: "assistant",
                content: full.slice(0, 20000),
              });
              if (error) console.error("ai reply save failed", error);
            }
            controller.close();
          },
        });
        return new Response(out, {
          headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
        });
      },
    },
  },
});
