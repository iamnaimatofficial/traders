import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { MESSAGE_LANGUAGE_LABELS, fetchMessagePreview, messagePreviewQueryKey } from './whatsapp.api';
import type { MessageLanguage } from './whatsapp.api';

/**
 * Every message a customer can receive, filled in with an example customer, so the
 * shop can read what it is about to send before it switches anything on.
 *
 * Opens in the saved language, and can be flipped to the other without saving
 * anything: choosing what to send and reading what the other would look like are
 * different things. The text is the server's, shown as it is — the newline before
 * the signature is part of the message.
 */
export function MessagePreview({ savedLanguage }: { savedLanguage: MessageLanguage }) {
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

      {open && <PreviewList language={language} onLanguage={setChosen} />}
    </div>
  );
}

function PreviewList({ language, onLanguage }: { language: MessageLanguage; onLanguage: (next: MessageLanguage) => void }) {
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
        <ul className="grid gap-3">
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
