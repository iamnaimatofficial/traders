import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Link2,
  ListChecks,
  LoaderCircle,
  MessageCircle,
  QrCode,
  RotateCw,
  SlidersHorizontal,
  Smartphone,
  Unlink,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardBody, CardHeader } from '@/components/ui/card';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { FormAlert } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { Tabs } from '@/components/ui/tabs';
import type { TabItem } from '@/components/ui/tabs';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { AutomaticSendingCard, MessageWordingCard } from './automatic-sending-card';
import { MessageLog } from './message-log';
import { SendMessageCard } from './send-message-card';
import { useWhatsAppStatus } from './use-whatsapp-status';
import {
  disconnectWhatsApp,
  reconnectWhatsAppNow,
  relinkWhatsApp,
  startWhatsAppLink,
  whatsAppStatusQueryKey,
} from './whatsapp.api';
import type { WhatsAppState, WhatsAppStatus } from './whatsapp.api';

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'accent';

const LABELS: Record<WhatsAppState, { label: string; tone: Tone }> = {
  DISABLED: { label: 'Off', tone: 'neutral' },
  STANDBY: { label: 'Waiting', tone: 'warning' },
  NOT_LINKED: { label: 'Not linked', tone: 'neutral' },
  WAITING_FOR_SCAN: { label: 'Waiting for scan', tone: 'accent' },
  CONNECTING: { label: 'Connecting', tone: 'accent' },
  CONNECTED: { label: 'Connected', tone: 'success' },
  RECONNECTING: { label: 'Reconnecting', tone: 'warning' },
  LOGGED_OUT: { label: 'Unlinked', tone: 'danger' },
  REPLACED: { label: 'Taken over', tone: 'danger' },
  REJECTED: { label: 'Refused', tone: 'danger' },
  ERROR: { label: 'Problem', tone: 'danger' },
};

/** States from which pressing Link starts a fresh pairing. */
const CAN_LINK: ReadonlySet<WhatsAppState> = new Set(['NOT_LINKED', 'LOGGED_OUT', 'ERROR']);

/**
 * States in which the saved login can be tried again at once. A takeover and a refusal are
 * never retried on their own, so without this the page would sit on them for good.
 */
const CAN_RETRY: ReadonlySet<WhatsAppState> = new Set(['RECONNECTING', 'REPLACED', 'REJECTED']);

type Section = 'messages' | 'settings';

const SECTIONS: Record<Section, TabItem<Section>> = {
  messages: { id: 'messages', label: 'Messages', icon: ListChecks },
  settings: { id: 'settings', label: 'Settings', icon: SlidersHorizontal },
};

/**
 * Settings → WhatsApp: the linked number, then two tabs.
 *
 * One account, linked once by scanning a QR code from the phone that holds it
 * (WhatsApp → Linked devices → Link a device). Whether it is connected, why it
 * dropped and when it will retry are the server's to report and this page's only to
 * show, at the top, whichever tab is open: nothing goes while it is down.
 *
 * Messages is the day's work: send one by hand, and the log of everything sent and
 * what became of it. Settings is decided once: what goes out on its own, and how it
 * reads. Each tab is there only for those allowed it, and the open one is kept in the
 * address (`?tab=settings`), so a reload or a shared link opens the same view.
 */
export function WhatsAppPanel() {
  const status = useWhatsAppStatus();
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  // Linking the number and messaging with it are separate permissions.
  const canSend = can(PERMISSIONS.WHATSAPP_SEND);
  const canManage = can(PERMISSIONS.WHATSAPP_MANAGE);

  const sections = [...(canSend ? [SECTIONS.messages] : []), ...(canManage ? [SECTIONS.settings] : [])];
  const first = sections[0]?.id;
  const section = sections.find((item) => item.id === params.get('tab'))?.id ?? first;

  // A tab is a view of this page, not a page of its own: the address is swapped in place,
  // so Back leaves WhatsApp instead of stepping through every tab clicked.
  const show = (next: Section) => {
    const search = new URLSearchParams(params);
    if (next === first) search.delete('tab');
    else search.set('tab', next);
    setParams(search, { replace: true });
  };

  if (status.isPending) return <LoadingState label="Checking WhatsApp…" />;
  if (status.isError) {
    return (
      <ErrorState
        title="Could not check WhatsApp"
        message={status.error.message}
        onRetry={() => void status.refetch()}
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6">
      <Connection status={status.data} canManage={canManage} />
      {section &&
        (sections.length > 1 ? (
          <Tabs label="WhatsApp sections" tabs={sections} value={section} onChange={show} idPrefix="whatsapp-tab">
            <SectionContent section={section} />
          </Tabs>
        ) : (
          <SectionContent section={section} />
        ))}
    </div>
  );
}

function SectionContent({ section }: { section: Section }) {
  if (section === 'messages') {
    return (
      <div className="grid grid-cols-1 gap-6">
        <SendMessageCard />
        <MessageLog />
      </div>
    );
  }
  // Side by side where there is room for both; one above the other on a phone.
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2 xl:items-start">
      <AutomaticSendingCard />
      <MessageWordingCard />
    </div>
  );
}

/** The line beside the spinner: what is in motion, and which try it is once it keeps failing. */
function progressText(status: WhatsAppStatus): string {
  if (status.state === 'STANDBY') return 'Waiting for the other copy to let go of the connection…';
  const attempt = status.attempts ? ` (attempt ${status.attempts})` : '';
  if (status.retryInSeconds) {
    const wait = status.retryInSeconds === 1 ? '1 second' : `${status.retryInSeconds} seconds`;
    return `Trying again in ${wait}${attempt}…`;
  }
  return `Connecting to WhatsApp${attempt}…`;
}

/**
 * The linked number and what can be done about it.
 *
 * Every button here is refused by the server to anyone without the manage permission, so
 * someone who may only send sees the state and nothing to press.
 */
function Connection({ status, canManage }: { status: WhatsAppStatus; canManage: boolean }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [relinking, setRelinking] = useState(false);
  const badge = LABELS[status.state];

  const link = useMutation({
    mutationFn: startWhatsAppLink,
    onMutate: () => setError(null),
    onSuccess: (next) => queryClient.setQueryData(whatsAppStatusQueryKey, next),
    onError: (failure: Error) => setError(failure.message),
  });

  const retry = useMutation({
    mutationFn: reconnectWhatsAppNow,
    onMutate: () => setError(null),
    onSuccess: (next) => queryClient.setQueryData(whatsAppStatusQueryKey, next),
    onError: (failure: Error) => setError(failure.message),
  });

  const canRetry = CAN_RETRY.has(status.state);
  // A retry under way is still the saved login failing, so the way out stays in view through it.
  const canRelink = canRetry || (status.state === 'CONNECTING' && (status.attempts ?? 0) > 0);

  return (
    <>
      <Card>
        <CardHeader
          icon={MessageCircle}
          tint="amber"
          title="WhatsApp"
          description="Messages to customers are sent from one linked WhatsApp number. This server only sends — it never reads or stores chats."
          actions={<Badge tone={badge.tone}>{badge.label}</Badge>}
        />
        <CardBody className="grid grid-cols-1 gap-5">
          {status.state === 'CONNECTED' && (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-success-surface text-success">
                  <MessageCircle aria-hidden className="h-5 w-5" />
                </span>
                <div>
                  <p className="font-semibold tabular-nums">{status.phone ?? 'Linked number'}</p>
                  <p className="text-sm text-muted-foreground">
                    {status.connectedAt ? `Connected since ${formatDateTime(status.connectedAt)}` : 'Connected'}
                  </p>
                </div>
              </div>
              {canManage && (
                <Button variant="secondary" onClick={() => setConfirming(true)}>
                  <Unlink aria-hidden className="h-4 w-4" /> Disconnect
                </Button>
              )}
            </div>
          )}

          {status.state === 'WAITING_FOR_SCAN' && <ScanInstructions qr={status.qr} />}

          {(status.state === 'CONNECTING' || status.state === 'RECONNECTING' || status.state === 'STANDBY') && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" />
              {progressText(status)}
            </p>
          )}

          {status.message && status.state !== 'WAITING_FOR_SCAN' && (
            <Callout
              tone={status.state === 'CONNECTED' || status.state === 'NOT_LINKED' ? 'info' : 'warning'}
              size="md"
              role="status"
            >
              {status.message}
            </Callout>
          )}

          {status.state === 'NOT_LINKED' && !status.message && (
            <p className="text-sm text-muted-foreground">
              No WhatsApp number is linked yet. Linking takes about a minute and needs the phone that holds the number.
            </p>
          )}

          {error && <FormAlert>{error}</FormAlert>}

          {canManage && CAN_LINK.has(status.state) && (
            <div>
              <Button loading={link.isPending} onClick={() => link.mutate()}>
                <Link2 aria-hidden className="h-4 w-4" />
                {link.isPending ? 'Starting…' : status.state === 'NOT_LINKED' ? 'Link WhatsApp' : 'Link again'}
              </Button>
            </div>
          )}

          {canManage && canRelink && (
            <div className="flex flex-wrap gap-3">
              {canRetry && (
                <Button loading={retry.isPending} onClick={() => retry.mutate()}>
                  <RotateCw aria-hidden className="h-4 w-4" />
                  {retry.isPending ? 'Reconnecting…' : 'Reconnect now'}
                </Button>
              )}
              <Button variant="secondary" disabled={retry.isPending} onClick={() => setRelinking(true)}>
                <QrCode aria-hidden className="h-4 w-4" /> Unlink and link again
              </Button>
            </div>
          )}
        </CardBody>
      </Card>

      <DisconnectDialog open={confirming} onClose={() => setConfirming(false)} />
      <RelinkDialog open={relinking} onClose={() => setRelinking(false)} />
    </>
  );
}

function ScanInstructions({ qr }: { qr: string | null }) {
  return (
    <div className="grid grid-cols-1 items-center gap-6 sm:grid-cols-[auto_1fr]">
      <div className="mx-auto grid h-72 w-72 max-w-full place-items-center rounded-lg border border-border bg-white p-1">
        {qr ? (
          <img src={qr} alt="WhatsApp QR code to scan" className="h-full w-full" />
        ) : (
          <p role="status" className="flex items-center gap-2 text-sm text-slate-600">
            <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" /> Getting a code…
          </p>
        )}
      </div>
      <div>
        <p className="flex items-center gap-2 font-semibold">
          <Smartphone aria-hidden className="h-4 w-4" /> Scan this with the shop’s phone
        </p>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
          <li>Open WhatsApp on the phone.</li>
          <li>Go to Settings, then Linked devices.</li>
          <li>Tap Link a device and point the camera at this code.</li>
        </ol>
        <p className="mt-3 text-sm text-muted-foreground">The code refreshes by itself every few seconds.</p>
      </div>
    </div>
  );
}

function DisconnectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: disconnectWhatsApp,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: whatsAppStatusQueryKey });
      onClose();
    },
    onError: (failure: Error) => setError(failure.message),
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title="Disconnect WhatsApp?"
      description="The number is unlinked from this system and no messages can be sent until it is linked again."
    >
      <div className="grid grid-cols-1 gap-4 p-5">
        <p className="text-sm text-muted-foreground">
          Customers keep every message already sent. You can link the same number, or a different one, whenever you like.
        </p>
        {error && <FormAlert>{error}</FormAlert>}
      </div>
      <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Stay connected
        </Button>
        <Button variant="destructive" loading={mutation.isPending} onClick={() => mutation.mutate()}>
          {mutation.isPending ? 'Disconnecting…' : 'Disconnect'}
        </Button>
      </div>
    </Dialog>
  );
}

/**
 * Confirms forgetting the saved login and starting a new link: the way out of a connection
 * that keeps failing.
 *
 * A login that cannot connect cannot log itself out either, so its entry usually stays on the
 * phone, and a phone holds only a few linked devices. Hence the step to remove it.
 */
function RelinkDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  // Cancelling and coming back later should not show the last attempt's failure.
  const close = () => {
    setError(null);
    onClose();
  };

  const mutation = useMutation({
    mutationFn: relinkWhatsApp,
    onMutate: () => setError(null),
    onSuccess: (next) => {
      queryClient.setQueryData(whatsAppStatusQueryKey, next);
      close();
    },
    onError: (failure: Error) => setError(failure.message),
  });

  return (
    <Dialog
      open={open}
      onClose={close}
      size="sm"
      title="Unlink and link again?"
      description="The saved login is removed from this system and a new QR code appears here. Nothing is sent until the shop’s phone scans it."
    >
      <div className="grid grid-cols-1 gap-4 p-5">
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
          <li>Open WhatsApp on the shop’s phone and go to Linked devices.</li>
          <li>Log out the old entry for this system, if it is still listed.</li>
          <li>Tap Link a device and scan the code that appears here.</li>
        </ol>
        <p className="text-sm text-muted-foreground">
          Messages already waiting stay in the queue and go out once it is linked again.
        </p>
        {error && <FormAlert>{error}</FormAlert>}
      </div>
      <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
        <Button variant="secondary" onClick={close} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button loading={mutation.isPending} onClick={() => mutation.mutate()}>
          {mutation.isPending ? 'Unlinking…' : 'Unlink and link again'}
        </Button>
      </div>
    </Dialog>
  );
}
