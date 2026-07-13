import { Component, type ErrorInfo, type PropsWithChildren } from 'react';

type AppErrorBoundaryState = {
  failed: boolean;
};

export class AppErrorBoundary extends Component<PropsWithChildren, AppErrorBoundaryState> {
  declare props: PropsWithChildren;
  state: AppErrorBoundaryState = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('Application render failed:', error, info);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const isEnglish = document.documentElement.lang.toLowerCase().startsWith('en');
    const copy = isEnglish
      ? {
          title: 'Unable to load the application',
          description: 'A new version or a network issue may have prevented resources from loading.',
          reload: 'Reload',
        }
      : {
          title: 'Không thể tải ứng dụng',
          description: 'Phiên bản mới hoặc kết nối mạng có thể làm tài nguyên chưa tải được.',
          reload: 'Tải lại',
        };

    return (
      <main className="flex min-h-dvh items-center justify-center bg-[#F7F6F3] px-4 text-[#1F1E1B] dark:bg-[#151412] dark:text-[#F4F1EC]">
        <div role="alert" className="w-full max-w-md rounded-2xl border border-[#E6E2DC] bg-white p-6 text-center shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19]">
          <img src="/app-icon.svg" alt="" className="mx-auto mb-4 size-12 rounded-xl" />
          <h1 className="text-xl font-semibold">{copy.title}</h1>
          <p className="mt-2 text-sm text-[#6F6B64] dark:text-[#B8B2A9]">
            {copy.description}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 min-h-11 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground"
          >
            {copy.reload}
          </button>
        </div>
      </main>
    );
  }
}
