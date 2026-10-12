import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WhatsAppShareButton } from './whatsapp-share-button';
import { sharePdf, whatsAppTextUrl } from '@/lib/share-pdf';
import * as api from '@/lib/api';

const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });

function setShare(share: unknown, canShare: unknown) {
  Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
  Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true, writable: true });
}

function setMobile(mobile: boolean | undefined) {
  Object.defineProperty(navigator, 'userAgentData', {
    value: mobile === undefined ? undefined : { mobile },
    configurable: true,
  });
}

afterEach(() => {
  setMobile(undefined);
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
  const renderButton = (text = 'Invoice 7', mobile = true) => {
    setMobile(mobile);
    return render(<WhatsAppShareButton path="/invoices/1/pdf" filename="a.pdf" title="T" text={text} />);
  };

  it('is a green Share button', () => {
    renderButton();
    const button = screen.getByRole('button', { name: /^share$/i });
    expect(button.className).toContain('bg-[#1a9e4f]');
  });

  it('fetches the PDF and hands it to the share sheet', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setShare(share, () => true);
    const apiFile = vi.spyOn(api, 'apiFile').mockResolvedValue({ blob, filename: 'a.pdf' });
    renderButton();

    await userEvent.click(screen.getByRole('button', { name: /^share$/i }));

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(apiFile).toHaveBeenCalledWith('/invoices/1/pdf', {});
    expect((share.mock.calls[0]![0] as { files: File[] }).files[0]!.name).toBe('a.pdf');
  });

  it('says nothing when the user closes the share sheet', async () => {
    setShare(vi.fn().mockRejectedValue(new DOMException('dismissed', 'AbortError')), () => true);
    vi.spyOn(api, 'apiFile').mockResolvedValue({ blob, filename: 'a.pdf' });
    renderButton();

    await userEvent.click(screen.getByRole('button', { name: /^share$/i }));

    await waitFor(() => expect(screen.getByRole('button', { name: /^share$/i })).toBeEnabled());
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('on a desktop opens WhatsApp, downloads the PDF and never claims it is attached', async () => {
    // Desktop Chrome reports file sharing, then hangs behind an OS panel.
    setShare(vi.fn().mockReturnValue(new Promise(() => {})), () => true);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    vi.spyOn(api, 'apiFile').mockResolvedValue({ blob, filename: 'a.pdf' });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    renderButton('Invoice 7', false);

    await userEvent.click(screen.getByRole('button', { name: /^share$/i }));

    expect(open).toHaveBeenCalledTimes(1);
    const url = String(open.mock.calls[0]![0]);
    expect(url).toBe(whatsAppTextUrl('Invoice 7 (PDF: a.pdf)'));
    expect(url).not.toContain('blob');
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/attach the downloaded file/i));
    expect(screen.getByRole('button', { name: /^share$/i })).toBeEnabled();
  });

  it('stops spinning once the share sheet is open, even if it never answers', async () => {
    setShare(vi.fn().mockReturnValue(new Promise(() => {})), () => true);
    vi.spyOn(api, 'apiFile').mockResolvedValue({ blob, filename: 'a.pdf' });
    renderButton();

    await userEvent.click(screen.getByRole('button', { name: /^share$/i }));

    await waitFor(() => expect(screen.getByRole('button', { name: /^share$/i })).toBeEnabled());
  });

  it('keeps the fetched file when the browser refuses, so a second press shares at once', async () => {
    const share = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('no gesture', 'NotAllowedError'))
      .mockResolvedValueOnce(undefined);
    setShare(share, () => true);
    const apiFile = vi.spyOn(api, 'apiFile').mockResolvedValue({ blob, filename: 'a.pdf' });
    renderButton();

    await userEvent.click(screen.getByRole('button', { name: /^share$/i }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/press share again/i));

    await userEvent.click(screen.getByRole('button', { name: /^share$/i }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
    expect(apiFile).toHaveBeenCalledTimes(1);
  });

  it('shows the error when the PDF cannot be fetched', async () => {
    setShare(vi.fn(), () => true);
    vi.spyOn(api, 'apiFile').mockRejectedValue(new Error('Invoice not found'));
    renderButton();

    await userEvent.click(screen.getByRole('button', { name: /^share$/i }));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Invoice not found'));
  });
});
