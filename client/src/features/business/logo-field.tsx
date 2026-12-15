import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ImageUp, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PictureImg } from '@/components/ui/picture-img';
import { FormAlert, SettingRow } from '@/components/ui/field';
import { businessQueryKey, removeBusinessLogo, uploadBusinessLogo } from './business.api';
import type { BusinessSettings } from './business.api';
import { SUPPLIED_LOGO } from './supplied-logo';

const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/**
 * The logo, as one row of the Business details form.
 *
 * Uploaded on its own rather than with the form's Save: the file goes to its own
 * endpoint the moment it is chosen. It is checked in the browser for immediate
 * feedback and again on the server, which is what decides whether it is stored.
 */
export function LogoField({ settings }: { settings: BusinessSettings }) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const onSettled = (updated: BusinessSettings) => {
    queryClient.setQueryData(businessQueryKey, updated);
    if (inputRef.current) inputRef.current.value = '';
  };

  const upload = useMutation({
    mutationFn: uploadBusinessLogo,
    onSuccess: onSettled,
    onError: (uploadError: Error) => setError(uploadError.message),
  });

  const remove = useMutation({
    mutationFn: removeBusinessLogo,
    onSuccess: onSettled,
    onError: (removeError: Error) => setError(removeError.message),
  });

  const busy = upload.isPending || remove.isPending;

  const handleFile = (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) {
      setError('Choose a PNG, JPEG or WebP image.');
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      setError('The logo must be smaller than 2 MB.');
      return;
    }
    upload.mutate(file);
  };

  return (
    <SettingRow
      title="Logo"
      description={settings.uploadsEnabled ? 'PNG, JPEG or WebP, up to 2 MB.' : 'Printed on invoices and challans.'}
    >
      <div className="flex flex-wrap items-center gap-4">
        {/* Always what will actually print: the uploaded logo when there is one,
            and otherwise the logo that ships with the system — which is what the
            document renderer falls back to. On white, as it prints. */}
        <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-control border border-line bg-paper p-1">
          <PictureImg
            src={settings.logoPath ?? SUPPLIED_LOGO}
            alt={`${settings.name} logo`}
            className="max-h-full max-w-full object-contain"
            onError={(event) => {
              // The stored logo is gone from the server: show the shipped one instead.
              if (event.currentTarget.src !== new URL(SUPPLIED_LOGO, window.location.href).href) {
                event.currentTarget.src = SUPPLIED_LOGO;
              }
            }}
          />
        </span>

        <div className="min-w-0 flex-1">
          <p className="text-body-sm font-semibold text-ink">
            {settings.logoPath ? 'Your logo' : 'The logo supplied with the system'}
          </p>
          {/* Without file storage the control is withdrawn rather than disabled:
              an explanation with no button answers the question a disabled
              button raises. Invoices still carry the supplied logo. */}
          <p className="text-caption text-ink-muted">
            {!settings.uploadsEnabled
              ? 'This deployment does not store uploaded files, so the logo cannot be changed here. Invoices and challans print the logo supplied with the system.'
              : settings.logoPath
                ? 'Printed on every invoice.'
                : 'Upload your own to replace it.'}
          </p>
        </div>

        {settings.uploadsEnabled && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              loading={upload.isPending}
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              <ImageUp aria-hidden className="h-4 w-4" />
              {settings.logoPath ? 'Replace logo' : 'Upload logo'}
            </Button>
            {settings.logoPath && (
              <Button variant="ghost" size="sm" loading={remove.isPending} disabled={busy} onClick={() => remove.mutate()}>
                <Trash2 aria-hidden className="h-4 w-4" />
                Remove
              </Button>
            )}
          </div>
        )}
      </div>

      {settings.uploadsEnabled && (
        <input
          ref={inputRef}
          type="file"
          accept={LOGO_TYPES.join(',')}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => handleFile(event.target.files?.[0])}
        />
      )}

      {error && <FormAlert>{error}</FormAlert>}
    </SettingRow>
  );
}
