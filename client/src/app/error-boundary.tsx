import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { Button } from '@/components/ui/button';

interface State {
  error: Error | null;
}

/**
 * Last-resort boundary for render-time crashes.
 *
 * Query and mutation failures are handled locally by each screen; this catches
 * the bugs those paths cannot — a component throwing while rendering — so the
 * user sees a recoverable message instead of a blank page.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // No telemetry service in the MVP; the browser console is the record.
    console.error('Unhandled rendering error', error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;

    return (
      <main className="grid grid-cols-1 min-h-screen place-items-center bg-background p-6">
        <div className="max-w-md text-center" role="alert">
          <h1 className="text-xl font-semibold tracking-tight">Something went wrong</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            The page could not be displayed. Reloading usually resolves it. If it keeps happening, tell your
            administrator what you were doing at the time.
          </p>
          <Button className="mt-5" onClick={() => window.location.reload()}>
            Reload the page
          </Button>
        </div>
      </main>
    );
  }
}
