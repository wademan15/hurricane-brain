import { Component, type ReactNode } from 'react';

/**
 * Catches a render error anywhere below it so one broken screen never blanks the whole app.
 * Navigating (any hash change) clears the error and tries again.
 */
export class ScreenBoundary extends Component<{ children: ReactNode }, { error: Error | null; hash: string }> {
  state = { error: null as Error | null, hash: typeof window === 'undefined' ? '' : window.location.hash };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidMount() {
    window.addEventListener('hashchange', this.onHash);
  }

  componentWillUnmount() {
    window.removeEventListener('hashchange', this.onHash);
  }

  componentDidCatch(error: Error) {
    console.error('screen error', error);
  }

  private onHash = () => {
    if (this.state.error) this.setState({ error: null, hash: window.location.hash });
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="app-main" style={{ height: '100%' }}>
        <div className="app-main-inner">
          <h1>Let's take another path</h1>
          <p className="dim">This screen could not open. Your sessions and settings are safe.</p>
          <p>
            <a className="btn" href="#/home">Go home</a>
          </p>
        </div>
      </div>
    );
  }
}
