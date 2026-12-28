'use client';

import './globals.css';

/** When not even the header can be made. It stands alone, so it leans on nothing that may be what broke. */
export default function GlobalError() {
  return (
    <html lang="en">
      <body className="grid min-h-dvh place-items-center p-6 text-center">
        <main className="flex flex-col items-center gap-3.5">
          <h1 className="text-[22px] leading-7 font-bold">The shop did not open.</h1>
          <p className="max-w-95 text-base leading-6 text-quiet">Your cart is safe on this device. Try again in a moment.</p>
          <button type="button" onClick={() => window.location.reload()} className="min-h-12 rounded-control bg-navy px-5 font-semibold text-white">
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
