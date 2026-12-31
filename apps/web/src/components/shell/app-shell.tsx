"use client";

import { HELP, HelpTip } from "@/components/ui/help-tip";
import clsx from "clsx";
import {
  Bell,
  Calculator,
  ChartNoAxesColumn,
  ChevronDown,
  House,
  IndianRupee,
  LayoutGrid,
  LogOut,
  MessagesSquare,
  Radar,
  Package,
  Plus,
  Siren,
  Settings,
  Sparkles,
  Truck,
  Undo2,
  Upload,
  Users,
  Zap,
  CircleHelp,
  Gauge,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, type ReactNode, Suspense, useCallback, useContext, useEffect, useRef, useState } from "react";
import { BookingPanel } from "@/components/booking/booking-panel";
import { Logo } from "@/components/ui/logo";
import { ViewToggle } from "@/components/shell/view-toggle";
import { getBell, getIssues, getMe, getOrders, logout, markAllRead, markRead, type Me, searchAll, type SearchHit } from "@/lib/api";
import { AnimatePresence, motion } from "motion/react";
import { useLive } from "@/lib/use-live";

type Counts = Partial<Record<string, number>>;

/** The daily work, in the order a shipping day runs: orders in, pickups out, problems solved, money in. */
const SPACES = [
  { href: "/", label: "Home", short: "Home", icon: Zap },
  { href: "/orders", label: "Orders", short: "Orders", icon: Package, count: (c: Counts) => c.NEW },
  { href: "/pickups", label: "Pickups", short: "Pickups", icon: Truck },
  { href: "/issues", label: "Issues", short: "Issues", icon: Siren, count: (c: Counts) => c.ISSUES_OURS },
  { href: "/payments", label: "Money", short: "Money", icon: IndianRupee },
  { href: "/room", label: "Courier groups", short: "Groups", icon: Users },
] as const;

/** Everything else, one click away. */
const RECORDS = [
  { href: "/returns", label: "Returns", icon: Undo2 },
  { href: "/incidents", label: "Incidents", icon: Radar },
  { href: "/overview", label: "Today's numbers", icon: House },
  { href: "/reports", label: "Reports", icon: ChartNoAxesColumn },
  { href: "/kpis", label: "Is it working?", icon: Gauge },
  { href: "/rates", label: "Rate calculator", icon: Calculator },
  { href: "/triage", label: "Chat import", icon: MessagesSquare },
  { href: "/agent", label: "Ask AI", icon: Sparkles },
  { href: "/setup", label: "Company setup", icon: Settings },
  { href: "/settings", label: "Settings", icon: Settings },
  { href: "/help", label: "How to use", icon: CircleHelp },
] as const;

/**
 * Role-based menus (L6): each person sees their own work, nothing more to learn.
 * The founder (ADMIN) sees everything. The API checks roles again on every call.
 */
const ROLE_MENU: Record<string, string[]> = {
  OPS: ["/", "/orders", "/pickups", "/issues", "/payments", "/room", "/returns", "/incidents", "/overview", "/rates", "/triage", "/agent", "/settings", "/help"],
  FINANCE: ["/", "/orders", "/issues", "/payments", "/returns", "/overview", "/reports", "/help"],
  SUPPORT: ["/", "/orders", "/issues", "/room", "/returns", "/incidents", "/agent", "/help"],
  WAREHOUSE: ["/", "/orders", "/pickups", "/returns", "/help"],
};

/** The team, each with its own colour everywhere in the product. */
export const TEAM = [
  { name: "Triage", job: "reads every courier message", cls: "bg-brand-orange text-white" },
  { name: "Chaser", job: "holds couriers to their time", cls: "bg-brand-pink text-white" },
  { name: "Proof", job: "checks every excuse", cls: "bg-navy text-white" },
  { name: "Payment", job: "nothing ships unpaid", cls: "bg-brand-yellow text-navy" },
] as const;

/** Booking, cancelling and changing orders. Mirrors the API's roles. */
export const SHIPPER_ROLES = ["ADMIN", "OPS", "WAREHOUSE"];
const MONEY_ROLES = ["ADMIN", "FINANCE", "OPS"];
const hiddenFor = (href: string, role: string | undefined) =>
  !!role && ((href === "/payments" && !MONEY_ROLES.includes(role)) || (!!ROLE_MENU[role] && !ROLE_MENU[role].includes(href)));

type ShellActions = { openBooking: (mode?: "single" | "bulk") => void; me: Me | null; canShip: boolean };
const ShellContext = createContext<ShellActions>({ openBooking: () => {}, me: null, canShip: false });
export const useShell = () => useContext(ShellContext);

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

/** Menu badges: new orders, and issues waiting on us. */
const loadCounts = async () => {
  const [orders, issues] = await Promise.all([getOrders({ size: 5 }), getIssues({ waiting: "OURS" })]);
  return { counts: { ...orders.counts, ISSUES_OURS: issues.total } as Counts };
};

export function AppShell({ children }: { children: ReactNode }) {
  const [booking, setBooking] = useState<null | "single" | "bulk">(null);
  const [me, setMe] = useState<Me | null>(null);
  const { data } = useLive(loadCounts, 30_000);
  const counts: Counts = data?.counts ?? {};
  const openBooking = useCallback((mode: "single" | "bulk" = "single") => setBooking(mode), []);

  useEffect(() => {
    getMe().then((m) => {
      // Vendor partners have their own phone view.
      if (m.role === "VENDOR") window.location.replace("/v");
      if (m.role === "COURIER") window.location.replace("/p");
      else setMe(m);
    }, () => {});
  }, []);
  const canShip = !!me && SHIPPER_ROLES.includes(me.role);

  return (
    <ShellContext.Provider value={{ openBooking, me, canShip }}>
      <div className="min-h-screen pb-40 md:pb-0">
        <header className="sticky top-0 z-30 border-b border-line bg-white/85 backdrop-blur-xl">
          <div className="mx-auto flex h-16 max-w-[1400px] items-center gap-2 px-4 sm:gap-3 sm:px-6">
            <Link href="/" className="min-w-0 shrink" aria-label="Home">
              <Logo compact />
            </Link>
            <CommandBar />
            <span className="ml-auto" />
            <TeamFaces />
            <ViewToggle />
            <RecordsMenu role={me?.role} />
            <BellMenu />
            <UserMenu me={me} />
          </div>
          <div className="mx-auto hidden h-14 max-w-[1400px] items-center gap-3 px-4 sm:px-6 md:flex">
            <Suspense fallback={<Spaces pathname={null} role={me?.role} />}>
              <ActiveSpaces role={me?.role} counts={counts} />
            </Suspense>
            <span className="ml-auto" />
            <Suspense>
              <OnShipping>
                {canShip ? (
                  <>
                    <button
                      onClick={() => openBooking("bulk")}
                      className="hidden h-9 items-center lg:flex gap-2 rounded-full border border-line bg-white px-4 text-[13px] font-semibold text-ink-2 transition-colors hover:bg-page"
                    >
                      <Upload size={15} /> Bulk upload
                    </button>
                    <button
                      onClick={() => openBooking("single")}
                      className="flex h-9 shrink-0 items-center gap-2 rounded-full bg-brand-orange px-4 text-[13px] font-semibold text-white shadow-[0_6px_16px_rgba(31,79,209,0.3)] transition-all hover:-translate-y-0.5 hover:bg-brand-orange-dark"
                    >
                      <Plus size={16} /> Create order
                    </button>
                  </>
                ) : null}
              </OnShipping>
            </Suspense>
          </div>
        </header>

        <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 lg:py-8">{children}</main>

        {/* Phone: a floating dock of the AI workspaces */}
        <Suspense>
          <PhoneDock role={me?.role} />
        </Suspense>
        {canShip ? (
          <Suspense>
            <PhoneCreate onOpen={() => openBooking("single")} />
          </Suspense>
        ) : null}

        {booking ? <BookingPanel key={booking} open initialMode={booking} onClose={() => setBooking(null)} /> : null}
      </div>
    </ShellContext.Provider>
  );
}

function ActiveSpaces({ role, counts }: { role?: string; counts?: Counts }) {
  return <Spaces pathname={usePathname()} role={role} counts={counts} />;
}

/** The AI workspaces: a black pill bar, the current one in yellow. */
function Spaces({ pathname, role, counts = {} }: { pathname: string | null; role?: string; counts?: Counts }) {
  return (
    <nav aria-label="Main" className="flex items-center gap-1 rounded-full bg-brand-orange p-1 shadow-[0_8px_20px_rgba(31,79,209,0.25)]">
      {SPACES.filter((s) => !hiddenFor(s.href, role)).map((s) => {
        const active = pathname !== null && isActive(pathname, s.href);
        const Icon = s.icon;
        return (
          <Link
            key={s.href}
            href={s.href}
            aria-current={active ? "page" : undefined}
            className={clsx("relative flex items-center gap-2 rounded-full px-4 py-1.5 text-[13px] font-semibold transition-colors", active ? "text-navy" : "text-white/75 hover:text-white")}
          >
            {active ? <motion.span layoutId="space-pill" className="absolute inset-0 rounded-full bg-brand-yellow" transition={{ type: "spring", stiffness: 420, damping: 34 }} /> : null}
            <Icon size={15} className="relative" />
            <span className="relative">{s.label}</span>
            {"count" in s && s.count(counts) ? <span className="relative min-w-5 rounded-full bg-brand-pink px-1.5 text-center text-[11px] font-bold leading-5 text-white">{s.count(counts)}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}

function PhoneDock({ role }: { role?: string }) {
  const pathname = usePathname() ?? "";
  return (
    <nav aria-label="AI workspaces" className="fixed inset-x-3 bottom-3 z-40 flex items-center justify-between rounded-full bg-brand-orange p-1.5 shadow-[0_12px_30px_rgba(31,79,209,0.35)] md:hidden">
      {SPACES.filter((s) => s.href !== "/room" && !hiddenFor(s.href, role)).map((s) => {
        const active = isActive(pathname, s.href);
        const Icon = s.icon;
        return (
          <Link key={s.href} href={s.href} aria-current={active ? "page" : undefined} className={clsx("relative flex flex-1 flex-col items-center gap-0.5 rounded-full py-1.5 text-[10.5px] font-semibold", active ? "text-navy" : "text-white/70")}>
            {active ? <motion.span layoutId="dock-pill" className="absolute inset-0 rounded-full bg-brand-yellow" transition={{ type: "spring", stiffness: 420, damping: 34 }} /> : null}
            <Icon size={17} className="relative" />
            <span className="relative">{s.short}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * One box for everything (L8): Ctrl+K from anywhere. An order number, AWB, phone or name shows the
 * order with its parcel, cases and money as you type; anything else goes to the AI.
 */
function CommandBar() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [pick, setPick] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        // Audit L2: with a dialog open, focus stays inside it.
        if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return;
        e.preventDefault();
        box.current?.focus();
        box.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 3) return;
    const t = setTimeout(() => {
      searchAll(term).then(
        (r) => {
          setHits(r);
          setPick(0);
        },
        () => setHits(null),
      );
    }, 220);
    return () => clearTimeout(t);
  }, [q]);
  const shown = q.trim().length >= 3 ? hits : null;
  const go = (href: string) => {
    setQ("");
    setHits(null);
    box.current?.blur();
    router.push(href);
  };
  return (
    <form
      role="search"
      className="relative hidden min-w-0 flex-1 md:block md:max-w-lg"
      onSubmit={(e) => {
        e.preventDefault();
        const term = q.trim();
        if (!term) return;
        if (shown?.length) return go(`/orders/${shown[pick].id}`);
        const looksLikeRef = !/\s/.test(term) && /\d{4,}/.test(term);
        go(looksLikeRef ? `/orders?tab=ALL&q=${encodeURIComponent(term.replace(/^#/, ""))}` : `/agent?q=${encodeURIComponent(term)}`);
      }}
    >
      <Sparkles size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-brand-pink" />
      <input
        ref={box}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (!shown?.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setPick((p) => Math.min(shown.length - 1, p + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setPick((p) => Math.max(0, p - 1));
          } else if (e.key === "Escape") setHits(null);
        }}
        onBlur={() => setTimeout(() => setHits(null), 150)}
        placeholder="Order no., AWB, phone or name · or ask D2C AI"
        aria-label="Search orders or ask D2C AI"
        aria-expanded={!!shown?.length}
        aria-controls="search-hits"
        role="combobox"
        className="h-10 w-full rounded-full border border-line bg-page pl-10 pr-14 text-[13.5px] text-ink placeholder:text-faint focus:border-brand-orange focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-orange/10"
      />
      <kbd className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-line bg-white px-1.5 text-[11px] text-muted">Ctrl K</kbd>
      {shown ? (
        <ul id="search-hits" role="listbox" className="absolute inset-x-0 top-12 z-50 overflow-hidden rounded-2xl border border-line bg-white shadow-[0_16px_40px_rgba(17,17,20,0.14)]">
          {shown.length ? (
            shown.map((h, i) => (
              <li key={h.id} role="option" aria-selected={i === pick}>
                <button type="button" onMouseDown={() => go(`/orders/${h.id}`)} className={clsx("block w-full px-4 py-2.5 text-left text-[13px]", i === pick ? "bg-page" : "")}>
                  <span className="flex justify-between gap-3">
                    <b className="text-ink">Order {h.orderNumber}</b>
                    <span className="text-muted">{h.parcel ? h.parcel.status.replace(/_/g, " ").toLowerCase() : h.status.toLowerCase()}</span>
                  </span>
                  <span className="block text-muted">
                    {h.customer} · {h.phone} · {h.city}
                    {h.parcel ? ` · ${h.parcel.courier}${h.parcel.awb ? ` ${h.parcel.awb}` : ""}` : ""}
                  </span>
                  <span className="block text-[12px] text-ink-2">
                    {h.money.mode === "COD" ? `COD ₹${h.money.cod.toLocaleString("en-IN")}` : `Prepaid ₹${h.money.value.toLocaleString("en-IN")}`}
                    {h.openCases ? ` · ${h.openCases} open case${h.openCases > 1 ? "s" : ""}: ${h.firstCase?.title ?? ""}` : " · no open cases"}
                  </span>
                </button>
              </li>
            ))
          ) : (
            <li className="px-4 py-3 text-[13px] text-muted">No order matches. Press Enter to ask D2C AI.</li>
          )}
        </ul>
      ) : null}
    </form>
  );
}

/** The four agents, always on screen, always working. */
function TeamFaces() {
  return (
    <Link href="/room" className="group hidden items-center gap-2 rounded-full py-1 pl-1 pr-3 hover:bg-page lg:flex" title="Your AI ops team: open the live room">
      <span className="flex -space-x-2">
        {TEAM.map((a, k) => (
          <motion.span
            key={a.name}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 + k * 0.08 }}
            title={`${a.name}: ${a.job}`}
            className={clsx("grid size-8 place-items-center rounded-full text-[11px] font-bold ring-2 ring-white", a.cls)}
          >
            {a.name[0]}
          </motion.span>
        ))}
      </span>
      <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
        <span className="relative flex size-2">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand-green opacity-60" />
          <span className="relative inline-flex size-2 rounded-full bg-brand-green" />
        </span>
        4 agents live
      </span>
    </Link>
  );
}

function RecordsMenu({ role }: { role?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-line bg-white px-3 text-[13px] font-semibold text-ink-2 hover:bg-page">
        <LayoutGrid size={15} /> <span className="hidden sm:inline">More</span>
        <ChevronDown size={14} className={clsx("hidden transition-transform sm:block", open && "rotate-180")} />
      </button>
      <AnimatePresence>
        {open ? (
          <>
            <button className="fixed inset-0 z-40 cursor-default" aria-label="Close menu" onClick={() => setOpen(false)} />
            <motion.div
              initial={{ opacity: 0, y: -6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.98 }}
              transition={{ duration: 0.15 }}
              className="absolute right-0 top-12 z-50 w-[260px] overflow-hidden rounded-2xl border border-line bg-white p-2 shadow-xl"
            >
              <p className="px-3 pb-1 pt-2 text-[11px] font-bold uppercase tracking-[0.14em] text-faint">More</p>
              {RECORDS.filter((r) => !hiddenFor(r.href, role)).map((r) => {
                const Icon = r.icon;
                return (
                  <Link key={r.href} href={r.href} onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-xl px-3 py-2 text-[13.5px] font-medium text-ink hover:bg-page">
                    <Icon size={16} className="text-muted" />
                    <span className="flex-1">{r.label}</span>
                  </Link>
                );
              })}
            </motion.div>
          </>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function UserMenu({ me }: { me: Me | null }) {
  const [open, setOpen] = useState(false);
  const initials = (me?.name ?? "··").split(" ").map((w) => w[0]).slice(0, 2).join("");
  return (
    <div className="relative">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label="Account" className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-orange text-[12px] font-bold text-brand-yellow">
        {initials}
      </button>
      {open ? (
        <>
          <button className="fixed inset-0 z-40 cursor-default" aria-label="Close account menu" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-12 z-50 w-[240px] rounded-2xl border border-line bg-white p-2 shadow-xl">
            <div className="px-3 py-2">
              <p className="truncate text-[13.5px] font-semibold text-ink">{me?.name ?? "Signed in"}</p>
              <p className="truncate text-[12px] text-muted">{me?.email ?? ""}</p>
            </div>
            <button
              onClick={async () => {
                await logout().catch(() => {});
                window.location.replace("/login"); // full reload clears every screen's data
              }}
              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[13.5px] font-medium text-ink hover:bg-page"
            >
              <LogOut size={16} className="text-muted" /> Sign out
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

const loadBell = () => getBell();

/** Alerts for me: new problems I own, escalations, summaries. Each opens the exact screen. */
function BellMenu() {
  const router = useRouter();
  const { data, refresh } = useLive(loadBell, 30_000);
  const [open, setOpen] = useState(false);
  const unread = data?.unread ?? 0;
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative grid size-10 place-items-center rounded-xl text-ink-2 hover:bg-page"
        aria-label={unread ? `${unread} new alerts` : "Alerts"}
        aria-expanded={open}
      >
        <Bell size={19} />
        {unread ? (
          <span className="absolute right-1 top-1 grid min-w-[18px] place-items-center rounded-full bg-flag-red px-1 text-[10px] font-bold leading-[18px] text-white ring-2 ring-white">
            {unread > 9 ? "9+" : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <>
          <button className="fixed inset-0 z-40 cursor-default" aria-label="Close alerts" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-12 z-50 w-[min(380px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-line bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="text-sm font-semibold text-ink">Alerts</span>
              {unread ? (
                <button
                  onClick={async () => {
                    await markAllRead();
                    void refresh();
                  }}
                  className="text-xs font-medium text-brand-blue hover:underline"
                >
                  Mark all read
                </button>
              ) : null}
            </div>
            <ul className="max-h-[420px] divide-y divide-line overflow-y-auto">
              {(data?.items ?? []).length === 0 ? (
                <li className="px-4 py-8 text-center text-[13px] text-muted">No alerts yet. Problems you own will show here.</li>
              ) : (
                data!.items.map((n) => (
                  <li key={n.id}>
                    <button
                      onClick={async () => {
                        setOpen(false);
                        if (!n.read) await markRead(n.id).catch(() => {});
                        void refresh();
                        if (n.link) router.push(n.link);
                      }}
                      className={clsx("block w-full px-4 py-3 text-left hover:bg-page", !n.read && "bg-brand-orange-soft/40")}
                    >
                      <span className="flex items-start gap-2">
                        {!n.read ? <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-orange" /> : <span className="mt-1.5 size-2 shrink-0" />}
                        <span className="min-w-0">
                          <span className="block text-[13px] font-semibold text-ink">{n.title}</span>
                          <span className="mt-0.5 line-clamp-2 block whitespace-pre-line text-[12px] text-muted">{n.body}</span>
                          <span className="mt-1 block text-[11px] text-faint">
                            {new Date(n.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                          </span>
                        </span>
                      </span>
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>
        </>
      ) : null}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, help }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; help?: keyof typeof HELP }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="flex items-center gap-1.5 font-display text-[26px] font-bold tracking-tight text-navy">
          {title}
          {help ? <HelpTip topic={help} /> : null}
        </h1>
        {subtitle ? <p className="mt-1 text-[14px] text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

/** Booking buttons belong to the shipping screens; the AI screens keep the header calm. */
/** Booking is the main job: the buttons sit on every work screen, not only on Orders. */
function OnShipping({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  return pathname.startsWith("/settings") ? null : <>{children}</>;
}

/** Phone: one round "Create order" button above the dock on the screens where booking starts. */
function PhoneCreate({ onOpen }: { onOpen: () => void }) {
  const pathname = usePathname() ?? "";
  if (!(pathname === "/" || ["/orders", "/pickups", "/shipments"].some((p) => pathname.startsWith(p)))) return null;
  return (
    <button
      onClick={onOpen}
      className="fixed bottom-24 right-4 z-40 flex h-12 items-center gap-2 rounded-full bg-brand-orange px-5 text-[15px] font-bold text-white shadow-[0_10px_24px_rgba(31,79,209,0.4)] md:hidden"
    >
      <Plus size={18} /> Create order
    </button>
  );
}
