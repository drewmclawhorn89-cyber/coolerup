import { readFileSync } from "node:fs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";

const { mockRpc, mockOfferMaybeSingle, mockIsAdmin } = vi.hoisted(() => ({
  mockRpc: vi.fn(),
  mockOfferMaybeSingle: vi.fn(),
  mockIsAdmin: vi.fn(() => false),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "creator-1" },
    isAdmin: mockIsAdmin(),
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: (table: string) => {
      if (table === "creator_subscription_settings") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => mockOfferMaybeSingle(),
            }),
          }),
        };
      }
      return {};
    },
  },
}));

import { CreatorSubscriptionSettings } from "@/components/CreatorSubscriptionSettings";

function renderSettings() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <CreatorSubscriptionSettings />
    </QueryClientProvider>,
  );
}

describe("Creator subscriptions 500-follower gate (UI)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAdmin.mockReturnValue(false);
    mockOfferMaybeSingle.mockResolvedValue({ data: null, error: null });
  });

  it("disables enabling Creator subscriptions below 500 followers and shows the 500-follower notice", async () => {
    mockRpc.mockResolvedValue({ data: 499, error: null });
    renderSettings();

    expect(
      await screen.findByText("You need 500 followers for this. You have 499."),
    ).toBeInTheDocument();
    const toggle = screen.getByRole("switch", { name: "Allow monthly subscriptions" });
    expect(toggle).toBeDisabled();
  });

  it("allows enabling Creator subscriptions once the creator reaches 500 followers", async () => {
    mockRpc.mockResolvedValue({ data: 500, error: null });
    renderSettings();

    const toggle = screen.getByRole("switch", { name: "Allow monthly subscriptions" });
    await waitFor(() => {
      expect(toggle).not.toBeDisabled();
    });
    expect(screen.queryByText(/You need 500 followers/i)).toBeNull();
  });
});

describe("Creator subscriptions 500-follower gate (Postgres trigger)", () => {
  const db = new PGlite();

  beforeAll(async () => {
    await db.exec(`
      CREATE TABLE public.profiles (
        id uuid PRIMARY KEY,
        handle text NOT NULL
      );
      CREATE TABLE public.follows (
        follower_id uuid,
        following_username text NOT NULL
      );
      CREATE TABLE public.user_roles (
        user_id uuid NOT NULL,
        role text NOT NULL
      );
      CREATE TABLE public.account_verification_requests (
        user_id uuid PRIMARY KEY,
        status text NOT NULL DEFAULT 'pending'
      );
      CREATE TABLE public.creator_subscription_settings (
        creator_id uuid PRIMARY KEY,
        enabled boolean NOT NULL DEFAULT false,
        monthly_price_cents integer,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql AS $$
        SELECT coalesce(current_setting('app.is_admin', true), 'false') = 'true'
      $$;
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
    `);
    await db.exec(readFileSync("drizzle/migrations/0030_follower_minimum_10000.sql", "utf8"));
    await db.exec(
      readFileSync("drizzle/migrations/0042_creator_subscriptions_500_followers.sql", "utf8"),
    );

    await db.exec(`
      INSERT INTO public.profiles (id, handle)
      VALUES ('00000000-0000-4000-8000-000000000010', 'rising_creator');
      INSERT INTO public.follows (following_username)
      SELECT 'rising_creator' FROM generate_series(1, 499);
    `);
  });

  afterAll(async () => {
    await db.close();
  });

  it("blocks enabling creator subscriptions at 499 followers", async () => {
    await expect(
      db.exec(`
        INSERT INTO public.creator_subscription_settings (creator_id, enabled, monthly_price_cents)
        VALUES ('00000000-0000-4000-8000-000000000010', true, 499);
      `),
    ).rejects.toThrow("You need at least 500 followers to turn on creator subscriptions.");
  });

  it("allows enabling creator subscriptions at 500 followers while keeping verification at 10,000", async () => {
    await db.exec(`
      INSERT INTO public.follows (following_username) VALUES ('rising_creator');
      INSERT INTO public.creator_subscription_settings (creator_id, enabled, monthly_price_cents)
      VALUES ('00000000-0000-4000-8000-000000000010', true, 499);
    `);

    const row = await db.query<{ enabled: boolean }>(
      "SELECT enabled FROM public.creator_subscription_settings WHERE creator_id = '00000000-0000-4000-8000-000000000010'",
    );
    expect(row.rows[0]?.enabled).toBe(true);

    // Verification remains at 10,000 followers.
    await expect(
      db.exec(`
        INSERT INTO public.account_verification_requests (user_id, status)
        VALUES ('00000000-0000-4000-8000-000000000010', 'pending');
      `),
    ).rejects.toThrow("You need at least 10,000 followers to request verification.");
  });
});
