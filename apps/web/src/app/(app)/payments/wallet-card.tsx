"use client";

import { Badge, Card } from "@/components/ui/primitives";
import { getWallet } from "@/lib/api";
import { formatINR } from "@/lib/format";
import { useLive } from "@/lib/use-live";

const KIND: Record<string, string> = {
  RECHARGE: "Wallet top-up",
  SHIPMENT: "Parcel booked",
  CANCEL_REFUND: "Cancelled, money back",
  WEIGHT_EXTRA: "Courier weight charge",
  WEIGHT_CREDIT: "Weight dispute won",
  COD_TO_WALLET: "COD paid into wallet",
};

/** For a brand that ships on our courier contracts: its prepaid wallet and the COD we owe it. */
export function WalletCard() {
  const { data } = useLive(getWallet, 60_000);
  if (!data?.billing) return null;
  const low = data.balance < 500;
  return (
    <Card className="mb-6 p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-[12.5px] text-muted">Shipping wallet</div>
          <div className="font-display text-3xl font-bold text-navy">{formatINR(data.balance)}</div>
          <div className="mt-1 text-[12.5px] text-muted">
            Each parcel: courier freight + {formatINR(data.platformFee)} fee, taken when booked and given back if cancelled before pickup.
          </div>
          {low ? <Badge tone="amber" className="mt-2">Low balance: send a top-up so bookings do not stop</Badge> : null}
        </div>
        <div className="grid grid-cols-3 gap-4 text-[12.5px]">
          <div>
            <div className="text-muted">COD with couriers</div>
            <div className="text-lg font-bold text-navy">{formatINR(data.cod.withCourier)}</div>
          </div>
          <div>
            <div className="text-muted">COD due to you</div>
            <div className="text-lg font-bold text-brand-green">{formatINR(data.cod.payable)}</div>
          </div>
          <div>
            <div className="text-muted">COD paid to you</div>
            <div className="text-lg font-bold text-navy">{formatINR(data.cod.paidOut)}</div>
          </div>
        </div>
      </div>
      {data.entries.length ? (
        <ul className="mt-4 divide-y divide-line text-[13px]">
          {data.entries.slice(0, 8).map((e) => (
            <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-ink">
                {KIND[e.kind] ?? e.kind}
                {e.note ? <span className="text-muted"> · {e.note}</span> : null}
                {e.reference ? <span className="text-muted"> · ref {e.reference}</span> : null}
              </span>
              <span className={e.amount < 0 ? "font-semibold text-flag-red" : "font-semibold text-brand-green"}>
                {e.amount < 0 ? "−" : "+"}
                {formatINR(Math.abs(e.amount))}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
