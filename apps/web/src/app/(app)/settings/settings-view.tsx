"use client";

import clsx from "clsx";
import { AlertTriangle, Loader2, Pencil, Plus, Power, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useShell } from "@/components/shell/app-shell";
import { Badge, Button, Card, DemoBadge, Field, inputClass } from "@/components/ui/primitives";
import { useLive } from "@/lib/use-live";
import { readableBrand, whiteContrast } from "@/lib/contrast";
import {
  checkConnections,
  getConnections,
  type BilledBrand,
  getBilledBrands,
  payBrandCod,
  rechargeBrand,
  getGoLive,
  type GoLive,
  type CourierContactRow,
  getCourierContacts,
  importCourierContacts,
  saveCourierContact,
  addTeamMember,
  addWarehouse,
  changePassword,
  type CourierInfo,
  getCouriers,
  getCourierHealth,
  simulateCourierFailure,
  getTeam,
  getWarehousesFull,
  resetPassword,
  setCourierActive,
  type TeamMember,
  updateTeamMember,
  updateWarehouse,
  type WarehouseFull,
  addBrand,
  getBrands,
  type PlatformBrand,
  type ApiKeyInfo,
  type BrandLead,
  type BrandLook,
  getApiKey,
  getBrandLook,
  getJoinRequests,
  makeApiKey,
  markLeadCalled,
  saveBrandLook,
} from "@/lib/api";

const ROLE: Record<string, string> = { ADMIN: "Admin", OPS: "Operations", SUPPORT: "Support", FINANCE: "Finance", WAREHOUSE: "Warehouse", VENDOR: "Vendor", COURIER: "Courier" };
const STRONG = (p: string) => p.length >= 8 && /[A-Za-z]/.test(p) && /\d/.test(p);
const fmtWhen = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** Team, pickup warehouses (with vendor sign-in) and couriers: kept by our own admins and ops. */
export function SettingsView() {
  const { me } = useShell();
  const isAdmin = me?.role === "ADMIN";
  const canManage = isAdmin || me?.role === "OPS";
  const [team, setTeam] = useState<TeamMember[] | null>(null);
  const [warehouses, setWarehouses] = useState<WarehouseFull[] | null>(null);
  const [couriers, setCouriers] = useState<CourierInfo[] | null>(null);

  const load = useCallback(() => {
    getTeam().then(setTeam, () => {});
    getWarehousesFull().then(setWarehouses, () => {});
    getCourierHealth().catch(() => getCouriers()).then(setCouriers, () => {});
  }, []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  const placeholders = (warehouses ?? []).filter((w) => w.placeholder).length;

  return (
    <div className="space-y-6">
      {placeholders ? (
        <div className="flex items-start gap-2 rounded-xl border border-dashed border-brand-amber bg-brand-amber-soft px-4 py-3 text-[13px] text-[#b54708]">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>
            <span className="font-semibold">{placeholders} warehouse{placeholders === 1 ? "" : "s"} still have placeholder contacts.</span> Add each vendor&apos;s real
            contact name and mobile before go-live: that mobile is how the vendor signs in and gets the 9 am pickup list.
          </span>
        </div>
      ) : null}

      {isAdmin ? <GoLiveCard /> : null}
      {isAdmin ? <BrandsCard /> : null}
      {isAdmin ? <JoinRequests /> : null}
      {isAdmin ? (
        <div className="grid gap-6 xl:grid-cols-2 [&>*]:min-w-0">
          <BrandLookCard />
          <ApiKeyCard />
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-2 [&>*]:min-w-0">
        <TeamCard team={team} isAdmin={isAdmin} meId={me?.id} onChanged={load} />
        <ChangePassword />
      </div>

      <WarehousesCard warehouses={warehouses} canManage={canManage} onChanged={load} />
      <CouriersCard couriers={couriers} canManage={canManage} onChanged={load} />
      <CourierContactsCard couriers={couriers ?? []} canManage={canManage} />
      <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
        <span>
          <span className="block text-[14.5px] font-semibold text-ink">Message log</span>
          <span className="block text-xs text-muted">Every app alert, SMS link and email the platform sent, or keeps as Demo until SMS and email are connected.</span>
        </span>
        <a href="/messages" className="text-[13px] font-medium text-brand-blue hover:underline">
          Open the log →
        </a>
      </Card>
    </div>
  );
}

// ---------- 30 Dec: brand look, API key, join requests ----------

/** M14/L15: the logo and colour on this brand's customer order page. */
function BrandLookCard() {
  const [b, setB] = useState<BrandLook | null>(null);
  const [logo, setLogo] = useState("");
  const [color, setColor] = useState("#1f4fd1");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getBrandLook().then((x) => {
      setB(x);
      setLogo(x.logoUrl ?? "");
      if (x.brandColor) setColor(x.brandColor);
    }, () => {});
  }, []);
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      setB(await saveBrandLook({ logoUrl: logo.trim() || null, brandColor: color }));
      setMsg({ ok: true, text: "Saved. Your customers see it on their order page now." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  };
  return (
    <Card>
      <CardTop title="Your look on the customer page" sub="Your customers see your logo and colour when they track an order, not ours." />
      <div className="space-y-3 p-5">
        <Field label="Logo link (https://…, PNG or SVG)">
          <input className={inputClass} value={logo} onChange={(e) => setLogo(e.target.value)} placeholder="https://yourshop.com/logo.png" />
        </Field>
        <Field label="Main colour">
          <span className="flex items-center gap-2">
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-10 w-14 rounded border border-line" aria-label="Main colour" />
            <input className={inputClass} value={color} onChange={(e) => setColor(e.target.value)} maxLength={7} aria-label="Colour code" />
          </span>
        </Field>
        <div className="flex items-center gap-3 rounded-xl px-4 py-3 text-white" style={{ backgroundColor: readableBrand(color) ?? color }} aria-label="Preview">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt="" className="h-7 max-w-[120px] rounded bg-white object-contain p-0.5" />
          ) : null}
          <span className="text-[14px] font-bold">{b?.name ?? "Your shop"} · Your order is on the way</span>
        </div>
        {/^#[0-9a-fA-F]{6}$/.test(color) && whiteContrast(color) < 4.5 ? (
          <p className="text-[12.5px] font-medium text-[#b54708]">This colour is too light for white text, so customers see a darker shade of it ({readableBrand(color)}), as in the preview. Light colours keep their shade on buttons, with dark text.</p>
        ) : null}
        {msg ? <p className={clsx("text-[13px] font-medium", msg.ok ? "text-brand-green" : "text-flag-red")}>{msg.text}</p> : null}
        <Button onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save look"}
        </Button>
      </div>
    </Card>
  );
}

/** M29: the API key for this brand's store or OMS. Shown once; making a new one stops the old one. */
function ApiKeyCard() {
  const [info, setInfo] = useState<ApiKeyInfo | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => getApiKey().then(setInfo, () => {}), []);
  useEffect(() => {
    load();
  }, [load]);
  const make = async () => {
    if (info?.hasKey && !window.confirm("Make a new key? The old key stops working at once, so update your store with the new one.")) return;
    setBusy(true);
    setErr(null);
    try {
      setFresh((await makeApiKey()).key);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <Card>
      <CardTop title="API key for your store" sub="Send orders and read delivery status from your own system." action={<a href="/developers" className="text-[13px] font-medium text-brand-blue hover:underline">How to use it →</a>} />
      <div className="space-y-3 p-5 text-[13.5px]">
        <p className="text-ink-2">{info?.hasKey ? `Key in use: ${info.prefix}… (made ${info.createdAt ? fmtDay(info.createdAt) : ""})` : "No key yet."}</p>
        {fresh ? (
          <div className="rounded-xl border border-brand-amber bg-brand-amber-soft p-3">
            <p className="font-semibold text-ink">Copy it now. It is shown only once.</p>
            <code className="mt-1 block break-all rounded bg-white px-2 py-1.5 text-[12.5px]">{fresh}</code>
            <button onClick={() => navigator.clipboard?.writeText(fresh)} className="mt-2 text-[12.5px] font-semibold text-brand-blue">
              Copy
            </button>
          </div>
        ) : null}
        {err ? <p className="text-flag-red">{err}</p> : null}
        <Button onClick={make} disabled={busy} variant="secondary">
          {busy ? "…" : info?.hasKey ? "Make a new key" : "Make a key"}
        </Button>
      </div>
    </Card>
  );
}

/** N4: brands that asked to join from the public page. A person calls each one. */
function JoinRequests() {
  const [rows, setRows] = useState<BrandLead[] | null>(null);
  const load = useCallback(() => getJoinRequests().then(setRows, () => setRows(null)), []);
  useEffect(() => {
    load();
  }, [load]);
  if (!rows) return null;
  return (
    <Card>
      <CardTop title={`Brands asking to join (${rows.filter((r) => !r.contactedAt).length} to call)`} sub="From the public page. Call them within one working day." action={<a href="/join" className="text-[13px] font-medium text-brand-blue hover:underline">See the page →</a>} />
      {rows.length ? (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-[13px]">
              <span>
                <b className="text-ink">{r.company}</b> · {r.name} · {r.phone}
                {r.email ? ` · ${r.email}` : ""}
                <span className="block text-muted">
                  {r.ordersMonth ? `${r.ordersMonth.toLocaleString("en-IN")} orders a month` : "Orders not given"}
                  {r.codShare !== null ? ` · ${r.codShare}% COD` : ""} · asked {fmtWhen(r.createdAt)}
                  {r.note ? ` · ${r.note}` : ""}
                </span>
              </span>
              {r.contactedAt ? (
                <Badge tone="green">Called {fmtDay(r.contactedAt)}</Badge>
              ) : (
                <Button variant="secondary" onClick={() => markLeadCalled(r.id).then(load)}>
                  Mark called
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 py-6 text-[13px] text-muted">No requests yet. Share the join page with brands you meet.</p>
      )}
    </Card>
  );
}

// ---------- Go-live ----------

/** What is live and what is still demo, before the team stops using the old aggregator. */
function GoLiveCard() {
  const [g, setG] = useState<GoLive | null>(null);
  useEffect(() => {
    getGoLive().then(setG, () => {});
  }, []);
  if (!g) return null;
  return (
    <Card>
      <CardTop title={`Go-live checklist · ${g.done} of ${g.total} ready`} />
      <ul className="divide-y divide-line">
        {g.checks.map((c) => (
          <li key={c.item} className="flex items-start gap-3 px-5 py-3">
            <span className={clsx("mt-1 h-2.5 w-2.5 shrink-0 rounded-full", c.ok ? "bg-brand-green" : "bg-brand-amber")} />
            <span className="min-w-0">
              <span className="block text-[13.5px] font-medium text-ink">{c.item}</span>
              {c.ok ? null : <span className="block text-[12.5px] text-muted">{c.fix}</span>}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ---------- Switch-over ----------


// ---------- Team ----------

function TeamCard({ team, isAdmin, meId, onChanged }: { team: TeamMember[] | null; isAdmin: boolean; meId?: string; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(m: TeamMember) {
    setError(null);
    try {
      await updateTeamMember(m.id, { active: !m.active });
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Card>
      <CardTop title="Team" action={isAdmin ? <Button size="sm" variant="secondary" onClick={() => setAdding((v) => !v)}><Plus size={14} /> Add member</Button> : null} />
      {adding ? <AddMember team={team ?? []} onDone={() => (setAdding(false), onChanged())} /> : null}
      {error ? <p className="mx-5 mt-3 rounded-lg bg-flag-red-soft px-3 py-2 text-[13px] font-medium text-flag-red">{error}</p> : null}
      <ul className="divide-y divide-line">
        {(team ?? []).map((m) => (
          <li key={m.id} className={clsx("flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-[13px]", !m.active && "opacity-55")}>
            <span className="min-w-0">
              <span className="block font-medium text-ink">
                {m.name} {!m.active ? <span className="text-xs font-normal text-muted">· deactivated</span> : null}
              </span>
              <span className="block truncate text-xs text-muted">
                {m.email} · {m.phone}
                {m.managerId ? ` · reports to ${team?.find((x) => x.id === m.managerId)?.name ?? "—"}` : ""}
              </span>
            </span>
            <span className="flex shrink-0 flex-wrap items-center gap-2">
              <Badge>{ROLE[m.role] ?? m.role}</Badge>
              <span className="text-xs text-muted">{m.lastLoginAt ? `Last in ${fmtDay(m.lastLoginAt)}` : "Never signed in"}</span>
              {isAdmin && m.id !== meId ? (
                <>
                  {m.active ? (
                    <button onClick={() => setResetting(resetting === m.id ? null : m.id)} className="text-xs font-medium text-brand-blue hover:underline">
                      Reset password
                    </button>
                  ) : null}
                  <button onClick={() => toggle(m)} className="text-xs font-medium text-muted hover:text-ink hover:underline">
                    {m.active ? "Deactivate" : "Reactivate"}
                  </button>
                </>
              ) : null}
            </span>
            {resetting === m.id ? <ResetBox member={m} onDone={() => setResetting(null)} /> : null}
          </li>
        ))}
      </ul>
      <p className="border-t border-line px-5 py-3 text-xs text-muted">
        Sign-in is email + password, then a 6-digit code. A password reset or deactivation signs that person out everywhere at once.
      </p>
    </Card>
  );
}

function AddMember({ team, onDone }: { team: TeamMember[]; onDone: () => void }) {
  const [f, setF] = useState({ name: "", email: "", phone: "", role: "OPS", managerId: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const ok = f.name.trim().length > 1 && /\S+@\S+\.\S+/.test(f.email) && /^[6-9]\d{9}$/.test(f.phone) && STRONG(f.password);
  return (
    <form
      className="grid gap-3 border-b border-line bg-page/50 px-5 py-4 sm:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await addTeamMember({ ...f, managerId: f.managerId || undefined });
          onDone();
        } catch (err) {
          setError((err as Error).message);
          setBusy(false);
        }
      }}
    >
      <Field label="Name">
        <input className={inputClass} value={f.name} onChange={set("name")} autoFocus />
      </Field>
      <Field label="Work email">
        <input className={inputClass} type="email" value={f.email} onChange={set("email")} />
      </Field>
      <Field label="Mobile">
        <input className={inputClass} inputMode="numeric" maxLength={10} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, "") })} />
      </Field>
      <Field label="Role">
        <select className={inputClass} value={f.role} onChange={set("role")}>
          {["OPS", "WAREHOUSE", "SUPPORT", "FINANCE", "ADMIN"].map((r) => (
            <option key={r} value={r}>
              {ROLE[r]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Reports to" hint="Their overdue problems escalate to this person first">
        <select className={inputClass} value={f.managerId} onChange={set("managerId")}>
          <option value="">Nobody</option>
          {team.filter((m) => m.active).map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="First password" hint="8+ characters with a letter and a number; share it in person">
        <input className={inputClass} type="password" autoComplete="new-password" value={f.password} onChange={set("password")} />
      </Field>
      {error ? <p className="text-[13px] font-medium text-flag-red sm:col-span-2">{error}</p> : null}
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button type="button" variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !ok}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : null} Add member
        </Button>
      </div>
    </form>
  );
}

function ResetBox({ member, onDone }: { member: TeamMember; onDone: () => void }) {
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex w-full flex-wrap items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await resetPassword(member.id, next);
          onDone();
        } catch (err) {
          setError((err as Error).message);
          setBusy(false);
        }
      }}
    >
      <input
        type="password"
        autoComplete="new-password"
        placeholder={`New password for ${member.name}`}
        className={`${inputClass} h-9 max-w-xs`}
        value={next}
        onChange={(e) => setNext(e.target.value)}
        autoFocus
      />
      <Button size="sm" type="submit" disabled={busy || !STRONG(next)}>
        Set password
      </Button>
      <span className="text-xs text-muted">Share it in person; they can change it after signing in.</span>
      {error ? <span className="text-xs font-medium text-flag-red">{error}</span> : null}
    </form>
  );
}

function ChangePassword() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <Card className="p-5">
      <h2 className="text-[14.5px] font-semibold text-ink">Change my password</h2>
      <form
        className="mt-4 grid gap-4 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setMsg(null);
          try {
            await changePassword(current, next);
            setMsg({ ok: true, text: "Password changed. Other devices are signed out." });
            setCurrent("");
            setNext("");
          } catch (err) {
            setMsg({ ok: false, text: (err as Error).message });
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Current password">
          <input type="password" autoComplete="current-password" className={inputClass} value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="New password" hint="8+ characters, with a letter and a number">
          <input type="password" autoComplete="new-password" className={inputClass} value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <div className="flex items-center justify-between gap-3 sm:col-span-2">
          <span className={`text-[13px] font-medium ${msg?.ok ? "text-[#0e6e05]" : "text-flag-red"}`}>{msg?.text}</span>
          <Button type="submit" disabled={busy || !current || !STRONG(next)}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : null} Change password
          </Button>
        </div>
      </form>
    </Card>
  );
}

// ---------- Warehouses and vendor contacts ----------

const EMPTY_WH = { code: "", name: "", address: "", city: "", state: "", pincode: "", cluster: "", contactName: "", contactPhone: "", opensAt: 10, closesAt: 19, saturdayClosesAt: 16 as number | null };
const HOURS = Array.from({ length: 18 }, (_, i) => i + 6);
const hourText = (h: number) => (h === 12 ? "12 pm" : h > 12 ? `${h - 12} pm` : `${h} am`);

function WarehousesCard({ warehouses, canManage, onChanged }: { warehouses: WarehouseFull[] | null; canManage: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <Card>
      <CardTop
        title="Pickup warehouses and vendor contacts"
        sub="The contact mobile is the vendor's sign-in for the vendor phone view and gets the 9 am pickup list."
        action={canManage ? <Button size="sm" variant="secondary" onClick={() => setEditing(editing === "new" ? null : "new")}><Plus size={14} /> Add warehouse</Button> : null}
      />
      {editing === "new" ? <WarehouseForm onDone={() => (setEditing(null), onChanged())} /> : null}
      <ul className="divide-y divide-line">
        {(warehouses ?? []).map((w) => (
          <li key={w.code} className="px-5 py-3 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block font-medium text-ink">
                  {w.name} <span className="font-mono text-xs font-normal text-muted">{w.code}</span>
                </span>
                <span className="block text-xs text-muted">
                  {w.address}, {w.city} {w.pincode}
                  {w.cluster ? ` · ${w.cluster}` : ""}
                </span>
                <span className="block text-xs text-ink-2">Open {w.hours}</span>
              </span>
              <span className="flex shrink-0 flex-wrap items-center gap-2">
                {w.placeholder ? (
                  <Badge tone="amber">Placeholder contact</Badge>
                ) : (
                  <span className="text-xs text-ink-2">
                    {w.contactName} · {w.contactPhone}
                  </span>
                )}
                {w.vendorLogin ? (
                  <span className="text-xs text-muted">{w.vendorLogin.lastLoginAt ? `Vendor last in ${fmtDay(w.vendorLogin.lastLoginAt)}` : "Vendor never signed in"}</span>
                ) : null}
                {canManage ? (
                  <button onClick={() => setEditing(editing === w.code ? null : w.code)} className="flex items-center gap-1 text-xs font-medium text-brand-blue hover:underline">
                    <Pencil size={12} /> Edit
                  </button>
                ) : null}
              </span>
            </div>
            {editing === w.code ? <WarehouseForm existing={w} onDone={() => (setEditing(null), onChanged())} /> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function WarehouseForm({ existing, onDone }: { existing?: WarehouseFull; onDone: () => void }) {
  const [f, setF] = useState(
    existing
      ? { ...EMPTY_WH, ...existing, cluster: existing.cluster ?? "", contactName: existing.placeholder ? "" : existing.contactName }
      : EMPTY_WH,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const ok = f.name && f.address && f.city && f.state && /^[1-9]\d{5}$/.test(f.pincode) && f.contactName.trim().length > 1 && /^[6-9]\d{9}$/.test(f.contactPhone) && (existing || /^[A-Za-z0-9]{3,12}$/.test(f.code));
  return (
    <form
      className="mt-3 grid gap-3 rounded-xl border border-line bg-page/50 p-4 sm:grid-cols-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const body = { name: f.name, address: f.address, city: f.city, state: f.state, pincode: f.pincode, cluster: f.cluster || undefined, contactName: f.contactName, contactPhone: f.contactPhone, opensAt: f.opensAt, closesAt: f.closesAt, saturdayClosesAt: f.saturdayClosesAt };
          if (existing) await updateWarehouse(existing.code, body);
          else await addWarehouse({ ...body, code: f.code.toUpperCase() });
          onDone();
        } catch (err) {
          setError((err as Error).message);
          setBusy(false);
        }
      }}
    >
      {!existing ? (
        <Field label="Code" hint="The warehouse ID you already use">
          <input className={inputClass} value={f.code} onChange={set("code")} maxLength={12} />
        </Field>
      ) : null}
      <Field label="Vendor / warehouse name">
        <input className={inputClass} value={f.name} onChange={set("name")} />
      </Field>
      <Field label="Area cluster" hint="e.g. Mumbai West - Malad">
        <input className={inputClass} value={f.cluster} onChange={set("cluster")} />
      </Field>
      <div className="sm:col-span-3">
        <Field label="Address">
          <input className={inputClass} value={f.address} onChange={set("address")} />
        </Field>
      </div>
      <Field label="City">
        <input className={inputClass} value={f.city} onChange={set("city")} />
      </Field>
      <Field label="State">
        <input className={inputClass} value={f.state} onChange={set("state")} />
      </Field>
      <Field label="Pin code">
        <input className={inputClass} inputMode="numeric" maxLength={6} value={f.pincode} onChange={set("pincode")} />
      </Field>
      <Field label="Contact person">
        <input className={inputClass} value={f.contactName} onChange={set("contactName")} placeholder="Real name" />
      </Field>
      <Field label="Contact mobile" hint="Becomes the vendor's sign-in">
        <input className={inputClass} inputMode="numeric" maxLength={10} value={f.contactPhone} onChange={(e) => setF({ ...f, contactPhone: e.target.value.replace(/\D/g, "") })} />
      </Field>
      <div className="grid grid-cols-3 gap-2 sm:col-span-2">
        <Field label="Opens">
          <select className={inputClass} value={f.opensAt} onChange={(e) => setF({ ...f, opensAt: Number(e.target.value) })}>
            {HOURS.filter((h) => h <= 20).map((h) => <option key={h} value={h}>{hourText(h)}</option>)}
          </select>
        </Field>
        <Field label="Closes">
          <select className={inputClass} value={f.closesAt} onChange={(e) => setF({ ...f, closesAt: Number(e.target.value) })}>
            {HOURS.filter((h) => h >= 8).map((h) => <option key={h} value={h}>{hourText(h)}</option>)}
          </select>
        </Field>
        <Field label="Saturday">
          <select className={inputClass} value={f.saturdayClosesAt ?? "closed"} onChange={(e) => setF({ ...f, saturdayClosesAt: e.target.value === "closed" ? null : Number(e.target.value) })}>
            <option value="closed">Closed</option>
            {HOURS.filter((h) => h >= 8).map((h) => <option key={h} value={h}>Till {hourText(h)}</option>)}
          </select>
        </Field>
      </div>
      <p className="self-end text-xs text-muted">Pickups are booked only inside these hours. A &ldquo;warehouse closed&rdquo; claim is checked against them.</p>
      <div className="flex items-end justify-end gap-2 sm:col-span-3">
        <Button type="button" variant="secondary" onClick={onDone}>
          <X size={14} />
        </Button>
        <Button type="submit" disabled={busy || !ok}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : null} Save
        </Button>
      </div>
      {error ? <p className="text-[13px] font-medium text-flag-red sm:col-span-3">{error}</p> : null}
    </form>
  );
}

// ---------- Couriers ----------

function CouriersCard({ couriers, canManage, onChanged }: { couriers: CourierInfo[] | null; canManage: boolean; onChanged: () => void }) {
  const [turningOff, setTurningOff] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function set(code: string, active: boolean) {
    setError(null);
    try {
      await setCourierActive(code, active, active ? undefined : reason.trim());
      setTurningOff(null);
      setReason("");
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Card>
      <CardTop
        title="Couriers"
        sub="Switch a courier off when its account is on hold or it keeps failing: new bookings and pickup moves go to the others at once."
      />
      {error ? <p className="mx-5 mt-3 text-[13px] font-medium text-flag-red">{error}</p> : null}
      <div className="grid gap-px bg-line sm:grid-cols-2 lg:grid-cols-4">
        {(couriers ?? []).map((c) => (
          <div key={c.code} className={clsx("bg-white px-5 py-3 text-[13px]", !c.active && "bg-flag-red-soft/40")}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-ink">{c.name}</span>
              {!c.active ? <Badge tone="red">Switched off</Badge> : c.mode === "DEMO" ? <DemoBadge /> : <Badge tone="green">Live</Badge>}
            </div>
            <ConnectionLine c={c} canTest={canManage} onChanged={onChanged} />
            <div className="mt-1 flex items-center justify-between text-xs text-muted">
              <span>Pickups on time {c.pickupOnTimePct}%</span>
              {canManage ? (
                c.active ? (
                  <button onClick={() => setTurningOff(turningOff === c.code ? null : c.code)} className="flex items-center gap-1 font-medium text-flag-red hover:underline">
                    <Power size={12} /> Switch off
                  </button>
                ) : (
                  <button onClick={() => set(c.code, true)} className="flex items-center gap-1 font-medium text-[#0e6e05] hover:underline">
                    <Power size={12} /> Switch on
                  </button>
                )
              ) : null}
            </div>
            {turningOff === c.code ? (
              <form
                className="mt-2 flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void set(c.code, false);
                }}
              >
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Why? e.g. account on hold"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-line px-2 text-[12.5px] focus:border-brand-blue focus:outline-none"
                  autoFocus
                />
                <button disabled={reason.trim().length < 3} className="h-8 rounded-lg bg-flag-red px-2.5 text-[12px] font-semibold text-white disabled:opacity-50">
                  Off
                </button>
              </form>
            ) : null}
          </div>
        ))}
      </div>
      <MorningCheck canRun={canManage} />
      {canManage && couriers?.some((c) => c.mode === "DEMO") ? <TestFailure couriers={couriers} onChanged={onChanged} /> : null}
    </Card>
  );
}

/** 8 am every day: each courier's login is tested before the day's bookings; a failure opens a case and orders go to the next courier. */
function MorningCheck({ canRun }: { canRun: boolean }) {
  const { data, refresh } = useLive(getConnections, 300_000);
  const [busy, setBusy] = useState(false);
  const checked = (data ?? []).filter((c) => c.checkedAt);
  const last = checked.length ? checked.reduce((a, c) => (c.checkedAt! > a ? c.checkedAt! : a), checked[0].checkedAt!) : null;
  const down = (data ?? []).filter((c) => c.ok === false);
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3 text-xs">
      <span className={clsx("size-1.5 rounded-full", down.length ? "bg-flag-red" : last ? "bg-[#0e6e05]" : "bg-faint")} />
      <span className={clsx(down.length ? "font-medium text-flag-red" : "text-ink-2")}>
        {!last
          ? "Morning connection check runs at 8 am."
          : down.length
            ? `Morning check: ${down.map((c) => `${c.name} (${c.note})`).join(", ")} failing; orders go to the next courier.`
            : `Morning check: all ${checked.length} couriers connected · ${fmtWhen(last)}`}
      </span>
      {canRun ? (
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await checkConnections();
              await refresh();
            } finally {
              setBusy(false);
            }
          }}
          className="ml-auto font-medium text-brand-blue hover:underline disabled:opacity-40"
        >
          {busy ? "Checking…" : "Check now"}
        </button>
      ) : null}
    </div>
  );
}

/** Demo only: make one courier's bookings fail, to see failover and the issue it opens. */
function TestFailure({ couriers, onChanged }: { couriers: CourierInfo[]; onChanged: () => void }) {
  const [code, setCode] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3 text-xs text-muted">
      Demo: make a courier&apos;s bookings fail, to see orders move to the next courier.
      <select value={code} onChange={(e) => setCode(e.target.value)} className="h-7 rounded-md border border-line bg-white px-1.5 text-xs text-ink-2" aria-label="Courier to fail">
        <option value="">Pick courier</option>
        {couriers.filter((c) => c.active && !c.simulated).map((c) => (
          <option key={c.code} value={c.code}>{c.name}</option>
        ))}
      </select>
      <button
        disabled={!code}
        onClick={async () => {
          await simulateCourierFailure(code, "Courier authentication failed");
          setCode("");
          onChanged();
        }}
        className="font-medium text-ink-2 underline-offset-2 hover:underline disabled:opacity-40"
      >
        Start
      </button>
    </div>
  );
}

/** Is booking through this courier working right now? A failure names the error and how often. */
function ConnectionLine({ c, canTest, onChanged }: { c: CourierInfo; canTest: boolean; onChanged: () => void }) {
  if (!c.health || c.health === "off") return null;
  const failing = c.health === "failing";
  return (
    <div className="mt-1.5 text-xs">
      <span className={clsx("flex items-center gap-1.5", failing ? "font-medium text-flag-red" : "text-ink-2")}>
        <span className={clsx("size-1.5 rounded-full", failing ? "bg-flag-red" : "bg-[#0e6e05]")} />
        {failing ? `Bookings failing: ${c.lastError}` : c.lastBookedAt ? `Bookings working · ${fmtWhen(c.lastBookedAt)}` : "Bookings working"}
      </span>
      {failing && (c.failures24h ?? 0) > 1 ? <span className="ml-3 text-muted">{c.failures24h} failures in 24 h · orders go to the next courier</span> : null}
      {canTest && c.simulated ? (
        <button
          onClick={async () => {
            await simulateCourierFailure(c.code, c.simulated ? null : "Courier authentication failed");
            onChanged();
          }}
          className="ml-3 text-muted underline-offset-2 hover:underline"
        >
          End test failure
        </button>
      ) : null}
    </div>
  );
}

function CardTop({ title, sub, action }: { title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3.5">
      <div>
        <h2 className="text-[14.5px] font-semibold text-ink">{title}</h2>
        {sub ? <p className="mt-0.5 text-xs text-muted">{sub}</p> : null}
      </div>
      {action}
    </div>
  );
}

// ---------- Courier contacts ----------

const CONTACT_ROLE: Record<string, string> = { ACCOUNT_MANAGER: "Account manager", PICKUP_LEAD: "Pickup lead", HUB: "Hub", REGIONAL_MANAGER: "Regional manager" };

/** Named people at each courier: every issue goes to a person, and ignored reminders go to their manager. */
function CourierContactsCard({ couriers, canManage }: { couriers: CourierInfo[]; canManage: boolean }) {
  const [rows, setRows] = useState<CourierContactRow[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [csv, setCsv] = useState("");
  const [imported, setImported] = useState<string | null>(null);
  const [f, setF] = useState({ courierCode: "", name: "", role: "ACCOUNT_MANAGER", phone: "" });
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => getCourierContacts().then(setRows, () => {}), []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);
  const name = (code: string) => couriers.find((c) => c.code === code)?.name ?? code;
  const grouped = Object.entries((rows ?? []).reduce<Record<string, CourierContactRow[]>>((acc, r) => ((acc[r.courierCode] ??= []).push(r), acc), {}));
  return (
    <Card>
      <CardTop
        title="Courier contacts"
        sub="Each issue goes to a named person: the pickup lead for pickups, the account manager for everything else. Each signs in to the partner app (/p) with the mobile saved here and answers there (WhatsApp replies once the business number is live). Two ignored reminders and it goes to their regional manager."
        action={
          canManage ? (
            <span className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => setImporting((v) => !v)}>Import sheet</Button>
              <Button size="sm" variant="secondary" onClick={() => setAdding((v) => !v)}><Plus size={14} /> Add contact</Button>
            </span>
          ) : null
        }
      />
      {importing ? (
        <div className="border-b border-line bg-page/50 px-5 py-4">
          <p className="mb-2 text-[13px] text-ink-2">Paste the contact sheet, one person a line: <b>courier, name, role, mobile, email, region</b>. Role is pickup lead, account manager, hub or regional manager.</p>
          <textarea value={csv} onChange={(e) => setCsv(e.target.value)} rows={5} className={clsx(inputClass, "h-auto font-mono text-[12.5px]")} placeholder={"Delhivery, Ravi Kumar, pickup lead, 9876543210, ravi@delhivery.com, Mumbai West\nEkart, Sana Shaikh, account manager, 9123456780"} />
          <div className="mt-2 flex items-center gap-3">
            <Button
              size="sm"
              disabled={!csv.trim()}
              onClick={async () => {
                try {
                  const r = await importCourierContacts(csv);
                  setImported(`${r.added} added, ${r.updated} updated${r.errors.length ? `. Not saved: ${r.errors.map((x) => `line ${x.line} (${x.error})`).join("; ")}` : ""}`);
                  if (!r.errors.length) setCsv("");
                  load();
                } catch (e) {
                  setImported((e as Error).message);
                }
              }}
            >
              Import
            </Button>
            {imported ? <span className="text-[13px] text-ink-2">{imported}</span> : null}
          </div>
        </div>
      ) : null}
      {adding ? (
        <form
          className="grid gap-3 border-b border-line bg-page/50 px-5 py-4 sm:grid-cols-5"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            try {
              await saveCourierContact({ ...f, active: true });
              setAdding(false);
              setF({ courierCode: "", name: "", role: "ACCOUNT_MANAGER", phone: "" });
              void load();
            } catch (err) {
              setError((err as Error).message);
            }
          }}
        >
          <select className={inputClass} value={f.courierCode} onChange={(e) => setF({ ...f, courierCode: e.target.value })} aria-label="Courier">
            <option value="">Courier</option>
            {couriers.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
          <input className={inputClass} placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <select className={inputClass} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} aria-label="Role">
            {Object.entries(CONTACT_ROLE).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <input className={inputClass} placeholder="Mobile" inputMode="numeric" maxLength={10} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, "") })} />
          <Button type="submit" disabled={!f.courierCode || f.name.trim().length < 2 || !/^[6-9]\d{9}$/.test(f.phone)}>
            Save
          </Button>
          {error ? <p className="text-[13px] font-medium text-flag-red sm:col-span-5">{error}</p> : null}
        </form>
      ) : null}
      <div className="grid gap-px bg-line sm:grid-cols-2 xl:grid-cols-4">
        {grouped.map(([code, list]) => (
          <div key={code} className="bg-white px-5 py-3 text-[13px]">
            <p className="font-semibold text-ink">{name(code)}</p>
            <ul className="mt-1 space-y-1">
              {list.map((c) => (
                <li key={c.id} className={clsx("flex justify-between gap-2", !c.active && "opacity-50")}>
                  <span className="truncate text-ink-2">
                    {c.name} <span className="text-xs text-muted">· {CONTACT_ROLE[c.role]}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted">{c.phone}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Other brands that ship through our courier contracts. Shown to the platform team only. */
const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

/** A billed brand's wallet and COD owed, with top-up and COD payout. A person records both; nothing moves money by itself. */
function BrandMoney({ b, onDone }: { b: BilledBrand; onDone: () => void }) {
  const [open, setOpen] = useState<"recharge" | "cod" | null>(null);
  const [amount, setAmount] = useState("");
  const [ref, setRef] = useState("");
  const [method, setMethod] = useState<"BANK" | "WALLET">("BANK");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      if (open === "recharge") await rechargeBrand(b.id, Number(amount), ref);
      else await payBrandCod(b.id, Number(amount), method, ref);
      setOpen(null);
      setAmount("");
      setRef("");
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const needsRef = open === "recharge" || method === "BANK";
  return (
    <div className="mt-2 rounded-lg bg-page px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
        <span>
          Wallet <span className={clsx("font-semibold", b.balance < 500 ? "text-flag-red" : "text-ink")}>{inr(b.balance)}</span>
        </span>
        <span className="text-muted">Fee {inr(b.platformFee)}/parcel · billed {inr(b.billed30d)} in 30 days (our fees {inr(b.fees30d)})</span>
        <span>
          COD owed <span className="font-semibold text-ink">{inr(b.cod.payable)}</span> <span className="text-muted">· still with couriers {inr(b.cod.withCourier)} · paid {inr(b.cod.paidOut)}</span>
        </span>
        <span className="ml-auto flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => setOpen(open === "recharge" ? null : "recharge")}>Top up wallet</Button>
          <Button size="sm" variant="secondary" disabled={b.cod.payable <= 0} onClick={() => setOpen(open === "cod" ? null : "cod")}>Pay COD</Button>
        </span>
      </div>
      {open ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={open === "cod" ? `Up to ${inr(b.cod.payable)}` : "Amount received"} className={`${inputClass} w-40`} />
          {open === "cod" ? (
            <select value={method} onChange={(e) => setMethod(e.target.value as "BANK" | "WALLET")} className={`${inputClass} w-44`}>
              <option value="BANK">Bank transfer</option>
              <option value="WALLET">Add to their wallet</option>
            </select>
          ) : null}
          {needsRef ? <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="UTR / bank reference" className={`${inputClass} w-48`} /> : null}
          {Number(amount) > 0 ? (
            <span className="w-full text-[12.5px] text-ink-2">
              {open === "recharge"
                ? `Wallet goes from ${inr(b.balance)} to ${inr(b.balance + Number(amount))}.`
                : method === "WALLET"
                  ? `COD owed goes to ${inr(Math.max(0, b.cod.payable - Number(amount)))}; their wallet goes to ${inr(b.balance + Number(amount))}.`
                  : `Records ${inr(Number(amount))} paid to ${b.name}'s bank; COD owed goes to ${inr(Math.max(0, b.cod.payable - Number(amount)))}.`}
            </span>
          ) : null}
          <Button size="sm" disabled={busy || !(Number(amount) > 0) || (needsRef && ref.trim().length < 4)} onClick={() => void save()}>
            {busy ? "Saving…" : open === "recharge" ? "Record top-up" : "Record payout"}
          </Button>
        </div>
      ) : null}
      {error ? <p className="mt-2 rounded-lg bg-flag-red-soft px-3 py-2 font-medium text-flag-red">{error}</p> : null}
    </div>
  );
}

function BrandsCard() {
  const [brands, setBrands] = useState<PlatformBrand[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [billed, setBilled] = useState<Record<string, BilledBrand>>({});
  const [f, setF] = useState({ name: "", slug: "", adminName: "", adminEmail: "", adminPhone: "", adminPassword: "", platformFee: "10" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const load = useCallback(() => {
    getBrands().then(setBrands, () => setBrands(null));
    getBilledBrands().then((l) => setBilled(Object.fromEntries(l.map((b) => [b.id, b]))), () => setBilled({}));
  }, []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);
  if (!brands) return null;
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await addBrand({ ...f, platformFee: Number(f.platformFee) || 0 });
      setDone(`${r.name} is on the platform. Their store sends orders with header ${r.orderHook.header} and the token saved as ${r.orderHook.tokenSetting} in the server settings. Their admin signs in and adds warehouses and team in Settings.`);
      setF({ name: "", slug: "", adminName: "", adminEmail: "", adminPhone: "", adminPassword: "", platformFee: "10" });
      setAdding(false);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const field = (k: keyof typeof f, label: string, type = "text") => (
    <Field label={label}>
      <input type={type} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} className={inputClass} />
    </Field>
  );
  return (
    <Card>
      <CardTop title={`Brands on the platform · ${brands.length}`} action={<Button size="sm" variant="secondary" onClick={() => setAdding((v) => !v)}><Plus size={14} /> Add brand</Button>} />
      <div className="space-y-3 px-5 py-4 text-[13px]">
        <p className="text-muted">
          Each brand books on our courier contracts and sees only its own orders, parcels, money and issues. A brand prepays a wallet; every parcel takes courier freight plus our fee
          from it, a cancelled booking puts it back, and booking stops when the balance runs out. COD the couriers pay us is owed to the brand until we pay it out. Every brand gets the same timers, reminders and escalations; a brand whose cases close much slower than the rest is marked in red.
        </p>
        {adding ? (
          <div className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-2">
            {field("name", "Brand name")}
            {field("slug", "Short name (e.g. glowbox)")}
            {field("adminName", "Their admin's name")}
            {field("adminEmail", "Admin email", "email")}
            {field("adminPhone", "Admin mobile")}
            {field("adminPassword", "First password", "password")}
            {field("platformFee", "Our fee per parcel (₹, on top of courier freight)", "number")}
            <div className="sm:col-span-2">
              <Button size="sm" disabled={busy || !f.name || !f.slug || !f.adminEmail || !STRONG(f.adminPassword)} onClick={() => void save()}>
                {busy ? "Adding…" : "Add brand"}
              </Button>
            </div>
          </div>
        ) : null}
        {error ? <p className="rounded-lg bg-flag-red-soft px-3 py-2 font-medium text-flag-red">{error}</p> : null}
        {done ? <p className="rounded-lg bg-page px-3 py-2 text-ink">{done}</p> : null}
        <ul className="divide-y divide-line">
          {brands.map((b) => (
            <li key={b.id} className="py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-ink">{b.name} <span className="text-muted">({b.slug})</span></span>
                <span className="text-muted">
                  {b.shipments30d} parcels in 30 days · {b.warehouses} warehouse{b.warehouses === 1 ? "" : "s"} · {b.openIssues} open issue{b.openIssues === 1 ? "" : "s"}
                </span>
              </div>
              {b.service ? (
                <p className={clsx("mt-0.5 text-xs", b.service.behind ? "font-medium text-flag-red" : "text-muted")}>
                  {b.service.closed
                    ? `Service: ${b.service.closed} cases closed · half within ${b.service.medianHours} h · ${b.service.onTimePct}% on time · ${b.service.overdue} overdue now`
                    : `Service: no cases closed in 30 days · ${b.service.overdue} overdue now`}
                  {b.service.note ? ` · ${b.service.note}` : ""}
                </p>
              ) : null}
              {billed[b.id] ? <BrandMoney b={billed[b.id]} onDone={load} /> : null}
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}
