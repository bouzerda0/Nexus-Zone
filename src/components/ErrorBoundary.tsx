import React, { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error, errorInfo: null };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught error:", error, errorInfo);
    this.setState({ errorInfo });
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-slate-900 text-slate-100 font-sans">
          <div className="w-full max-w-2xl bg-slate-950/80 border border-red-500/20 shadow-2xl rounded-2xl p-6 backdrop-blur-xl">
            <h2 className="text-2xl font-bold text-red-400 mb-4 flex items-center gap-2">
              ⚠️ React Runtime Crash Caught
            </h2>
            <p className="text-slate-300 text-sm mb-4">
              An unexpected error occurred in this module. Below are the details to help you debug:
            </p>
            <div className="bg-red-950/20 border border-red-500/10 rounded-xl p-4 mb-4">
              <div className="text-red-400 font-semibold font-mono text-sm break-all mb-2">
                {this.state.error?.name}: {this.state.error?.message}
              </div>
              {this.state.errorInfo?.componentStack && (
                <pre className="text-slate-400 font-mono text-xs overflow-x-auto max-h-60 p-2 bg-slate-900/50 rounded-lg">
                  {this.state.errorInfo.componentStack}
                </pre>
              )}
            </div>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-red-500/20 text-red-300 border border-red-500/30 rounded-xl text-sm font-medium hover:bg-red-500/30 transition-colors"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
