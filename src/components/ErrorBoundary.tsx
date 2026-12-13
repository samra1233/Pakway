import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('PakWay UI ErrorBoundary caught:', error, info);
  }

  override render() {
    if (this.state.hasError) {
      let displayMsg = 'Something went wrong while syncing data. Please reload and try again.';
      try {
        const parsed = JSON.parse(this.state.message);
        if (parsed && typeof parsed.error === 'string') {
          displayMsg = parsed.error.includes('Missing or insufficient permissions')
            ? 'You do not have permission for this action. Please sign in with an authorized Google account.'
            : parsed.error;
        }
      } catch {
        // use generic safe message
      }

      return (
        <div className="min-h-screen glass-mesh-bg flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-3xl bg-white border border-slate-200 shadow-lg p-7 space-y-4 text-center">
            <h2 className="font-display text-xl font-extrabold text-slate-900">
              Unable to Complete Request
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">{displayMsg}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition-colors cursor-pointer"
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
