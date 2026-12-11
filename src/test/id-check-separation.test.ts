import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderHook, waitFor } from "@testing-library/react";

const io = vi.hoisted(() => ({
  rpc: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: io.rpc,
    storage: {
      from: () => ({ upload: io.upload, remove: io.remove }),
    },
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
  },
}));

import {
  clearAgeVerificationCache,
  fetchAgeVerification,
  submitAgeVerification,
  useAgeVerification,
} from "@/lib/ageVerification";

/**
 * The 16+ account check and the 18+ adult check are two independent approvals.
 * These tests pin that separation: neither status may stand in for the other,
 * on the client or in the database.
 */

const row = (overrides: Record<string, unknown> = {}) => [
  {
    status: "none",
    document_type: null,
    country: null,
    submitted_at: null,
    reviewed_at: null,
    rejection_reason: null,
    is_adult: false,
    exempt: false,
    account_approved: false,
    adult_status: "none",
    adult_submitted_at: null,
    adult_reviewed_at: null,
    adult_rejection_reason: null,
    ...overrides,
  },
];

beforeEach(() => {
  clearAgeVerificationCache();
  io.rpc.mockReset();
  io.upload.mockReset();
  io.remove.mockReset();
  io.upload.mockResolvedValue({ error: null });
  io.remove.mockResolvedValue({ error: null });
});

describe("two approvals, two capabilities", () => {
  it("a 16+ account approval does not unlock adult features", async () => {
    io.rpc.mockResolvedValue({
      data: row({ status: "approved", account_approved: true, adult_status: "none" }),
      error: null,
    });
    const state = await fetchAgeVerification();
    expect(state.status).toBe("approved");
    expect(state.adultStatus).toBe("none");
    expect(state.isAdult).toBe(false);
  });

  it("an 18+ adult approval does not open the account gate", async () => {
    io.rpc.mockResolvedValue({
      data: row({ status: "none", adult_status: "approved", is_adult: true }),
      error: null,
    });
    const state = await fetchAgeVerification();
    expect(state.status).toBe("none");
    expect(state.adultStatus).toBe("approved");
    expect(state.isAdult).toBe(true);
  });

  it("keeps both gates closed when the lookup fails", async () => {
    io.rpc.mockResolvedValue({ data: null, error: new Error("Unavailable") });
    const state = await fetchAgeVerification();
    expect(state.status).toBe("none");
    expect(state.adultStatus).toBe("none");
    expect(state.isAdult).toBe(false);
  });
});

describe("useAgeVerification exposes the approvals separately", () => {
  it("reports idApproved for a 16+ approval and approved for an 18+ one", async () => {
    io.rpc.mockResolvedValue({
      data: row({ status: "approved", account_approved: true, adult_status: "none" }),
      error: null,
    });
    const { result } = renderHook(() => useAgeVerification(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.idApproved).toBe(true);
    expect(result.current.approved).toBe(false);
    expect(result.current.adultStatus).toBe("none");
  });

  it("reports approved for an adult approval without idApproved", async () => {
    io.rpc.mockResolvedValue({
      data: row({ status: "none", adult_status: "approved", is_adult: true }),
      error: null,
    });
    const { result } = renderHook(() => useAgeVerification(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.approved).toBe(true);
    expect(result.current.idApproved).toBe(false);
    expect(result.current.status).toBe("none");
  });

  it("tracks pending and rejected per check", async () => {
    io.rpc.mockResolvedValue({
      data: row({ status: "pending", adult_status: "rejected" }),
      error: null,
    });
    const { result } = renderHook(() => useAgeVerification(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.pending).toBe(true);
    expect(result.current.adultRejected).toBe(true);
    expect(result.current.rejected).toBe(false);
    expect(result.current.adultPending).toBe(false);
  });
});

describe("submissions are filed into the right flow", () => {
  const file = (name: string) => new File(["x"], name, { type: "image/jpeg" });

  it("files the 16+ check with submit_age_verification", async () => {
    io.rpc.mockResolvedValue({ data: "pending", error: null });
    await submitAgeVerification({
      kind: "account",
      document: file("id.jpg"),
      selfie: file("selfie.jpg"),
      documentType: "passport",
      idDateOfBirth: "2000-01-01",
    });
    expect(io.rpc).toHaveBeenCalledWith("submit_age_verification", expect.anything());
    const paths = io.upload.mock.calls.map((c) => c[0] as string);
    expect(paths.every((p) => p.startsWith("user-1/"))).toBe(true);
    expect(paths.some((p) => p.includes("adult-"))).toBe(false);
  });

  it("files the 18+ check with submit_adult_verification", async () => {
    io.rpc.mockResolvedValue({ data: "pending", error: null });
    await submitAgeVerification({
      kind: "adult",
      document: file("id.jpg"),
      selfie: file("selfie.jpg"),
      documentType: "passport",
      idDateOfBirth: "2000-01-01",
    });
    expect(io.rpc).toHaveBeenCalledWith("submit_adult_verification", expect.anything());
    const paths = io.upload.mock.calls.map((c) => c[0] as string);
    expect(paths.every((p) => p.startsWith("user-1/adult-"))).toBe(true);
  });
});

describe("database separation", () => {
  const sql = readFileSync(
    resolve(process.cwd(), "drizzle/migrations/0050_split_16_and_18_id_checks.sql"),
    "utf8",
  );

  const body = (name: string) => {
    const start = sql.indexOf(`function public.${name}`);
    expect(start).toBeGreaterThan(-1);
    const end = sql.indexOf("$$;", start);
    return sql.slice(start, end);
  };

  it("stores the adult check in its own table", () => {
    expect(sql).toContain("create table if not exists public.adult_verifications");
    expect(sql).toContain("revoke insert, update, delete on public.adult_verifications");
  });

  it("keeps the account gate on the 16+ table only", () => {
    const fn = body("account_id_approved");
    expect(fn).toContain("public.age_verifications");
    expect(fn).not.toContain("adult_verifications");
  });

  it("keeps the adult gate on the 18+ table only", () => {
    const fn = body("adult_id_approved");
    expect(fn).toContain("public.adult_verifications");
    expect(fn).not.toContain("public.age_verifications");
  });

  it("never lets the 16+ approval satisfy the adult gate", () => {
    const fn = body("is_age_verified_adult");
    expect(fn).toContain("public.adult_id_approved");
    expect(fn).not.toContain("age_verifications");
  });

  it("reports the two statuses as separate columns", () => {
    expect(sql).toContain("adult_status text");
    expect(sql).toContain("account_approved boolean");
    expect(sql).toContain("left join public.adult_verifications d on d.user_id = u.uid");
    expect(sql).toContain("left join public.age_verifications a on a.user_id = u.uid");
  });

  it("gives each check its own moderator queue and decision", () => {
    expect(sql).toContain("admin_adult_verifications");
    expect(sql).toContain("admin_review_adult_verification");
    const review = body("admin_review_adult_verification");
    expect(review).toContain("update public.adult_verifications");
    expect(review).not.toContain("update public.age_verifications");
  });

  it("refuses an adult approval for an ID that does not prove 18+", () => {
    expect(sql).toContain("interval '18 years'");
    expect(sql).toContain("This ID does not show that you are 18 or older");
  });
});

describe("surfaces read the check they belong to", () => {
  const mature = readFileSync(resolve(process.cwd(), "src/lib/matureVideos.ts"), "utf8");
  const gate = readFileSync(resolve(process.cwd(), "src/components/IdGate.tsx"), "utf8");
  const admin = readFileSync(
    resolve(process.cwd(), "src/components/AgeVerificationAdminPanel.tsx"),
    "utf8",
  );

  it("18+ videos and Dating read the adult status", () => {
    expect(mature).toContain("adultStatus");
    expect(mature).toContain("matureWatchStateForId(birthday, new Date(), adultStatus");
    expect(mature).not.toMatch(/matureWatchStateForId\(birthday, new Date\(\), status/);
  });

  it("the app lock reads the 16+ account status", () => {
    expect(gate).toContain('context="account"');
    expect(gate).toContain("accountAccess");
  });

  it("the admin panel reviews the two queues separately", () => {
    expect(admin).toContain('"admin_age_verifications"');
    expect(admin).toContain('"admin_adult_verifications"');
    expect(admin).toContain('"admin_review_age_verification"');
    expect(admin).toContain('"admin_review_adult_verification"');
  });
});
