import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ImageUp, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PictureImg } from '@/components/ui/picture-img';
import { uploadShopPicture } from './shop-design.api';

/** Matches the server, which decides. */
const MAX_BYTES = 4 * 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** One picture of a banner. It is sent as soon as it is chosen, and shown to customers once published. */
export function DesignPicture({
  label,
  size,
  value,
  error,
  onChange,
}: {
  label: string;
  /** The size that fits, such as "1600 x 520". */
  size: string;
  value: string | null;
  error?: string;
  onChange: (url: string | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: uploadShopPicture,
    onSuccess: ({ url }) => onChange(url),
    onError: (failure: Error) => setWrong(failure.message),
  });

  const choose = (file: File | undefined) => {
    if (inputRef.current) inputRef.current.value = '';
    setWrong(null);
    if (!file) return;
    if (!TYPES.includes(file.type)) return setWrong('Choose a PNG, JPEG or WebP picture.');
    if (file.size > MAX_BYTES) return setWrong('The picture must be smaller than 4 MB.');
    upload.mutate(file);
  };
  const message = wrong ?? (value ? undefined : error);

  return (
    <div role="group" aria-label={label} className="grid content-start gap-3 rounded-control border border-dashed border-input p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-body-sm">
          <p className="font-semibold text-ink">{label}</p>
          <p className="text-ink-muted">{size}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" loading={upload.isPending} onClick={() => inputRef.current?.click()}>
            <ImageUp aria-hidden className="h-4 w-4" />
            {value ? 'Replace' : 'Choose picture'}
          </Button>
          {value && (
            <Button variant="ghost" aria-label={`Remove ${label.toLowerCase()}`} disabled={upload.isPending} onClick={() => onChange(null)}>
              <Trash2 aria-hidden className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
      {value && <PictureImg src={value} alt="" className="max-h-28 max-w-full justify-self-start rounded-md object-contain" />}
      {message && (
        <p role="alert" className="text-caption font-medium text-danger">
          {message}
        </p>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        data-testid={label}
        onChange={(event) => choose(event.target.files?.[0])}
      />
    </div>
  );
}
