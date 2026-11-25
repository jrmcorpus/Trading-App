import React from "react";

interface Props {
  name: string;
  children: React.ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Isolates a panel so a render error shows an inline message instead of
 * blanking the whole app. Server-side work (bridges, headless trader) is
 * unaffected by a panel crash.
 */
class PanelErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error(`[${this.props.name}] panel crashed`, error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="rounded-xl border border-rose-700 bg-rose-950/40 p-5 text-sm text-rose-100">
        <div className="font-semibold">{this.props.name} stopped because of an error.</div>
        <div className="mt-1 font-mono text-xs text-rose-300 break-words">{error.message}</div>
        <div className="mt-2 text-rose-200">
          Other tabs keep working. Bridge-side jobs such as the headless trader are not affected.
        </div>
        <button
          type="button"
          className="mt-3 rounded-md bg-rose-700 px-3 py-1.5 text-white hover:bg-rose-600"
          onClick={() => this.setState({ error: null })}
        >
          Retry
        </button>
      </div>
    );
  }
}

export default PanelErrorBoundary;
