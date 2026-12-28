import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ImageUp, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormAlert } from '@/components/ui/field';
import { sessionQueryKey } from '@/features/auth/auth.api';
import type { AuthenticatedUser } from '@/features/auth/auth.api';
import { removeOwnPicture, uploadOwnPicture } from './profile.api';

const MAX_BYTES = 3 * 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/**
 * Add, change or remove your own picture. Sent the moment it is chosen; checked here
 * for immediate feedback and again on the server, which decides whether it is stored.
 */
export function PictureButtons({ hasPicture }: { hasPicture: boolean }) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  // The session is what the sidebar and this page draw your picture from.
  const onSuccess = (user: AuthenticatedUser) => queryClient.setQueryData(sessionQueryKey, user);
  const onError = (failure: Error) => setError(failure.message);

  const upload = useMutation({ mutationFn: uploadOwnPicture, onSuccess, onError });
  const remove = useMutation({ mutationFn: removeOwnPicture, onSuccess, onError });
  const busy = upload.isPending || remove.isPending;

  const handleFile = (file: File | undefined) => {
    setError(null);
    // Cleared so that choosing the same file again is noticed.
    if (inputRef.current) inputRef.current.value = '';
    if (!file) return;
    if (!TYPES.includes(file.type)) return setError('Choose a PNG, JPEG or WebP image.');
    if (file.size > MAX_BYTES) return setError('The picture must be smaller than 3 MB.');
    upload.mutate(file);
  };

  return (
    <div className="grid justify-items-start gap-2 sm:justify-items-end">
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" loading={upload.isPending} disabled={busy} onClick={() => inputRef.current?.click()}>
          <ImageUp aria-hidden className="h-4 w-4" />
          {hasPicture ? 'Change picture' : 'Add picture'}
        </Button>
        {hasPicture && (
          <Button
            variant="ghost"
            size="sm"
            loading={remove.isPending}
            disabled={busy}
            onClick={() => {
              setError(null);
              remove.mutate();
            }}
          >
            <Trash2 aria-hidden className="h-4 w-4" />
            Remove
          </Button>
        )}
      </div>
      <p className="text-caption text-ink-muted">PNG, JPEG or WebP, up to 3 MB.</p>
      <input
        ref={inputRef}
        type="file"
        accept={TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => handleFile(event.target.files?.[0])}
      />
      {error && <FormAlert>{error}</FormAlert>}
    </div>
  );
}
