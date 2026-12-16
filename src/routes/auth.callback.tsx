import { useEffect } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/auth/callback")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [{ title: "Signing in — Coolerup" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: AuthCallback,
});

function AuthCallback() {
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        await supabase.auth.exchangeCodeForSession(window.location.href);
      } catch {
        // Navigate home regardless so the callback screen never stalls.
      } finally {
        if (active) {
          void navigate({ to: "/", replace: true });
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [navigate]);

  return (
    <div className="fixed inset-0 z-50 flex min-h-dvh items-center justify-center bg-black text-white">
      <p className="text-sm font-medium text-white">Signing you in...</p>
    </div>
  );
}
