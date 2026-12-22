/**
 * Pure, zero-dependency, standards-compliant PDF-1.4 invoice generator and
 * browser Download / Web Share API helper.
 *
 * Strictly read-only: NEVER mutates invoice status, payment records, or totals.
 * Produces clean WinAnsi/ASCII-formatted A4 PDF documents readable in every PDF viewer.
 */

export interface InvoicePdfLineItem {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  amountMinor?: number;
  totalMinor?: number;
}

export interface InvoicePdfPaymentRef {
  receiptNumber: string;
  paymentDate: string;
  paymentMethod: string;
  amountMinor: number;
  transactionReference?: string;
  status: string;
}

export interface InvoicePdfPayload {
  gymName: string;
  gymAddress?: string;
  gymPhone?: string;
  gymEmail?: string;
  taxNumber?: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate?: string;
  paidDate?: string | null;
  status: string;
  memberName: string;
  memberCode?: string;
  memberEmail?: string;
  memberPhone?: string;
  planName?: string | null;
  currency: string;
  items: InvoicePdfLineItem[];
  subtotalMinor: number;
  discountMinor: number;
  taxRatePercent?: number;
  taxMinor: number;
  totalMinor: number;
  amountPaidMinor: number;
  balanceDueMinor: number;
  payments?: InvoicePdfPaymentRef[];
}

function sanitizePdfText(raw: string): string {
  // Normalize Unicode punctuation/currency symbols to clean WinAnsi/ASCII so standard
  // Helvetica PDF viewers never show missing glyph boxes.
  const replaced = String(raw ?? '')
    .replace(/₹/g, 'INR ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2192/g, '->')
    .replace(/\u00B7/g, ' | ')
    .replace(/[^\x20-\x7E]/g, ' ');
  return replaced
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatPdfCurrencyMinor(amountMinor: number, currency = 'INR'): string {
  const safeMinor = Number.isFinite(amountMinor) ? amountMinor : 0;
  const negative = safeMinor < 0;
  const major = Math.abs(safeMinor) / 100;
  const code = (currency || 'INR').toUpperCase();
  const formatted =
    code === 'INR'
      ? major.toLocaleString('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })
      : major.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
  return `${negative ? '-' : ''}${code} ${formatted}`;
}

function formatMethodText(method: string): string {
  if (method === 'BANK_TRANSFER') return 'Bank Transfer';
  return method || 'Payment';
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [''];
  if (clean.length <= maxChars) return [clean];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word.slice(0, maxChars);
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word.slice(0, maxChars);
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Generates a real, standards-compliant PDF-1.4 binary (A4 595 x 842 pt)
 * containing full gym branding, invoice number, member details, itemized charges,
 * tax breakdown, payment status, paid/balance amounts, and payment references.
 */
export function generateInvoicePdfBytes(payload: InvoicePdfPayload): Uint8Array {
  const ops: string[] = [];
  const PAGE_W = 595;
  const PAGE_H = 842;
  const LEFT = 46;
  const RIGHT = PAGE_W - 46;
  const CONTENT_W = RIGHT - LEFT;

  const setFillRgb = (r: number, g: number, b: number) =>
    ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`);
  const setStrokeRgb = (r: number, g: number, b: number) =>
    ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`);
  const drawRectFill = (x: number, yBottom: number, w: number, h: number) =>
    ops.push(`${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  const drawLine = (x1: number, y1: number, x2: number, y2: number, width = 0.6) => {
    ops.push(`${width.toFixed(2)} w`);
    ops.push(`${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  };
  const drawText = (
    text: string,
    x: number,
    y: number,
    size: number,
    bold = false,
    align: 'left' | 'right' = 'left'
  ) => {
    const clean = sanitizePdfText(text);
    const fontKey = bold ? 'F2' : 'F1';
    // Approximate width for Helvetica (avg char width ~0.52 * size)
    const approxWidth = clean.length * size * (bold ? 0.55 : 0.51);
    const drawX = align === 'right' ? Math.max(LEFT, x - approxWidth) : x;
    ops.push(`BT /${fontKey} ${size.toFixed(1)} Tf ${drawX.toFixed(2)} ${y.toFixed(2)} Td (${clean}) Tj ET`);
  };

  // Top Header Band
  setFillRgb(0.067, 0.082, 0.094);
  drawRectFill(0, PAGE_H - 118, PAGE_W, 118);

  // Accent Green Bar
  setFillRgb(0.063, 0.725, 0.506);
  drawRectFill(0, PAGE_H - 122, PAGE_W, 4);

  // Gym Name & Contact (Left Header)
  setFillRgb(0.96, 0.97, 0.97);
  drawText(payload.gymName || 'GymFlow Club', LEFT, PAGE_H - 46, 18, true);

  setFillRgb(0.75, 0.79, 0.82);
  let headerY = PAGE_H - 64;
  if (payload.gymAddress) {
    for (const line of wrapText(payload.gymAddress, 54).slice(0, 2)) {
      drawText(line, LEFT, headerY, 9, false);
      headerY -= 12;
    }
  }
  const contactLine = [
    payload.gymPhone,
    payload.gymEmail,
    payload.taxNumber ? `Tax ID: ${payload.taxNumber}` : '',
  ]
    .filter(Boolean)
    .join('  |  ');
  if (contactLine) {
    drawText(contactLine, LEFT, Math.max(PAGE_H - 104, headerY), 8.5, false);
  }

  // Right Header: INVOICE Title + Number + Status
  setFillRgb(0.063, 0.725, 0.506);
  drawText('INVOICE', RIGHT, PAGE_H - 44, 16, true, 'right');
  setFillRgb(0.96, 0.97, 0.97);
  drawText(payload.invoiceNumber || 'INV', RIGHT, PAGE_H - 64, 11, true, 'right');
  setFillRgb(0.82, 0.86, 0.89);
  drawText(`STATUS: ${String(payload.status || 'UNPAID').toUpperCase()}`, RIGHT, PAGE_H - 82, 9.5, true, 'right');

  let y = PAGE_H - 152;

  // Billed To (Left) & Invoice Metadata (Right)
  setFillRgb(0.45, 0.5, 0.54);
  drawText('BILLED TO', LEFT, y, 8.5, true);
  drawText('INVOICE DETAILS', 340, y, 8.5, true);
  y -= 16;

  setFillRgb(0.09, 0.11, 0.13);
  drawText(payload.memberName || 'Member', LEFT, y, 12, true);
  drawText(`Invoice Date: ${payload.invoiceDate || '-'}`, 340, y, 9.5, false);
  y -= 15;

  setFillRgb(0.3, 0.34, 0.38);
  if (payload.memberCode) {
    drawText(`Member ID: ${payload.memberCode}`, LEFT, y, 9.5, false);
  }
  drawText(`Due Date: ${payload.dueDate || payload.invoiceDate || '-'}`, 340, y, 9.5, false);
  y -= 14;

  const memberSubLine = [payload.memberPhone, payload.memberEmail].filter(Boolean).join('  |  ');
  if (memberSubLine) {
    drawText(memberSubLine, LEFT, y, 9, false);
  }
  if (payload.paidDate) {
    drawText(`Payment Date: ${payload.paidDate}`, 340, y, 9.5, true);
  } else {
    drawText(`Plan: ${payload.planName || payload.items[0]?.description || 'Membership'}`, 340, y, 9.5, false);
  }
  y -= 14;

  if (payload.paidDate && (payload.planName || payload.items[0]?.description)) {
    drawText(
      `Plan: ${payload.planName || payload.items[0]?.description || 'Membership'}`,
      340,
      y,
      9,
      false
    );
    y -= 10;
  }

  y -= 16;

  // Line Items Table Header
  setFillRgb(0.94, 0.96, 0.97);
  drawRectFill(LEFT, y - 6, CONTENT_W, 24);
  setStrokeRgb(0.84, 0.87, 0.9);
  drawLine(LEFT, y - 6, RIGHT, y - 6, 0.7);

  setFillRgb(0.22, 0.26, 0.3);
  drawText('DESCRIPTION', LEFT + 10, y + 3, 8.5, true);
  drawText('QTY', 355, y + 3, 8.5, true, 'right');
  drawText('UNIT PRICE', 448, y + 3, 8.5, true, 'right');
  drawText('AMOUNT', RIGHT - 10, y + 3, 8.5, true, 'right');
  y -= 24;

  const safeItems: InvoicePdfLineItem[] =
    payload.items && payload.items.length > 0
      ? payload.items
      : [
          {
            description: payload.planName || 'Membership Subscription',
            quantity: 1,
            unitPriceMinor: payload.subtotalMinor || payload.totalMinor,
            totalMinor: payload.subtotalMinor || payload.totalMinor,
          },
        ];

  for (const item of safeItems.slice(0, 10)) {
    const descLines = wrapText(item.description, 44).slice(0, 2);
    const lineAmountMinor =
      item.amountMinor ??
      item.totalMinor ??
      Math.round((item.quantity ?? 1) * item.unitPriceMinor);
    setFillRgb(0.1, 0.12, 0.15);
    drawText(descLines[0] || 'Membership', LEFT + 10, y, 9.5, false);
    drawText(String(item.quantity ?? 1), 355, y, 9.5, false, 'right');
    drawText(formatPdfCurrencyMinor(item.unitPriceMinor, payload.currency), 448, y, 9.5, false, 'right');
    drawText(formatPdfCurrencyMinor(lineAmountMinor, payload.currency), RIGHT - 10, y, 9.5, true, 'right');
    if (descLines[1]) {
      y -= 12;
      setFillRgb(0.35, 0.39, 0.43);
      drawText(descLines[1], LEFT + 10, y, 8.5, false);
    }
    y -= 10;
    setStrokeRgb(0.9, 0.92, 0.94);
    drawLine(LEFT, y, RIGHT, y, 0.5);
    y -= 16;
  }

  // Totals Summary Block (Right-aligned)
  y -= 6;
  const labelX = 345;
  const drawTotalRow = (label: string, value: string, bold = false, accent = false) => {
    if (accent) {
      setFillRgb(0.04, 0.5, 0.35);
    } else if (bold) {
      setFillRgb(0.08, 0.1, 0.12);
    } else {
      setFillRgb(0.32, 0.36, 0.4);
    }
    drawText(label, labelX, y, bold ? 10.5 : 9.5, bold);
    drawText(value, RIGHT - 10, y, bold ? 10.5 : 9.5, bold, 'right');
    y -= bold ? 18 : 15;
  };

  drawTotalRow('Subtotal', formatPdfCurrencyMinor(payload.subtotalMinor, payload.currency));
  if (payload.discountMinor > 0) {
    drawTotalRow('Discount', `-${formatPdfCurrencyMinor(payload.discountMinor, payload.currency)}`);
  }
  const taxLabel =
    payload.taxRatePercent && payload.taxRatePercent > 0
      ? `Tax (${payload.taxRatePercent}%)`
      : 'Tax';
  drawTotalRow(taxLabel, formatPdfCurrencyMinor(payload.taxMinor, payload.currency));

  setStrokeRgb(0.8, 0.84, 0.88);
  drawLine(labelX, y + 6, RIGHT, y + 6, 0.8);
  y -= 6;

  drawTotalRow('Invoice Total', formatPdfCurrencyMinor(payload.totalMinor, payload.currency), true);
  drawTotalRow('Amount Paid', formatPdfCurrencyMinor(payload.amountPaidMinor, payload.currency), false, true);
  drawTotalRow(
    payload.balanceDueMinor > 0 ? 'Balance Due' : 'Outstanding Balance',
    formatPdfCurrencyMinor(payload.balanceDueMinor, payload.currency),
    true
  );

  // Payment History / Receipts Section (if any payments recorded)
  const payments = payload.payments ?? [];
  if (payments.length > 0 && y > 150) {
    y -= 14;
    setFillRgb(0.45, 0.5, 0.54);
    drawText('PAYMENT RECEIPTS & REFERENCES', LEFT, y, 8.5, true);
    y -= 12;

    setFillRgb(0.95, 0.96, 0.97);
    drawRectFill(LEFT, y - 4, CONTENT_W, 20);
    setFillRgb(0.24, 0.28, 0.32);
    drawText('RECEIPT #', LEFT + 8, y + 3, 8, true);
    drawText('DATE', LEFT + 125, y + 3, 8, true);
    drawText('METHOD', LEFT + 215, y + 3, 8, true);
    drawText('REFERENCE', LEFT + 305, y + 3, 8, true);
    drawText('AMOUNT', RIGHT - 8, y + 3, 8, true, 'right');
    y -= 20;

    for (const p of payments.slice(0, 6)) {
      if (y < 90) break;
      setFillRgb(0.12, 0.14, 0.17);
      drawText(p.receiptNumber || '-', LEFT + 8, y, 8.5, false);
      drawText(p.paymentDate || '-', LEFT + 125, y, 8.5, false);
      drawText(formatMethodText(p.paymentMethod), LEFT + 215, y, 8.5, false);
      drawText((p.transactionReference || p.status || '-').slice(0, 22), LEFT + 305, y, 8.5, false);
      drawText(formatPdfCurrencyMinor(p.amountMinor, payload.currency), RIGHT - 8, y, 8.5, true, 'right');
      y -= 8;
      setStrokeRgb(0.92, 0.93, 0.95);
      drawLine(LEFT, y, RIGHT, y, 0.4);
      y -= 14;
    }
  }

  // Footer
  setStrokeRgb(0.86, 0.89, 0.91);
  drawLine(LEFT, 58, RIGHT, 58, 0.6);
  setFillRgb(0.48, 0.52, 0.56);
  drawText(
    `Generated by ${payload.gymName || 'GymFlow'}  |  Official Invoice Copy (${payload.invoiceNumber})`,
    LEFT,
    42,
    8,
    false
  );
  drawText('Page 1 of 1', RIGHT, 42, 8, false, 'right');

  const contentStream = ops.join('\n') + '\n';
  const encoder = new TextEncoder();
  const streamBytes = encoder.encode(contentStream);

  // Assemble PDF-1.4 objects with exact byte offsets
  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n`,
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n${contentStream}endstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const chunks: Uint8Array[] = [encoder.encode(header)];
  let offset = chunks[0].length;
  const offsets: number[] = [0];

  for (const obj of objects) {
    offsets.push(offset);
    const bytes = encoder.encode(obj);
    chunks.push(bytes);
    offset += bytes.length;
  }

  const xrefStart = offset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(encoder.encode(xref));

  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export function buildInvoicePdfFilename(invoiceNumber: string): string {
  const safe = (invoiceNumber || 'Invoice')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `Invoice-${safe || 'Copy'}.pdf`;
}

export function createInvoicePdfFile(payload: InvoicePdfPayload): {
  blob: Blob;
  file: File;
  filename: string;
} {
  const bytes = generateInvoicePdfBytes(payload);
  const filename = buildInvoicePdfFilename(payload.invoiceNumber);
  const blob = new Blob([bytes.slice().buffer], { type: 'application/pdf' });
  const file = new File([blob], filename, { type: 'application/pdf' });
  return { blob, file, filename };
}

export function downloadInvoicePdf(payload: InvoicePdfPayload): { filename: string } {
  const { blob, filename } = createInvoicePdfFile(payload);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { filename };
}

export async function shareInvoicePdf(payload: InvoicePdfPayload): Promise<{
  method: 'shared' | 'downloaded' | 'cancelled';
  filename: string;
}> {
  const { file, filename } = createInvoicePdfFile(payload);
  const shareData: ShareData = {
    title: `${payload.gymName} — Invoice ${payload.invoiceNumber}`,
    text: `Invoice ${payload.invoiceNumber} (${formatPdfCurrencyMinor(
      payload.totalMinor,
      payload.currency
    )}) from ${payload.gymName}`,
    files: [file],
  };

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    (!navigator.canShare || navigator.canShare({ files: [file] }))
  ) {
    try {
      await navigator.share(shareData);
      return { method: 'shared', filename };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { method: 'cancelled', filename };
      }
      // Fall through to reliable download fallback if share fails on browser/iframe
    }
  }

  downloadInvoicePdf(payload);
  return { method: 'downloaded', filename };
}
