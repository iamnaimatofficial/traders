import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { AutomaticSendingCard } from './automatic-sending-card';
import type { WhatsAppSettings } from './whatsapp.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const REST = {
  remindersEnabled: false,
  remindersSince: null,
  autoSendThankYou: false,
  autoSendThankYouSince: null,
  messageLanguage: 'ROMAN_URDU' as const,
  senderName: null,
  sendPictures: true,
};
const OFF: WhatsAppSettings = { autoSendInvoices: false, autoSendInvoicesSince: null, ...REST };
const ON: WhatsAppSettings = { autoSendInvoices: true, autoSendInvoicesSince: '2026-10-14T07:00:00.000Z', ...REST };

const BASE = { 'GET /api/auth/me': dataResponse(admin) };
const toggle = () => screen.findByRole('switch', { name: /send each new invoice to the customer/i });

describe('AutomaticSendingCard', () => {
  it('starts off, and says what it would do', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/settings': dataResponse(OFF) });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    expect(await toggle()).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText(/a couple of minutes after the sale/i)).toBeInTheDocument();
    expect(screen.getByText(/invoice not sent within 48 hours/i)).toBeInTheDocument();
    expect(screen.queryByText(/on since/i)).not.toBeInTheDocument();
  });

  it('switches on when pressed, and says since when', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/settings': dataResponse(OFF),
      'PUT /api/whatsapp/settings': dataResponse(ON),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    await userEvent.click(await toggle());

    await waitFor(() => expect(screen.getByRole('switch', { name: /send each new invoice/i })).toHaveAttribute('aria-checked', 'true'));
    expect(stub.calls.find((call) => call.key === 'PUT /api/whatsapp/settings')?.body).toEqual({ autoSendInvoices: true });
    expect(screen.getByText(/on since/i)).toBeInTheDocument();
    // The promise that matters: switching on does not reach back into the past.
    expect(screen.getByText(/older ones never are/i)).toBeInTheDocument();
  });

  it('switches off again', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/settings': dataResponse(ON),
      'PUT /api/whatsapp/settings': dataResponse(OFF),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    const control = await toggle();
    expect(control).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(control);

    await waitFor(() => expect(screen.getByRole('switch', { name: /send each new invoice/i })).toHaveAttribute('aria-checked', 'false'));
    expect(stub.calls.find((call) => call.key === 'PUT /api/whatsapp/settings')?.body).toEqual({ autoSendInvoices: false });
    expect(screen.queryByText(/on since/i)).not.toBeInTheDocument();
  });

  it('stays as it was, and says why, when the change is refused', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/settings': dataResponse(OFF),
      'PUT /api/whatsapp/settings': errorResponse(403, 'FORBIDDEN', 'You do not have permission to perform this action.'),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    await userEvent.click(await toggle());

    expect(await screen.findByText(/do not have permission/i)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /send each new invoice/i })).toHaveAttribute('aria-checked', 'false');
  });

  it('offers a retry when the settings cannot be loaded', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/settings': errorResponse(500, 'INTERNAL', 'Something broke.') });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    expect(await screen.findByText(/could not load these settings/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});

const puts = () => stub?.calls.filter((call) => call.key === 'PUT /api/whatsapp/settings') ?? [];

describe('AutomaticSendingCard — message wording', () => {
  it('saves the message language, offering Roman Urdu and Urdu', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/settings': dataResponse(OFF),
      'PUT /api/whatsapp/settings': dataResponse({ ...OFF, messageLanguage: 'URDU' }),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    const language = await screen.findByLabelText('Message language');
    expect(language).toHaveValue('ROMAN_URDU');
    expect(within(language).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Roman Urdu',
      'اردو (Urdu)',
    ]);

    await userEvent.selectOptions(language, 'URDU');

    await waitFor(() => expect(puts()[0]?.body).toEqual({ messageLanguage: 'URDU' }));
    await waitFor(() => expect(screen.getByLabelText('Message language')).toHaveValue('URDU'));
  });

  it('saves the sender name when the box is left, and clears it when emptied', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/settings': dataResponse(OFF),
      'PUT /api/whatsapp/settings': dataResponse({ ...OFF, senderName: 'Imran' }),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    const name = await screen.findByLabelText('Sender name');
    await userEvent.type(name, ' Imran ');
    // Nothing is sent while typing.
    expect(puts()).toHaveLength(0);
    await userEvent.tab();

    await waitFor(() => expect(puts()[0]?.body).toEqual({ senderName: 'Imran' }));
    await waitFor(() => expect(screen.getByLabelText('Sender name')).toHaveValue('Imran'));

    // Leaving it as it is sends nothing more.
    await userEvent.click(screen.getByLabelText('Sender name'));
    await userEvent.tab();
    expect(puts()).toHaveLength(1);

    await userEvent.clear(screen.getByLabelText('Sender name'));
    await userEvent.tab();
    await waitFor(() => expect(puts()[1]?.body).toEqual({ senderName: null }));
  });

  it('sends thank-yous and reminders as pictures until the shop switches that off, and back on', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/settings': dataResponse(OFF),
      // Answers with whatever was just saved, as the server does.
      'PUT /api/whatsapp/settings': () => dataResponse({ ...OFF, ...(puts().at(-1)?.body as Partial<WhatsAppSettings>) }),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    const pictures = await screen.findByRole('switch', { name: 'Send thank-yous and reminders as pictures' });
    expect(pictures).toHaveAttribute('aria-checked', 'true');
    expect(within(screen.getByRole('region', { name: 'Message wording' })).getByText(/the message goes on its own/i)).toBeInTheDocument();

    await userEvent.click(pictures);
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: /as pictures/i })).toHaveAttribute('aria-checked', 'false'),
    );
    expect(puts()[0]?.body).toEqual({ sendPictures: false });

    await userEvent.click(screen.getByRole('switch', { name: /as pictures/i }));
    await waitFor(() => expect(puts()[1]?.body).toEqual({ sendPictures: true }));
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: /as pictures/i })).toHaveAttribute('aria-checked', 'true'),
    );
  });

  it('switches the thank-you on and says since when', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/settings': dataResponse(OFF),
      'PUT /api/whatsapp/settings': dataResponse({
        ...OFF,
        autoSendThankYou: true,
        autoSendThankYouSince: '2026-10-20T07:00:00.000Z',
      }),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    const thanks = await screen.findByRole('switch', { name: /thank customers when they pay/i });
    expect(thanks).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(thanks);

    await waitFor(() =>
      expect(screen.getByRole('switch', { name: /thank customers/i })).toHaveAttribute('aria-checked', 'true'),
    );
    expect(puts()[0]?.body).toEqual({ autoSendThankYou: true });
    expect(screen.getByText(/thank-you is on since/i)).toBeInTheDocument();
  });

  it('says what the thank-you does and leaves out', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/settings': dataResponse(OFF) });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    const section = within(await screen.findByRole('region', { name: 'Thank-you' }));
    expect(section.getByText(/payment is recorded on its own/i)).toBeInTheDocument();
    expect(section.getByText(/money taken with a sale is not thanked/i)).toBeInTheDocument();
    expect(section.getByText(/no phone number, or marked “don’t message”, are left alone/i)).toBeInTheDocument();
    expect(section.getByText(/a couple of minutes after the payment/i)).toBeInTheDocument();
    expect(section.getByText(/not sent within 48 hours of the payment is dropped/i)).toBeInTheDocument();
    expect(screen.getByText(/thank-yous are never sent to a customer marked “don’t message”/i)).toBeInTheDocument();
  });
});

const previewFor = (url: string): StubResponse => {
  const urdu = url.includes('language=URDU');
  return dataResponse([
    {
      group: 'reminder1',
      label: 'Reminder 1',
      text: urdu ? 'احمد بھائی، سلام\n— عمران، نعمت ٹریڈرز' : 'Ahmed bhai, salam\n— Imran, Naimat Traders',
    },
    { group: 'thanks', label: 'Thank-you', text: urdu ? 'شکریہ\n— عمران' : 'Shukriya\n— Imran' },
  ]);
};

/** A picture as the server sends it: base64 in the JSON envelope. The bytes are a JPEG's first few. */
const PICTURE = dataResponse({ filename: 'whatsapp-thanks-roman_urdu.jpg', contentType: 'image/jpeg', data: '/9j/4AAQSkZJRg==' });
const PICTURE_ROUTES = ['thanks', 'clear', 'reminder'].map((picture) => `GET /api/whatsapp/settings/pictures/${picture}`);
const pictures = (response: StubResponse = PICTURE) => Object.fromEntries(PICTURE_ROUTES.map((route) => [route, response]));

describe('AutomaticSendingCard — preview', () => {
  const previewCalls = () => stub?.calls.filter((call) => call.key === 'GET /api/whatsapp/settings/preview') ?? [];
  const pictureCalls = () => stub?.calls.filter((call) => PICTURE_ROUTES.includes(call.key)) ?? [];

  it('shows each message with its label, in the saved language, keeping the line break before the signature', async () => {
    stub = stubFetch({
      ...BASE,
      ...pictures(),
      'GET /api/whatsapp/settings': dataResponse(OFF),
      'GET /api/whatsapp/settings/preview': () => previewFor(stub?.calls.at(-1)?.url ?? ''),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    // Nothing is asked until the preview is opened.
    await screen.findByLabelText('Message language');
    expect(previewCalls()).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Preview messages' }));

    expect(await screen.findByText('Reminder 1')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Messages' })).getByText('Thank-you')).toBeInTheDocument();
    const text = screen.getByText(/Ahmed bhai, salam/);
    expect(text).toHaveClass('whitespace-pre-line');
    expect(text).toHaveAttribute('dir', 'ltr');
    expect(previewCalls()[0]?.url).toContain('language=ROMAN_URDU');
  });

  it('opens in the saved language, written right to left for Urdu, and flips without saving anything', async () => {
    stub = stubFetch({
      ...BASE,
      ...pictures(),
      'GET /api/whatsapp/settings': dataResponse({ ...OFF, messageLanguage: 'URDU' }),
      'GET /api/whatsapp/settings/preview': () => previewFor(stub?.calls.at(-1)?.url ?? ''),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: 'Preview messages' }));

    const urdu = await screen.findByText(/احمد بھائی/);
    expect(urdu).toHaveAttribute('dir', 'rtl');
    expect(previewCalls()[0]?.url).toContain('language=URDU');
    expect(screen.getByRole('button', { name: 'اردو (Urdu)', pressed: true })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Roman Urdu', pressed: false }));

    const roman = await screen.findByText(/Ahmed bhai, salam/);
    expect(roman).toHaveAttribute('dir', 'ltr');
    expect(previewCalls().at(-1)?.url).toContain('language=ROMAN_URDU');
    expect(puts()).toHaveLength(0);
    // The pictures follow the language too: the Urdu one first, then Roman Urdu's English one.
    expect(pictureCalls().some((call) => call.url.includes('language=URDU'))).toBe(true);
    await waitFor(() => expect(pictureCalls().at(-1)?.url).toContain('language=ROMAN_URDU'));
  });

  it('shows the three pictures, asked for as base64 in the preview language, and opens one at full size', async () => {
    stub = stubFetch({
      ...BASE,
      ...pictures(),
      'GET /api/whatsapp/settings': dataResponse(OFF),
      'GET /api/whatsapp/settings/preview': () => previewFor(stub?.calls.at(-1)?.url ?? ''),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: 'Preview messages' }));

    const thanks = await screen.findByRole('button', { name: 'Open the thank-you picture' });
    expect(screen.getByRole('button', { name: 'Open the account clear picture' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open the reminder picture' })).toBeInTheDocument();
    expect(thanks.querySelector('img')).toHaveAttribute('src', 'data:image/jpeg;base64,/9j/4AAQSkZJRg==');
    expect(screen.getByText(/go as these pictures, with the messages below as their captions/i)).toBeInTheDocument();

    expect(pictureCalls()).toHaveLength(3);
    for (const call of pictureCalls()) {
      expect(call.url).toContain('language=ROMAN_URDU');
      // Never as a raw image: a download manager would swallow it.
      expect(call.url).toContain('encoding=base64');
    }

    await userEvent.click(thanks);
    const dialog = await screen.findByRole('dialog', { name: 'Thank-you picture' });
    expect(within(dialog).getByRole('img', { name: 'Thank-you picture for the example customer' })).toBeInTheDocument();
  });

  it('still shows the pictures while they are switched off, and says the messages go without one', async () => {
    stub = stubFetch({
      ...BASE,
      ...pictures(),
      'GET /api/whatsapp/settings': dataResponse({ ...OFF, sendPictures: false }),
      'GET /api/whatsapp/settings/preview': () => previewFor(stub?.calls.at(-1)?.url ?? ''),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: 'Preview messages' }));

    expect(await screen.findByRole('button', { name: 'Open the reminder picture' })).toBeInTheDocument();
    expect(screen.getByText(/pictures are switched off, so thank-yous and reminders go as the messages below/i)).toBeInTheDocument();
    expect(screen.queryByText(/go as these pictures/i)).not.toBeInTheDocument();
  });

  it('says once, in place of the pictures, when the server cannot draw them, and that the messages go as text', async () => {
    stub = stubFetch({
      ...BASE,
      ...pictures(errorResponse(409, 'CONFLICT', 'Pictures need Microsoft Edge or Google Chrome on the computer that runs WhatsApp.')),
      'GET /api/whatsapp/settings': dataResponse(OFF),
      'GET /api/whatsapp/settings/preview': () => previewFor(stub?.calls.at(-1)?.url ?? ''),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: 'Preview messages' }));

    const notice = await screen.findByText(/pictures need microsoft edge or google chrome/i);
    expect(notice).toHaveTextContent(/until then, thank-yous and reminders go as text/i);
    expect(screen.getAllByText(/pictures need microsoft edge/i)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /open the .* picture/i })).not.toBeInTheDocument();
    // The messages themselves still preview.
    expect(await screen.findByText(/Ahmed bhai, salam/)).toBeInTheDocument();
  });
});
