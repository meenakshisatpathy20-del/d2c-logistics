import { callPin } from '../calls/calls.js';
import { Injectable, NotFoundException } from '@nestjs/common';
import bwipjs from 'bwip-js';
import PDFDocument from 'pdfkit';
import { BrandService } from '../common/brand.service.js';
import { slotLabel } from '../common/ist.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type InvoiceItem, invoiceNumber, invoiceTotals } from './invoice.js';

const ORANGE = '#FE5F00';
const GREEN = '#128807';
const NAVY = '#05051F';
const MUTED = '#667085';

// The built-in PDF fonts have no rupee sign, so amounts print as "Rs.".
const rs = (n: number) => `Rs. ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function toBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

function wordmark(doc: PDFKit.PDFDocument, x: number, y: number, size: number) {
  doc.font('Helvetica-Bold').fontSize(size).fillColor(ORANGE).text('D2C', x, y, { continued: true });
  doc.fillColor(GREEN).text(' ECOMMERCE', { continued: true });
  doc.fillColor(NAVY).font('Helvetica').fontSize(size * 0.7).text('  LOGISTICS');
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
  ) {}

  /** 4 x 6 inch shipping label. */
  async label(shipmentId: string): Promise<Buffer> {
    return this.labels([shipmentId]);
  }

  /**
   * Many labels in one PDF, so a batch prints in one go. 4 x 6 thermal, one per page (default),
   * or an A4 sheet with 4 labels for an ordinary printer. With invoice, each parcel's GST
   * tax invoice follows its label.
   */
  async labels(shipmentIds: string[], opts: { a4?: boolean; invoice?: boolean } = {}): Promise<Buffer> {
    const brandId = await this.brands.currentBrandId();
    const found = await this.prisma.shipment.findMany({
      where: { id: { in: shipmentIds }, brandId, status: { not: 'CANCELLED' } },
      include: { courier: true, pickup: true, order: { include: { pickupWarehouse: true, rtoWarehouse: true } } },
    });
    if (!found.length) throw new NotFoundException('Shipment not found');
    const parcels = shipmentIds.map((id) => found.find((s) => s.id === id)).filter((s): s is (typeof found)[number] => !!s);
    // A multi-box order gets one label per box, each with that box's AWB.
    const ordered = parcels.flatMap((s) => Array.from({ length: Math.max(1, s.boxCount) }, (_, i) => Object.assign(Object.create(null) as object, s, { box: i + 1 }) as (typeof found)[number] & { box: number }));
    const doc = new PDFDocument({ size: [288, 432], margin: 0, autoFirstPage: false, info: { Title: ordered.length === 1 ? `Label ${ordered[0].awb}` : `${ordered.length} labels` } });
    if (opts.a4) {
      // 2 x 2 on A4: each 4 x 6 label at 94%, with cut lines between.
      const k = 0.94, w = 288 * k, h = 432 * k, mx = (595.28 - 2 * w) / 3, my = (841.89 - 2 * h) / 3;
      for (let i = 0; i < ordered.length; i += 4) {
        doc.addPage({ size: 'A4', margin: 0 });
        doc.save().dash(3, { space: 3 }).strokeColor('#C8CDD5').moveTo(595.28 / 2, 8).lineTo(595.28 / 2, 834).moveTo(8, 841.89 / 2).lineTo(587, 841.89 / 2).stroke().undash().restore();
        for (const [j, s] of ordered.slice(i, i + 4).entries()) {
          doc.save().translate(mx + (j % 2) * (w + mx), my + Math.floor(j / 2) * (h + my)).scale(k);
          await this.drawLabel(doc, s);
          doc.restore();
        }
      }
      if (opts.invoice) for (const s of parcels) await this.drawInvoice(doc, s.id);
    } else {
      for (const s of ordered) {
        doc.addPage({ size: [288, 432], margin: 0 });
        await this.drawLabel(doc, s);
        if (opts.invoice && s.box === s.boxCount) await this.drawInvoice(doc, s.id);
      }
    }
    return toBuffer(doc);
  }

  /** The GST tax invoice for one parcel, on A4. */
  async invoice(shipmentId: string): Promise<Buffer> {
    const brandId = await this.brands.currentBrandId();
    const s = await this.prisma.shipment.findFirst({ where: { id: shipmentId, brandId }, select: { id: true, awb: true } });
    if (!s) throw new NotFoundException('Shipment not found');
    const doc = new PDFDocument({ size: 'A4', margin: 40, autoFirstPage: false, info: { Title: `Tax invoice ${s.awb}` } });
    await this.drawInvoice(doc, s.id);
    return toBuffer(doc);
  }

  /** Gives the order its invoice number once: the next in the brand's series for this financial year. */
  private async numberFor(orderId: string, brandId: string, now = new Date()) {
    return this.prisma.$transaction(async (tx) => {
      // Audit M1: the order's row is locked, so two label prints at once give it one number, not two.
      await tx.$queryRaw`SELECT 1 FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const o = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { invoiceNumber: true, invoiceAt: true } });
      if (o.invoiceNumber) return { number: o.invoiceNumber, at: o.invoiceAt ?? now };
      const b = await tx.brand.update({ where: { id: brandId }, data: { invoiceSeq: { increment: 1 } }, select: { invoiceSeq: true, invoicePrefix: true } });
      const number = invoiceNumber(b.invoicePrefix, now, b.invoiceSeq);
      await tx.order.update({ where: { id: orderId }, data: { invoiceNumber: number, invoiceAt: now } });
      return { number, at: now };
    });
  }

  private async drawInvoice(doc: PDFKit.PDFDocument, shipmentId: string) {
    const s = await this.prisma.shipment.findUniqueOrThrow({ where: { id: shipmentId }, include: { courier: true, order: { include: { pickupWarehouse: true } }, brand: true } });
    const o = s.order;
    const b = s.brand;
    const wh = o.pickupWarehouse;
    const inv = await this.numberFor(o.id, s.brandId);
    const items = (Array.isArray(o.items) ? o.items : []) as unknown as InvoiceItem[];
    const lines = items.length ? items.map((i) => ({ ...i, qty: Number(i.qty) || 1, price: Number(i.price) || 0 })) : [{ name: 'Goods as per order', qty: 1, price: Number(o.orderValue) }];
    const t = invoiceTotals(lines, Number(b.gstRate), wh.state, o.state);
    doc.addPage({ size: 'A4', margin: 40 });
    const L = 40, R = 555;
    doc.font('Helvetica-Bold').fontSize(18).fillColor(NAVY).text('TAX INVOICE', L, 40);
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text('Original for recipient', L, 62);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text(`Invoice ${inv.number}`, 330, 40, { width: R - 330, align: 'right' });
    doc.font('Helvetica').fontSize(9).text(`Date ${inv.at.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })}`, 330, 55, { width: R - 330, align: 'right' });
    doc.text(`Order #${o.orderNumber} · AWB ${s.awb} (${s.courier.name})`, 330, 68, { width: R - 330, align: 'right' });

    doc.moveTo(L, 88).lineTo(R, 88).strokeColor('#E6EAF0').stroke();
    doc.font('Helvetica').fontSize(8).fillColor(MUTED).text('SOLD BY', L, 96).text('BILL AND SHIP TO', 300, 96);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text(b.legalName || b.name, L, 108, { width: 240 });
    doc.font('Helvetica').fontSize(9).text(`${wh.address}, ${wh.city}, ${wh.state} ${wh.pincode}`, L, doc.y + 2, { width: 240 });
    doc.text(b.gstin ? `GSTIN ${b.gstin}` : 'GSTIN not added (Settings → Brand)', L, doc.y + 2, { width: 240 });
    doc.font('Helvetica-Bold').fontSize(10).text(o.customerName, 300, 108, { width: 255 });
    doc.font('Helvetica').fontSize(9).text(`${o.addressLine}${o.city ? `, ${o.city}` : ''}${o.state ? `, ${o.state}` : ''} ${o.pincode}`, 300, doc.y + 2, { width: 255 });
    doc.text(`Place of supply: ${o.state || '—'}`, 300, doc.y + 2, { width: 255 });

    // Item table
    let y = 190;
    const cols = [L, 270, 330, 360, 420, 465, R];
    const head = ['Item', 'HSN', 'Qty', 'Taxable', 'GST', 'Total'];
    doc.save().rect(L, y, R - L, 18).fill('#F2F4F7').restore();
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(NAVY);
    head.forEach((h, i) => doc.text(h, cols[i] + 4, y + 5, { width: cols[i + 1] - cols[i] - 8, align: i ? 'right' : 'left' }));
    y += 22;
    doc.font('Helvetica').fontSize(8.5);
    for (const l of t.lines) {
      const row = [l.name.slice(0, 60), l.hsn ?? '', String(l.qty), rs(l.taxable), `${l.rate}% · ${rs(l.tax)}`, rs(l.total)];
      row.forEach((c, i) => doc.text(c, cols[i] + 4, y, { width: cols[i + 1] - cols[i] - 8, align: i ? 'right' : 'left' }));
      y += 16;
      if (y > 700) break;
    }
    doc.moveTo(L, y + 2).lineTo(R, y + 2).strokeColor('#E6EAF0').stroke();
    y += 10;
    const sum = (label: string, v: number, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 9).fillColor(NAVY).text(label, 330, y, { width: 130 }).text(rs(v), 460, y, { width: R - 464, align: 'right' });
      y += bold ? 18 : 14;
    };
    sum('Taxable value', t.taxable);
    if (t.interState) sum('IGST', t.igst);
    else {
      sum('CGST', t.cgst);
      sum('SGST', t.sgst);
    }
    sum('Invoice total', t.total, true);
    const cod = o.paymentMode === 'COD';
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(cod ? `Payment: cash on delivery, ${rs(Number(o.codAmount))} to collect${Number(o.codAdvance) > 0 ? ` (advance ${rs(Number(o.codAdvance))} paid online)` : ''}` : 'Payment: paid online', L, y + 10, { width: R - L });
    doc.text('Prices include GST. This is a computer-generated invoice and needs no signature.', L, 790, { width: R - L, align: 'center' });
  }

  private async drawLabel(
    doc: PDFKit.PDFDocument,
    s: Awaited<ReturnType<PrismaService['shipment']['findFirstOrThrow']>> & {
      box?: number;
      courier: { name: string };
      pickup: { slotStart: Date } | null;
      order: Awaited<ReturnType<PrismaService['order']['findFirstOrThrow']>> & {
        pickupWarehouse: { name: string; city: string; pincode: string };
        rtoWarehouse: { name: string; city: string; pincode: string } | null;
      };
    },
  ) {
    const o = s.order;
    const W = 288;

    wordmark(doc, 14, 14, 11);
    doc.font('Helvetica-Bold').fontSize(16).fillColor(NAVY).text(s.courier.name, 14, 34, { width: W - 28 });
    if (s.isDemo) {
      doc.save().roundedRect(W - 76, 34, 62, 18, 4).fill('#FFFAEB').restore();
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#B54708').text('DEMO', W - 76, 39, { width: 62, align: 'center' });
    }

    const box = s.box ?? 1;
    const code = box > 1 ? (s.childAwbs[box - 2] ?? s.awb) : s.awb;
    const barcode = await bwipjs.toBuffer({ bcid: 'code128', text: code, scale: 3, height: 14, includetext: false });
    doc.image(barcode, 14, 62, { width: W - 28, height: 58 });
    doc.font('Courier-Bold').fontSize(14).fillColor(NAVY).text(code, 14, 124, { width: W - 28, align: 'center' });
    if (s.boxCount > 1) {
      doc.save().roundedRect(W - 96, 12, 82, 18, 4).fill(NAVY).restore();
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#FFFFFF').text(`BOX ${box} OF ${s.boxCount}`, W - 96, 17, { width: 82, align: 'center' });
      if (box > 1) doc.font('Helvetica').fontSize(7).fillColor(MUTED).text(`Main AWB ${s.awb}`, 14, 138, { width: W - 28, align: 'center' });
    }

    doc.moveTo(14, 146).lineTo(W - 14, 146).strokeColor('#E6EAF0').stroke();
    doc.font('Helvetica').fontSize(8).fillColor(MUTED).text('DELIVER TO', 14, 154);
    doc.font('Helvetica-Bold').fontSize(13).fillColor(NAVY).text(o.customerName, 14, 166, { width: W - 28 });
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor(NAVY)
      .text(`${o.addressLine}${o.city ? `, ${o.city}` : ''}${o.state ? `, ${o.state}` : ''}`, 14, 184, { width: W - 28 });
    doc.font('Helvetica-Bold').fontSize(16).text(`PIN ${o.pincode}`, 14, doc.y + 4);
    // Number masking: the executive calls the delivery number with the parcel's PIN; the customer's phone stays hidden.
    const relay = (await this.prisma.brand.findUnique({ where: { id: s.brandId }, select: { callRelay: true } }))?.callRelay;
    const phone = relay ? `Call ${relay}, PIN ${callPin(s.awb)}` : `Mobile ${o.customerPhone}${o.altPhone ? ` / ${o.altPhone}` : ''}`;
    doc.font(relay ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).text(`${phone}${o.digipin ? `   DIGIPIN ${o.digipin}` : ''}`, 14, doc.y + 2);
    if (o.ewayBill) doc.font('Helvetica').fontSize(9).text(`E-way bill ${o.ewayBill}`, 14, doc.y + 1);
    // The code itself is never printed: only the customer has it.
    if (s.deliveryCode) doc.font('Helvetica-Bold').fontSize(9).fillColor('#B54708').text('DELIVER ONLY WITH THE CUSTOMER\'S DELIVERY CODE', 14, doc.y + 1).fillColor(NAVY);

    const payY = 278;
    const cod = o.paymentMode === 'COD';
    doc.save().roundedRect(14, payY, W - 28, 40, 6).fill(cod ? '#FFF3EB' : '#EDF8EC').restore();
    doc
      .font('Helvetica-Bold')
      .fontSize(cod ? 15 : 13)
      .fillColor(cod ? '#E05400' : GREEN)
      .text(cod ? `COLLECT ${rs(Number(o.codAmount))}` : 'PREPAID · DO NOT COLLECT', 14, payY + (cod && Number(o.codAdvance) > 0 ? 8 : 13), { width: W - 28, align: 'center' });
    if (cod && Number(o.codAdvance) > 0) {
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor('#B54708')
        .text(`Advance ${rs(Number(o.codAdvance))} paid online · order total ${rs(Number(o.orderValue))}`, 14, payY + 26, { width: W - 28, align: 'center' });
    }

    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED);
    doc.text(`Order #${o.orderNumber}${o.productBrand ? ` · ${o.productBrand}` : ''}`, 14, 328);
    doc.text(`${s.chargedWeightG / 1000} kg · ${o.lengthCm}x${o.breadthCm}x${o.heightCm} cm`, 14, 340);
    if (s.pickup) doc.text(`Pickup ${slotLabel(s.pickup.slotStart)} · ${s.pickup.slotStart.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })}`, 14, 352);

    doc.moveTo(14, 368).lineTo(W - 14, 368).strokeColor('#E6EAF0').stroke();
    const from = o.pickupWarehouse;
    const ret = o.rtoWarehouse ?? from;
    doc.fontSize(7.5).fillColor(MUTED).text('FROM', 14, 374).text('RETURN TO', W / 2 + 4, 374);
    doc.fontSize(8).fillColor(NAVY);
    doc.text(`${from.name}\n${from.city} ${from.pincode}`, 14, 384, { width: W / 2 - 18 });
    doc.text(`${ret.name}\n${ret.city} ${ret.pincode}`, W / 2 + 4, 384, { width: W / 2 - 18 });
  }

  /** Pickup manifest: every parcel the courier collects in one slot, with signatures. */
  async manifest(pickupId: string): Promise<Buffer> {
    const brandId = await this.brands.currentBrandId();
    const p = await this.prisma.pickup.findFirst({
      where: { id: pickupId, brandId },
      include: { courier: true, warehouse: true, shipments: { include: { order: true }, orderBy: { createdAt: 'asc' } } },
    });
    if (!p) throw new NotFoundException('Pickup not found');
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `Manifest ${p.warehouse.name}` } });

    wordmark(doc, 40, 40, 14);
    doc.font('Helvetica-Bold').fontSize(18).fillColor(NAVY).text('Pickup manifest', 40, 70);
    doc.font('Helvetica').fontSize(10).fillColor(MUTED);
    doc.text(
      `${p.warehouse.name}, ${p.warehouse.city} ${p.warehouse.pincode}  ·  ${p.courier.name}  ·  ${p.slotStart.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' })}, ${slotLabel(p.slotStart)}`,
      40,
      94,
    );
    doc.text(`${p.shipments.length} parcel${p.shipments.length === 1 ? '' : 's'}${p.shipments.some((s) => s.isDemo) ? '  ·  DEMO courier' : ''}`, 40, 108);

    const cols = [
      { h: '#', w: 24 },
      { h: 'AWB', w: 120 },
      { h: 'Order', w: 60 },
      { h: 'Customer', w: 110 },
      { h: 'Pin code', w: 60 },
      { h: 'Payment', w: 80 },
      { h: 'Weight', w: 61 },
    ];
    let y = 134;
    const row = (cells: string[], bold = false) => {
      let x = 40;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(bold ? MUTED : NAVY);
      cells.forEach((c, i) => {
        doc.text(c, x, y, { width: cols[i].w - 6, lineBreak: false, ellipsis: true });
        x += cols[i].w;
      });
      y += 20;
      doc.moveTo(40, y - 6).lineTo(555, y - 6).strokeColor('#E6EAF0').stroke();
    };
    row(cols.map((c) => c.h), true);
    p.shipments.forEach((s, i) =>
      row([
        String(i + 1),
        s.awb,
        s.order.orderNumber,
        s.order.customerName,
        s.order.pincode,
        s.order.paymentMode === 'COD' ? `COD ${rs(Number(s.order.codAmount))}` : 'Prepaid',
        `${s.chargedWeightG / 1000} kg`,
      ]),
    );

    y += 30;
    doc.font('Helvetica').fontSize(10).fillColor(NAVY);
    doc.text('Handed over by (vendor)', 40, y).text('Received by (courier executive)', 320, y);
    doc.moveTo(40, y + 40).lineTo(260, y + 40).moveTo(320, y + 40).lineTo(555, y + 40).strokeColor(MUTED).stroke();
    doc.fontSize(8).fillColor(MUTED).text('Name, signature, time', 40, y + 46).text('Name, signature, time', 320, y + 46);

    return toBuffer(doc);
  }
}
