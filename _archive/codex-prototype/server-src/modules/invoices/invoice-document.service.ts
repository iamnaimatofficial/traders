import PDFDocument from 'pdfkit';
import { AppError } from '../../utils/errors.js';

const small = ['Zero','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
const tens = ['', '', 'Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
export function amountInWords(value: number): string {
  const integer = Math.floor(Math.abs(value));
  if (integer < 20) return small[integer];
  if (integer < 100) return `${tens[Math.floor(integer / 10)]}${integer % 10 ? ` ${small[integer % 10]}` : ''}`;
  if (integer < 1000) return `${small[Math.floor(integer / 100)]} Hundred${integer % 100 ? ` ${amountInWords(integer % 100)}` : ''}`;
  if (integer < 1_000_000) return `${amountInWords(Math.floor(integer / 1000))} Thousand${integer % 1000 ? ` ${amountInWords(integer % 1000)}` : ''}`;
  if (integer < 1_000_000_000) return `${amountInWords(Math.floor(integer / 1_000_000))} Million${integer % 1_000_000 ? ` ${amountInWords(integer % 1_000_000)}` : ''}`;
  return `${amountInWords(Math.floor(integer / 1_000_000_000))} Billion${integer % 1_000_000_000 ? ` ${amountInWords(integer % 1_000_000_000)}` : ''}`;
}

export function renderInvoicePdf(invoice: any, business: any): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 48 }); const chunks: Buffer[] = [];
      doc.on('data', (chunk) => chunks.push(chunk)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
      doc.fillColor('#123d32').fontSize(24).font('Helvetica-Bold').text(business.name);
      doc.fillColor('#6b7f76').fontSize(9).font('Helvetica').text([business.address, business.phone].filter(Boolean).join('  •  '));
      doc.moveDown(2); doc.fillColor('#123d32').fontSize(18).font('Helvetica-Bold').text('SALES INVOICE', { align: 'right' });
      doc.fontSize(10).font('Helvetica').text(`Invoice: ${invoice.invoiceNumber}`, { align: 'right' }).text(`Date: ${new Date(invoice.date).toLocaleDateString('en-GB')}`, { align: 'right' });
      doc.moveDown(); doc.font('Helvetica-Bold').text('Bill to'); doc.font('Helvetica').text(invoice.customer.name).text(invoice.customer.phone ?? '').text(invoice.customer.address ?? '');
      doc.moveDown(2); const y = doc.y; const columns = [48, 250, 330, 405, 500];
      doc.rect(48, y, 499, 24).fill('#123d32'); doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9).text('Product', columns[0] + 8, y + 8).text('SKU', columns[1], y + 8).text('Qty', columns[2], y + 8).text('Price', columns[3], y + 8).text('Total', columns[4], y + 8);
      let rowY = y + 34; doc.fillColor('#18352d').font('Helvetica').fontSize(9);
      for (const item of invoice.items) { doc.text(item.productName, columns[0] + 8, rowY, { width: 190 }).text(item.sku, columns[1], rowY).text(String(item.quantity), columns[2], rowY).text(Number(item.unitPrice).toFixed(2), columns[3], rowY).text(Number(item.lineTotal).toFixed(2), columns[4], rowY); rowY += 24; }
      doc.moveTo(48, rowY).lineTo(547, rowY).strokeColor('#dce4dd').stroke(); rowY += 14;
      const totalLine = (label: string, value: unknown, bold = false) => { doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').text(label, 365, rowY, { width: 90, align: 'right' }).text(Number(value).toFixed(2), 465, rowY, { width: 80, align: 'right' }); rowY += 18; };
      totalLine('Subtotal', invoice.subtotal); totalLine('Discount', invoice.discount); totalLine('Total', invoice.total, true); totalLine('Paid', invoice.paidAmount); totalLine('Credit', invoice.creditAmount, true);
      doc.font('Helvetica').fontSize(9).text(`Amount in words: ${amountInWords(Number(invoice.total))} ${business.currency} only`, 48, rowY + 16, { width: 499 });
      doc.fontSize(8).fillColor('#6b7f76').text('Thank you for your business.', 48, 780, { align: 'center', width: 499 }); doc.end();
    } catch (error) { reject(error instanceof Error ? error : new AppError(500, 'Could not render invoice PDF.')); }
  });
}
