import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks=vi.hoisted(()=>({verify:vi.fn(), persist:vi.fn(), intent:vi.fn()}));
vi.mock("@tanstack/react-start",()=>({createServerFn:()=>{
  const builder={middleware:()=>builder,validator:()=>builder,inputValidator:()=>builder,handler:(fn:unknown)=>fn};
  return builder;
}}));
vi.mock("@/integrations/supabase/auth-middleware",()=>({requireSupabaseAuth:{}}));
vi.mock("@/lib/appSubscription.server",()=>({persistServerAppSubscription:mocks.persist}));
vi.mock("@/lib/subscriptionGiftCards.functions",()=>({generateCoolerupGiftCode:vi.fn()}));
vi.mock("@/lib/stripe.server",()=>({
  PAYMENT_FAILED_MESSAGE:"Payment did not go through",stripeServerConfigured:()=>true,
  verifyStripeIntentForUser:mocks.verify, verifyStripeSetup:vi.fn(),
  createStripePaymentIntent:mocks.intent,createStripeSetupIntent:vi.fn(),stripeStatus:vi.fn(),
}));
import { confirmStripePurchase } from "@/lib/stripePurchases.functions";
import { createStripeIntent } from "@/lib/stripe.functions";

const confirm=confirmStripePurchase as unknown as (args:{data:{paymentIntentId:string};context:{userId:string}})=>Promise<{ok:boolean;expiresAt?:string}>;
const create=createStripeIntent as unknown as (args:{data:{purpose:"plan";planId:string;billing:"yearly"};context:{userId:string}})=>Promise<unknown>;

describe("yearly card purchase verification",()=>{
  beforeEach(()=>{vi.clearAllMocks();mocks.persist.mockResolvedValue(undefined);mocks.intent.mockResolvedValue({ok:true});});
  it.each([["plus",2400],["pro",4800],["vip",7200]] as const)("creates %s annual intent for %i cents with yearly metadata",async(plan,cents)=>{
    await create({data:{purpose:"plan",planId:plan,billing:"yearly"},context:{userId:"buyer"}});
    expect(mocks.intent).toHaveBeenCalledWith(expect.objectContaining({amountCents:cents,metadata:{planId:plan,billing:"yearly"}}));
  });
  it.each([["plus",2400],["pro",4800],["vip",7200]] as const)("verified %s annual payment persists one year",async(plan,cents)=>{
    mocks.verify.mockResolvedValue({ok:true,amountCents:cents,metadata:{purpose:"plan",planId:plan,billing:"yearly"}});
    const before=Date.now();
    const result=await confirm({data:{paymentIntentId:"pi_yearly"},context:{userId:"buyer"}});
    expect(result.ok).toBe(true);
    expect(mocks.persist).toHaveBeenCalledWith(expect.objectContaining({userId:"buyer",planId:plan,billing:"yearly",autoRenew:false,status:"active"}));
    const end=Date.parse(result.expiresAt??"");
    expect(end).toBeGreaterThanOrEqual(before+365*86400000);
    expect(end).toBeLessThanOrEqual(Date.now()+365*86400000);
  });
  it("refuses a monthly amount attached to a yearly payment",async()=>{
    mocks.verify.mockResolvedValue({ok:true,amountCents:200,metadata:{purpose:"plan",planId:"plus",billing:"yearly"}});
    expect((await confirm({data:{paymentIntentId:"pi_underpaid"},context:{userId:"buyer"}})).ok).toBe(false);
    expect(mocks.persist).not.toHaveBeenCalled();
  });
  it("never grants an unverified annual payment",async()=>{
    mocks.verify.mockResolvedValue({ok:false,configured:true,message:"Not paid"});
    expect((await confirm({data:{paymentIntentId:"pi_pending"},context:{userId:"buyer"}})).ok).toBe(false);
    expect(mocks.persist).not.toHaveBeenCalled();
  });
});