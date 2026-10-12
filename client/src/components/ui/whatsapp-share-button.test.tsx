import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WhatsAppShareButton } from './whatsapp-share-button';
import { sharePdf, whatsAppTextUrl } from '@/lib/share-pdf';

const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });

function setShare(share: unknown, canShare: unknown) {
  Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
  Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true, writable: true });
}

afterEach(() => {
  setShare(undefined, undefined);
  vi.restoreAllMocks();
});

describe('sharePdf', () => {
  it('shares the real file under its own name and type', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setShare(share, () => true);

    const outcome = await sharePdf({ blob, filename: 'Invoice-INV-001.pdf', title: 'T', text: 'X' });

    expect(outcome).toBe('shared');
    const file = (share.mock.calls[0]![0] as { files: File[] }).files[0]!;
    expect(file.name).toBe('Invoice-INV-001.pdf');
    expect(file.type).toBe('application/pdf');
  });

  it('is unsupported when the browser cannot share files', async () => {
    setShare(vi.fn(), () => false);
    expect(await sharePdf({ blob, filename: 'a.pdf', title: 'T', text: 'X' })).toBe('unsupported');

    setShare(undefined, undefined);
    expect(await sharePdf({ blob, filename: 'a.pdf', title: 'T', text: 'X' })).toBe('unsupported');
  });

  it('treats a dismissed sheet as a cancel and any other rejection as a failure', async () => {
    setShare(vi.fn().mockRejectedValue(new DOMException('dismissed', 'AbortError')), () => true);
    expect(await sharePdf({ blob, filename: 'a.pdf', title: 'T', text: 'X' })).toBe('cancelled');

    setShare(vi.fn().mockRejectedValue(new DOMException('no gesture', 'NotAllowedError')), () => true);
    expect(await sharePdf({ blob, filename: 'a.pdf', title: 'T', text: 'X' })).toBe('failed');
  });
});

describe('WhatsAppShareButton', () => {
  it('stays disabled until the PDF exists', () => {
    render(<WhatsAppShareButton blob={undefined} filename="a.pdf" title="T" text="X" onNotice={vi.fn()} />);
    expect(screen.getByRole('button', { name: /share on whatsapp/i })).toBeDisabled();
  });

  it('says nothing when the user closes the share sheet', async () => {
    setShare(vi.fn().mockRejectedValue(new DOMException('dismissed', 'AbortError')), () => true);
    const onNotice = vi.fn();
    render(<WhatsAppShareButton blob={blob} filename="a.pdf" title="T" text="X" onNotice={onNotice} />);

    await userEvent.click(screen.getByRole('button', { name: /share on whatsapp/i }));

    await waitFor(() => expect(screen.getByRole('button', { name: /share on whatsapp/i })).toBeEnabled());
    expect(onNotice).toHaveBeenCalledTimes(1);
    expect(onNotice).toHaveBeenCalledWith(null);
  });

  it('opens a text-only WhatsApp message and admits the file is not attached', async () => {
    setShare(vi.fn(), () => false);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const onNotice = vi.fn();
    render(<WhatsAppShareButton blob={blob} filename="a.pdf" title="T" text="Invoice 7" onNotice={onNotice} />);

    await userEvent.click(screen.getByRole('button', { name: /share on whatsapp/i }));

    expect(open).toHaveBeenCalledTimes(1);
    const url = String(open.mock.calls[0]![0]);
    expect(url).toBe(whatsAppTextUrl('Invoice 7 (PDF: a.pdf)'));
    expect(url).not.toContain('blob');
    expect(onNotice).toHaveBeenLastCalledWith(expect.objectContaining({ tone: 'warning', text: expect.stringMatching(/message only/i) }));
  });

  it('reports a share that failed without opening anything', async () => {
    setShare(vi.fn().mockRejectedValue(new Error('boom')), () => true);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const onNotice = vi.fn();
    render(<WhatsAppShareButton blob={blob} filename="a.pdf" title="T" text="X" onNotice={onNotice} />);

    await userEvent.click(screen.getByRole('button', { name: /share on whatsapp/i }));

    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(expect.objectContaining({ tone: 'warning' })));
    expect(open).not.toHaveBeenCalled();
  });
});
