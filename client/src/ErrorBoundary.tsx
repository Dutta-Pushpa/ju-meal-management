import { Component, type ErrorInfo, type ReactNode } from 'react';

/** If drawing the app fails, say so instead of leaving a blank window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('The page could not be shown.', error, info.componentStack);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="password-gate">
        <section className="card" role="alert">
          <h1>Something went wrong</h1>
          <p>This page could not be shown. Your orders and balance are not affected.</p>
          <button
            className="button button-primary"
            onClick={() => {
              // Back to the first page, in case the one that is open always fails.
              window.location.hash = '';
              window.location.reload();
            }}
          >
            Load the page again
          </button>
        </section>
      </main>
    );
  }
}
