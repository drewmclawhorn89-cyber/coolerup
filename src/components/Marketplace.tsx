import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  ImagePlus,
  Loader2,
  MapPin,
  Plus,
  Receipt,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { untypedDb } from "@/lib/untypedDb";
import { CardCheckoutForm } from "@/components/CardCheckoutForm";
import { checkMarketplaceCardPurchase, formatMarketplaceUsdFromCents } from "@/lib/marketplace";
import {
  confirmMarketplaceCheckout,
  confirmMarketplacePaymentIntent,
  createMarketplaceCheckout,
  createMarketplacePaymentIntent,
  marketplacePaymentStatus,
  myMarketplaceOrders,
  type MarketplaceOrderSummary,
} from "@/lib/marketplace.functions";

export type MarketItem = {
  id: string;
  userId?: string | null;
  title: string;
  price: number;
  image: string;
  location: string;
  seller: string;
  category: string;
  description: string;
  isSold?: boolean;
  buyerId?: string | null;
};

/** Shape of a `marketplace_items` row (columns beyond base table added via migration). */
type MarketItemRow = {
  id: string;
  user_id?: string | null;
  title: string;
  price: number | string | null;
  image_url: string | null;
  location: string | null;
  category: string | null;
  description: string | null;
  seller_username: string | null;
  created_at: string | null;
  is_sold?: boolean | null;
  buyer_id?: string | null;
};

const CATEGORIES = [
  "All",
  "Vehicles",
  "Property",
  "Apparel",
  "Electronics",
  "Family",
  "Home",
  "Hobbies",
  "Free",
];

const inputCls =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-black outline-none";
const EMPTY = { title: "", price: "", description: "", location: "", image: "", category: "Home" };
type FormState = typeof EMPTY;
const SELL_CATS = CATEGORIES.filter((c) => c !== "All" && c !== "Free");

function CheckoutModal({
  item,
  priceCents,
  publishableKeyHint,
  onClose,
  onPurchased,
}: {
  item: MarketItem;
  priceCents: number;
  publishableKeyHint: string | null;
  onClose: () => void;
  onPurchased: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 p-3 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Buy ${item.title}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-black shadow-xl"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-blue-600">
              Marketplace Checkout
            </p>
            <h3 className="text-base font-bold leading-snug">{item.title}</h3>
            <p className="text-xs text-gray-500">Sold by @{item.seller}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close checkout"
            className="rounded-full p-1 text-gray-500 hover:bg-gray-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <CardCheckoutForm
          title={item.title}
          amountCents={priceCents}
          theme="light"
          publishableKeyHint={publishableKeyHint}
          submitLabel={`Pay ${formatMarketplaceUsdFromCents(priceCents)}`}
          onCreateIntent={async () => {
            const res = await createMarketplacePaymentIntent({ data: { itemId: item.id } });
            if (!res.ok) return { ok: false, configured: res.configured, message: res.message };
            return {
              ok: true,
              clientSecret: res.clientSecret,
              publishableKey: res.publishableKey,
              meta: { orderId: res.orderId },
            };
          }}
          onConfirmPayment={async (paymentIntentId, meta) => {
            const orderId = String(meta?.["orderId"] ?? "");
            const res = await confirmMarketplacePaymentIntent({
              data: { orderId, paymentIntentId },
            });
            if (!res.ok) return { ok: false, message: res.message };
            return { ok: true };
          }}
          onHostedCheckout={async () => {
            const res = await createMarketplaceCheckout({ data: { itemId: item.id } });
            if (!res.ok) return { ok: false, message: res.message };
            return { ok: true, url: res.url };
          }}
          onSuccess={onPurchased}
          onCancel={onClose}
        />
      </div>
    </div>
  );
}

function OrdersModal({
  orders,
  loading,
  onClose,
}: {
  orders: MarketplaceOrderSummary[];
  loading: boolean;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 p-3 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Marketplace orders"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-black shadow-xl"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-base font-bold">
            <Receipt className="h-4 w-4 text-blue-600" />
            Your Marketplace orders
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close orders"
            className="rounded-full p-1 text-gray-500 hover:bg-gray-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-8 text-sm text-gray-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Loading orders…
          </div>
        ) : orders.length === 0 ? (
          <p className="py-8 text-center text-sm text-gray-500">
            You haven&apos;t bought or sold any items by card yet.
          </p>
        ) : (
          <div className="space-y-2.5">
            {orders.map((order) => (
              <div key={order.id} className="rounded-xl border border-gray-200 p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{order.itemTitle}</p>
                    <p className="text-xs text-gray-500">
                      {order.role === "seller" ? "Sold by you" : "Purchased by you"}
                      {order.cardBrand && order.cardLast4
                        ? ` · ${order.cardBrand} •••• ${order.cardLast4}`
                        : ""}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-bold tabular-nums">
                      {formatMarketplaceUsdFromCents(order.amountCents)}
                    </p>
                    <span className="inline-block rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-bold uppercase text-green-700">
                      {order.status}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Detail({
  item,
  viewerId,
  onBack,
  onSignIn,
  onBuy,
}: {
  item: MarketItem;
  viewerId: string | null;
  onBack: () => void;
  onSignIn: () => void;
  onBuy: (priceCents: number) => void;
}) {
  const purchaseCheck = checkMarketplaceCardPurchase({
    price: item.price,
    isSold: item.isSold,
    sellerId: item.userId,
    viewerId,
  });

  const viewerBoughtIt = Boolean(item.isSold && viewerId && item.buyerId === viewerId);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-[calc(5rem+env(safe-area-inset-bottom))]">
      <button
        type="button"
        onClick={onBack}
        aria-label="Back"
        className="absolute left-3 top-[max(3rem,env(safe-area-inset-top))] z-10 rounded-full bg-white/90 p-2 shadow"
      >
        <ArrowLeft className="h-5 w-5" />
      </button>
      <img src={item.image} alt={item.title} className="aspect-square w-full object-cover" />
      <div className="space-y-2 p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-2xl font-bold">{item.price === 0 ? "Free" : `$${item.price}`}</p>
          {item.isSold && (
            <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-3 py-1 text-xs font-bold text-green-800">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {viewerBoughtIt ? "Purchased by you" : "Sold"}
            </span>
          )}
        </div>
        <h2 className="text-lg">{item.title}</h2>
        <p className="flex items-center gap-1 text-sm text-gray-500">
          <MapPin className="h-4 w-4" />
          {item.location}
        </p>
        <p className="pt-2 text-sm">{item.description}</p>
        <div className="mt-3 flex items-center gap-3 rounded-xl bg-gray-100 p-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gray-300 font-bold uppercase">
            {item.seller[0]}
          </div>
          <div>
            <p className="text-xs text-gray-500">Seller</p>
            <a href={`/u/${item.seller}`} className="font-semibold">
              @{item.seller}
            </a>
          </div>
        </div>

        <div className="space-y-2 pt-2">
          {purchaseCheck.ok ? (
            <button
              type="button"
              onClick={() => {
                if (!viewerId) {
                  onSignIn();
                  return;
                }
                onBuy(purchaseCheck.priceCents);
              }}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#fe2c55] py-3 font-bold text-white transition hover:opacity-95"
            >
              <CreditCard className="h-4 w-4" />
              Buy with Card · {formatMarketplaceUsdFromCents(purchaseCheck.priceCents)}
            </button>
          ) : purchaseCheck.reason === "below_minimum" ? (
            <p className="rounded-lg bg-gray-100 px-3 py-2 text-center text-xs text-gray-600">
              {purchaseCheck.message}
            </p>
          ) : null}

          <a
            href={`/messages?user=${encodeURIComponent(item.seller)}`}
            className="block rounded-lg bg-blue-600 py-3 text-center font-bold text-white"
          >
            Message seller
          </a>
        </div>
      </div>
    </div>
  );
}

function SellForm({
  onClose,
  onPost,
}: {
  onClose: () => void;
  onPost: (f: FormState, file: File | null) => Promise<boolean>;
}) {
  const [form, setForm] = useState(EMPTY);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: e.target.value });
  const pickImage = (f?: File) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) return void toast.error("Choose an image file.");
    setFile(f);
    const r = new FileReader();
    r.onload = () => setForm((s) => ({ ...s, image: String(r.result) }));
    r.readAsDataURL(f);
  };
  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-[430px] space-y-3 overflow-y-auto rounded-t-2xl bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] text-black"
      >
        <h3 className="text-lg font-bold">Create listing</h3>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => pickImage(e.target.files?.[0])}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border border-dashed border-gray-400 text-gray-500"
        >
          {form.image ? (
            <img src={form.image} alt="Preview" className="h-full w-full object-cover" />
          ) : (
            <span className="flex items-center gap-2">
              <ImagePlus className="h-5 w-5" />
              Add photo
            </span>
          )}
        </button>
        <input
          className={inputCls}
          placeholder="Title"
          value={form.title}
          onChange={set("title")}
        />
        <input
          className={inputCls}
          placeholder="Price"
          inputMode="decimal"
          value={form.price}
          onChange={set("price")}
        />
        <select className={inputCls} value={form.category} onChange={set("category")}>
          {SELL_CATS.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <input
          className={inputCls}
          placeholder="Location"
          value={form.location}
          onChange={set("location")}
        />
        <textarea
          className={inputCls}
          rows={3}
          placeholder="Description"
          value={form.description}
          onChange={set("description")}
        />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-lg bg-gray-100 py-3 font-bold"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const ok = await onPost(form, file);
              setBusy(false);
              if (ok) onClose();
            }}
            className="flex-1 rounded-lg bg-blue-600 py-3 font-bold text-white disabled:opacity-60"
          >
            {busy ? "Posting..." : "Post"}
          </button>
        </div>
      </div>
    </div>
  );
}

function mapRows(rows: MarketItemRow[]): MarketItem[] {
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id ?? null,
    title: r.title,
    price: Number(r.price),
    image: r.image_url || `https://picsum.photos/seed/${r.id}/400/400`,
    location: r.location || "Nearby",
    seller: r.seller_username ?? "Someone",
    category: r.category || "Home",
    description: r.description || "No description.",
    isSold: Boolean(r.is_sold),
    buyerId: r.buyer_id ?? null,
  }));
}

export function Marketplace() {
  const auth = useAuth();
  const [items, setItems] = useState<MarketItem[]>([]);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");
  const [open, setOpen] = useState<MarketItem | null>(null);
  const [selling, setSelling] = useState(false);
  const [checkout, setCheckout] = useState<{ item: MarketItem; priceCents: number } | null>(null);
  const [publishableKeyHint, setPublishableKeyHint] = useState<string | null>(null);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [orders, setOrders] = useState<MarketplaceOrderSummary[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);

  const shown = useMemo(
    () =>
      items.filter(
        (i) =>
          (cat === "All" || i.category === cat || (cat === "Free" && i.price === 0)) &&
          i.title.toLowerCase().includes(q.trim().toLowerCase()),
      ),
    [items, q, cat],
  );

  useEffect(() => {
    let live = true;
    void untypedDb
      .from("marketplace_items")
      .select(
        "id, user_id, title, price, image_url, location, category, description, seller_username, created_at, is_sold, buyer_id",
      )
      .order("created_at", { ascending: false })
      .limit(100)
      .then(async ({ data, error }) => {
        if (!live) return;
        if (!error && data) {
          setItems(mapRows(data as MarketItemRow[]));
          return;
        }
        // Fallback if the is_sold/buyer_id migration hasn't been applied yet.
        const fallback = await untypedDb
          .from("marketplace_items")
          .select(
            "id, user_id, title, price, image_url, location, category, description, seller_username, created_at",
          )
          .order("created_at", { ascending: false })
          .limit(100);
        if (!live) return;
        if (fallback.error) {
          console.error("Failed to load marketplace items", fallback.error);
          return;
        }
        setItems(mapRows((fallback.data ?? []) as MarketItemRow[]));
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!auth.user?.id) return;
    let alive = true;
    marketplacePaymentStatus()
      .then((status) => {
        if (alive && status.publishableKey) setPublishableKeyHint(status.publishableKey);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [auth.user?.id]);

  const markItemSold = useCallback((itemId: string, buyerId: string | null) => {
    setItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, isSold: true, buyerId } : it)),
    );
    setOpen((cur) => (cur && cur.id === itemId ? { ...cur, isSold: true, buyerId } : cur));
  }, []);

  // Confirm Marketplace Checkout return (?market_session_id=...)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get("market_session_id");
    const canceled = params.get("market_canceled");

    if (canceled) {
      toast.message("Checkout canceled — your card wasn't charged.");
      params.delete("market_canceled");
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`;
      window.history.replaceState({}, "", nextUrl);
    }

    if (!sessionId || !sessionId.startsWith("cs_") || !auth.user?.id) return;
    let alive = true;
    confirmMarketplaceCheckout({ data: { sessionId } })
      .then((res) => {
        if (!alive) return;
        if (res.ok) {
          if (res.itemId) markItemSold(res.itemId, auth.user?.id ?? null);
          toast.success(
            res.alreadyPaid
              ? "Order already confirmed."
              : `Purchase complete (${formatMarketplaceUsdFromCents(res.amountCents)})!`,
          );
        } else {
          toast.error(res.message);
        }
      })
      .catch(() => {
        if (alive) toast.error("Couldn't confirm that card purchase.");
      })
      .finally(() => {
        params.delete("market_session_id");
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`;
        window.history.replaceState({}, "", nextUrl);
      });
    return () => {
      alive = false;
    };
  }, [auth.user?.id, markItemSold]);

  const openOrders = async () => {
    if (!auth.user) {
      auth.signIn();
      return;
    }
    setOrdersOpen(true);
    setLoadingOrders(true);
    try {
      const list = await myMarketplaceOrders();
      setOrders(list);
    } catch {
      setOrders([]);
    } finally {
      setLoadingOrders(false);
    }
  };

  const post = async (f: FormState, file: File | null) => {
    if (!auth.user || !auth.handle) {
      toast.error("Sign in to sell.");
      return false;
    }
    const price = Number(f.price);
    if (!f.title.trim() || f.price.trim() === "" || !Number.isFinite(price) || price < 0) {
      toast.error("Add a title and valid price.");
      return false;
    }
    let imageUrl: string | null = null;
    if (file) {
      const path = `${auth.user.id}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      let bucket = "marketplace";
      let up = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type });
      if (up.error) {
        bucket = "videos";
        up = await supabase.storage
          .from(bucket)
          .upload(`${auth.user.id}/marketplace/${path.slice(auth.user.id.length + 1)}`, file, {
            contentType: file.type,
          });
      }
      if (up.error) {
        toast.error(`Couldn't upload the photo: ${up.error.message}`);
        return false;
      }
      imageUrl = supabase.storage
        .from(bucket)
        .getPublicUrl(
          bucket === "videos"
            ? `${auth.user.id}/marketplace/${path.slice(auth.user.id.length + 1)}`
            : path,
        ).data.publicUrl;
    }
    const { data, error } = await untypedDb
      .from("marketplace_items")
      .insert({
        user_id: auth.user.id,
        seller_username: auth.handle,
        title: f.title.trim(),
        price,
        image_url: imageUrl,
        location: f.location.trim() || null,
        category: f.category,
        description: f.description.trim() || null,
      })
      .select("id")
      .single();
    if (error) {
      toast.error(`Couldn't post your listing: ${error.message ?? "unknown error"}`);
      return false;
    }
    setItems((s) => [
      {
        id: data.id,
        userId: auth.user?.id ?? null,
        title: f.title.trim(),
        price,
        image: imageUrl || f.image || `https://picsum.photos/seed/${data.id}/400/400`,
        location: f.location.trim() || "Nearby",
        seller: auth.handle!,
        category: f.category,
        description: f.description.trim() || "No description.",
        isSold: false,
      },
      ...s,
    ]);
    toast.success("Listing posted!");
    return true;
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-white text-black">
      {open ? (
        <Detail
          item={open}
          viewerId={auth.user?.id ?? null}
          onBack={() => setOpen(null)}
          onSignIn={auth.signIn}
          onBuy={(priceCents) => setCheckout({ item: open, priceCents })}
        />
      ) : (
        <>
          <div className="shrink-0 px-3 pb-2 pt-[calc(3rem+env(safe-area-inset-top))]">
            <div className="flex items-center gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-gray-100 px-3">
                <Search className="h-4 w-4 text-gray-500" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search Marketplace"
                  className="w-full bg-transparent py-2 text-sm outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => void openOrders()}
                aria-label="My Marketplace orders"
                className="flex shrink-0 items-center gap-1 rounded-full bg-gray-100 px-3 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-200"
              >
                <Receipt className="h-3.5 w-3.5" />
                Orders
              </button>
            </div>
            <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto">
              {CATEGORIES.map((c) => (
                <button
                  type="button"
                  key={c}
                  onClick={() => setCat(c)}
                  className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[13px] font-medium ${cat === c ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-700"}`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-32">
            {shown.length === 0 && (
              <p className="py-10 text-center text-sm text-gray-500">No listings found.</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              {shown.map((i) => (
                <button
                  type="button"
                  key={i.id}
                  onClick={() => setOpen(i)}
                  className="relative min-w-0 text-left"
                >
                  <div className="relative overflow-hidden rounded-lg">
                    <img
                      src={i.image}
                      alt={i.title}
                      loading="lazy"
                      className={`aspect-square w-full object-cover ${i.isSold ? "opacity-70" : ""}`}
                    />
                    {i.isSold ? (
                      <span className="absolute left-2 top-2 rounded-full bg-black/80 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                        Sold
                      </span>
                    ) : i.price === 0 ? (
                      <span className="absolute left-2 top-2 rounded-full bg-green-600/90 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                        Free
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 font-bold">{i.price === 0 ? "Free" : `$${i.price}`}</p>
                  <p className="truncate text-[13px]">{i.title}</p>
                  <p className="truncate text-[11px] text-gray-500">{i.location}</p>
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSelling(true)}
            aria-label="Sell an item"
            className="fixed bottom-20 right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-white text-black shadow-lg"
          >
            <Plus className="h-7 w-7" />
          </button>
        </>
      )}
      {selling && <SellForm onClose={() => setSelling(false)} onPost={post} />}
      {checkout && (
        <CheckoutModal
          item={checkout.item}
          priceCents={checkout.priceCents}
          publishableKeyHint={publishableKeyHint}
          onClose={() => setCheckout(null)}
          onPurchased={() => {
            markItemSold(checkout.item.id, auth.user?.id ?? null);
            setCheckout(null);
            toast.success(`Purchased "${checkout.item.title}"!`);
          }}
        />
      )}
      {ordersOpen && (
        <OrdersModal orders={orders} loading={loadingOrders} onClose={() => setOrdersOpen(false)} />
      )}
    </div>
  );
}
