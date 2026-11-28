import { Component, type ReactNode } from 'react';

/**
 * Catches a render error in one screen so the rest of the app (navigation, a running session,
 * the sound) keeps going. Reset by changing `resetKey` (the route), so moving to another screen
 * always recovers.
 */
export class ScreenBoundary extends Component<{ resetKey: string; onHome: () => void; children: ReactNode }, { failed: boolean; key: string }> {
  state = { failed: false, key: this.props.resetKey };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: { resetKey: string }, state: { failed: boolean; key: string }) {
    return props.resetKey !== state.key ? { failed: false, key: props.resetKey } : null;
  }

  componentDidCatch(error: unknown) {
    console.error('Screen failed to draw:', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="stack" role="alert" data-testid="screen-failed">
        <h1>This screen could not open</h1>
        <p className="dim">Your data is safe. Anything running keeps running.</p>
        <div className="row">
          <button type="button" className="btn primary" onClick={this.props.onHome}>Go to Home</button>
        </div>
      </div>
    );
  }
}
