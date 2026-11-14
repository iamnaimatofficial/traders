import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { RecoverySettingsPanel } from './recovery-settings-panel';
import type { RecoverySettings } from './recovery-settings.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const settings = (overrides: Partial<RecoverySettings> = {}): RecoverySettings => ({
  agreedDays: 7,
  reminder2Day: 15,
  repeatEveryDays: 4,
  maxReminders: 6,
  warningDay: 21,
  updatedAt: '2026-10-01T09:00:00.000Z',
  updatedByName: 'Owner',
  ...overrides,
});

const put = () => stub?.calls.find((call) => call.key === 'PUT /api/recovery-settings');

const type = async (label: string, value: string) => {
  const input = await screen.findByLabelText(label);
  await userEvent.clear(input);
  if (value) await userEvent.type(input, value);
};

describe('RecoverySettingsPanel', () => {
  it('shows the five numbers from the server, and who last changed them', async () => {
    stub = stubFetch({ 'GET /api/recovery-settings': dataResponse(settings()) });
    renderWithProviders(<RecoverySettingsPanel />, { withSession: false });

    expect(await screen.findByLabelText('Agreed payment days')).toHaveValue(7);
    expect(screen.getByLabelText('Reminder 2 on day')).toHaveValue(15);
    expect(screen.getByLabelText('Then remind every (days)')).toHaveValue(4);
    expect(screen.getByLabelText('Most reminders')).toHaveValue(6);
    expect(screen.getByLabelText('Warning from day')).toHaveValue(21);
    expect(screen.getByText(/last updated .* by owner/i)).toBeInTheDocument();
  });

  it('edits the five numbers and sends them as numbers', async () => {
    stub = stubFetch({
      'GET /api/recovery-settings': dataResponse(settings()),
      'PUT /api/recovery-settings': dataResponse(
        settings({ agreedDays: 10, reminder2Day: 20, repeatEveryDays: 5, maxReminders: 8, warningDay: 30 }),
      ),
    });
    renderWithProviders(<RecoverySettingsPanel />, { withSession: false });

    await type('Agreed payment days', '10');
    await type('Reminder 2 on day', '20');
    await type('Then remind every (days)', '5');
    await type('Most reminders', '8');
    await type('Warning from day', '30');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() =>
      expect(put()?.body).toEqual({ agreedDays: 10, reminder2Day: 20, repeatEveryDays: 5, maxReminders: 8, warningDay: 30 }),
    );
    expect(await screen.findByText(/settings saved/i)).toBeInTheDocument();
  });

  it('refuses a number out of range in the browser, with the server wording', async () => {
    stub = stubFetch({ 'GET /api/recovery-settings': dataResponse(settings()) });
    renderWithProviders(<RecoverySettingsPanel />, { withSession: false });

    await type('Agreed payment days', '0');
    await type('Most reminders', '25');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText('Choose between 1 and 60 days.')).toBeInTheDocument();
    expect(screen.getByText('Choose between 2 and 20 reminders.')).toBeInTheDocument();
    expect(put()).toBeUndefined();
  });

  it('refuses a Reminder 2 that comes too soon after the agreed days', async () => {
    stub = stubFetch({ 'GET /api/recovery-settings': dataResponse(settings()) });
    renderWithProviders(<RecoverySettingsPanel />, { withSession: false });

    await type('Agreed payment days', '25');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(
      await screen.findByText('Reminder 2 must come at least two days after the agreed days, and by day 90.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Warning must come after the agreed days, and by day 120.')).toBeInTheDocument();
    expect(put()).toBeUndefined();
  });

  it('shows the field errors the server sends back against their fields', async () => {
    const copy = 'Warning must come after the agreed days, and by day 120.';
    stub = stubFetch({
      'GET /api/recovery-settings': dataResponse(settings()),
      'PUT /api/recovery-settings': errorResponse(422, 'UNPROCESSABLE_ENTITY', 'Please correct the highlighted fields.', {
        warningDay: [copy],
      }),
    });
    renderWithProviders(<RecoverySettingsPanel />, { withSession: false });

    await type('Warning from day', '22');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText(copy)).toBeInTheDocument();
    expect(screen.getByLabelText('Warning from day')).toHaveAttribute('aria-invalid', 'true');
    // Every message landed on a field, so there is no banner repeating it.
    expect(screen.queryByText('Please correct the highlighted fields.')).not.toBeInTheDocument();
  });

  it('shows the reminder days the numbers produce, and follows an edit', async () => {
    stub = stubFetch({ 'GET /api/recovery-settings': dataResponse(settings()) });
    renderWithProviders(<RecoverySettingsPanel />, { withSession: false });

    expect(await screen.findByText('Reminders go on days 8, 15, 19, 23, 27 and 31.')).toBeInTheDocument();

    await type('Most reminders', '3');
    expect(screen.getByText('Reminders go on days 8, 15 and 19.')).toBeInTheDocument();

    await type('Agreed payment days', '10');
    await type('Reminder 2 on day', '20');
    expect(screen.getByText('Reminders go on days 11, 20 and 24.')).toBeInTheDocument();
  });

  it('says nothing about the days while the numbers do not make a ladder', async () => {
    stub = stubFetch({ 'GET /api/recovery-settings': dataResponse(settings()) });
    renderWithProviders(<RecoverySettingsPanel />, { withSession: false });

    await screen.findByText(/reminders go on days/i);
    await type('Most reminders', '');
    expect(screen.queryByText(/reminders go on days/i)).not.toBeInTheDocument();
  });

  it('offers a retry when the settings cannot be loaded', async () => {
    stub = stubFetch({ 'GET /api/recovery-settings': errorResponse(500, 'INTERNAL_ERROR', 'Something broke.') });
    renderWithProviders(<RecoverySettingsPanel />, { withSession: false });

    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke.');
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
