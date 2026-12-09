import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<
  {children: React.ReactNode},
  ErrorBoundaryState
> {
  constructor(props: {children: React.ReactNode}) {
    super(props);
    this.state = {hasError: false, message: ''};
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Application ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F6F8FB] p-6 text-[#0B1F3A]">
          <div className="w-full max-w-md rounded-2xl border border-[#DDE4EE] bg-white p-8 text-center shadow-sm">
            <h1 className="text-lg font-bold">Portal Recovery Notice</h1>
            <p className="mt-2 text-sm text-[#334155]">
              The application encountered an unexpected display error. Please reload the page to restore the portal.
            </p>
            <p className="mt-3 rounded-lg bg-[#EFF3F8] p-2.5 font-mono text-xs text-[#5C6B80]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex min-h-[42px] items-center justify-center rounded-[10px] bg-[#0E9F8E] px-5 text-sm font-semibold text-white"
            >
              Reload Portal
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
