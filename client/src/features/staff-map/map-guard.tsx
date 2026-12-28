import { Component } from 'react';
import type { ReactNode } from 'react';

/** The map's files are fetched only when a map is shown. When they cannot be, the rest of the screen must stay. */
export class MapGuard extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onFail();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}
