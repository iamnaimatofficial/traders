import { useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { ApiError } from '@/lib/api';
import {
  MESSAGE_LANGUAGE_LABELS,
  PREVIEW_PICTURES,
  fetchMessagePicture,
  fetchMessagePreview,
  messagePictureQueryKey,
  messagePreviewQueryKey,
} from './whatsapp.api';
import type { MessageLanguage } from './whatsapp.api';

/**
 * Every message a customer can receive, filled in with an example customer, so the
 * shop can read what it is about to send before it switches anything on.
 *
 * Opens in the saved language, and can be flipped to the other without saving
 * anything: choosing what to send and reading what the other would look like are
 * different things. The text is the server's, shown as it is — the newline before
 * the signature is part of the message.
 *
 * The pictures that thank-yous and reminders go as come first, in the same language,
 * shown even while they are switched off, so the shop can see what switching on means.
 */
export function MessagePreview({ savedLanguage, sendPictures }: { savedLanguage: MessageLanguage; sendPictures: boolean }) {
  const [open, setOpen] = useState(false);
  // Until the reader picks one, the preview follows the saved language.
  const [chosen, setChosen] = useState<MessageLanguage | null>(null);
  const language = chosen ?? savedLanguage;

  return (
    <div className="grid gap-3">
      <div>
        <Button type="button" variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? 'Hide preview' : 'Preview messages'}
        </Button>
      </div>

      {open && <PreviewList language={language} onLanguage={setChosen} sendPictures={sendPictures} />}
    </div>
  );
}

function PreviewList({
  language,
  onLanguage,
  sendPictures,
}: {
  language: MessageLanguage;
  onLanguage: (next: MessageLanguage) => void;
  sendPictures: boolean;
}) {
  const preview = useQuery({
    queryKey: messagePreviewQueryKey(language),
    queryFn: ({ signal }) => fetchMessagePreview(language, signal),
  });

  return (
    <div className="grid gap-3 rounded-md border border-border p-3">
      <div role="group" aria-label="Preview language" className="flex flex-wrap gap-2">
        {(Object.keys(MESSAGE_LANGUAGE_LABELS) as MessageLanguage[]).map((option) => (
          <Button
            key={option}
            type="button"
            size="sm"
            variant={option === language ? 'primary' : 'secondary'}
            aria-pressed={option === language}
            onClick={() => onLanguage(option)}
          >
            {MESSAGE_LANGUAGE_LABELS[option]}
          </Button>
        ))}
      </div>

      <PicturePreviews language={language} sending={sendPictures} />

      {preview.isPending ? (
        <LoadingState label="Loading preview…" className="min-h-24" />
      ) : preview.isError ? (
        <ErrorState
          title="Could not load the preview"
          message={preview.error.message}
          onRetry={() => void preview.refetch()}
          className="min-h-24"
        />
      ) : (
        <ul aria-label="Messages" className="grid gap-3">
          {preview.data.map((item) => (
            <li key={item.label} className="grid gap-1">
              <p className="text-xs font-semibold text-muted-foreground">{item.label}</p>
              <p
                dir={language === 'URDU' ? 'rtl' : 'ltr'}
                lang={language === 'URDU' ? 'ur' : undefined}
                className="whitespace-pre-line rounded-md bg-muted/40 px-3 py-2 text-sm"
              >
                {item.text}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Drawn on the server each time, from the shop's name and logo, which rarely change while this is open. */
const PICTURE_STALE_MS = 5 * 60_000;

/**
 * The pictures thank-yous and reminders go as, drawn by the server for the example
 * customer with the shop's own logo. Pressing one opens it at full size.
 *
 * When the server cannot draw pictures, that is said once in place of three empty
 * frames, with what happens instead: the messages still go, as text. `sending` is the
 * shop's switch: off, the pictures still show, and the caption says they are not sent.
 */
function PicturePreviews({ language, sending }: { language: MessageLanguage; sending: boolean }) {
  const pictures = useQueries({
    queries: PREVIEW_PICTURES.map(({ picture }) => ({
      queryKey: messagePictureQueryKey(picture, language),
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchMessagePicture(picture, language, signal),
      staleTime: PICTURE_STALE_MS,
    })),
  });
  const [opened, setOpened] = useState<number | null>(null);

  const failure = pictures.find((query) => query.isError)?.error;
  if (failure) {
    // A 409 is this server unable to draw pictures at all; anything else is worth another try.
    if (failure instanceof ApiError && failure.status === 409) {
      return (
        <Callout tone="info" role="status">
          {failure.message} Until then, thank-yous and reminders go as text.
        </Callout>
      );
    }
    return (
      <ErrorState
        title="Could not load the pictures"
        message={failure.message}
        onRetry={() => pictures.forEach((query) => query.isError && void query.refetch())}
        className="min-h-24"
      />
    );
  }

  const enlarged = opened === null ? null : { ...PREVIEW_PICTURES[opened], src: pictures[opened]?.data };

  return (
    <figure className="grid gap-2">
      <ul aria-label="Pictures" className="grid grid-cols-3 gap-2 sm:gap-3">
        {PREVIEW_PICTURES.map(({ picture, label }, index) => {
          const src = pictures[index]?.data;
          return (
            <li key={picture} className="grid content-start gap-1.5">
              {src ? (
                <button
                  type="button"
                  onClick={() => setOpened(index)}
                  aria-label={`Open the ${label.toLowerCase()} picture`}
                  className="overflow-hidden rounded-md border border-border bg-white shadow-sm hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  <img src={src} alt="" className="block aspect-[4/5] w-full object-cover" />
                </button>
              ) : (
                <Skeleton className="aspect-[4/5] w-full" />
              )}
              <span className="text-xs text-muted-foreground">{label}</span>
            </li>
          );
        })}
      </ul>
      <figcaption className="text-xs text-muted-foreground">
        {sending
          ? 'Thank-yous and reminders go as these pictures, with the messages below as their captions.'
          : 'Pictures are switched off, so thank-yous and reminders go as the messages below, without a picture.'}
      </figcaption>

      <Dialog
        open={Boolean(enlarged?.src)}
        onClose={() => setOpened(null)}
        title={`${enlarged?.label ?? 'Picture'} picture`}
        description="As the example customer would receive it, with your logo."
        size="sm"
      >
        {enlarged?.src && (
          <img
            src={enlarged.src}
            alt={`${enlarged.label} picture for the example customer`}
            className="block w-full rounded-md border border-border"
          />
        )}
      </Dialog>
    </figure>
  );
}
