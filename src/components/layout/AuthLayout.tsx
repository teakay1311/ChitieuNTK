import React from 'react';

interface AuthLayoutProps {
  children: React.ReactNode;
  title: string;
  subtitle?: string;
}

export function AuthLayout({ children, title, subtitle }: AuthLayoutProps) {
  return (
    <div data-auth-layout className="flex min-h-dvh w-full items-start justify-center bg-[#F7F6F3] px-4 py-8 font-sans selection:bg-primary/20 dark:bg-[#151412] sm:items-center">
      <main className="w-full max-w-md">
        <div className="w-full overflow-hidden rounded-2xl border border-[#E6E2DC] bg-white shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19]">
          <div className="px-6 pt-8 text-center sm:px-8 sm:pt-10">
            <img src="/app-icon.svg" alt="" className="mx-auto mb-5 size-12 rounded-xl" />
            <h1 className="mb-2 text-balance text-2xl font-semibold text-[#1F1E1B] dark:text-white sm:text-3xl">{title}</h1>
            {subtitle && <p className="text-pretty text-sm text-[#6F6B64] dark:text-[#B8B2A9]">{subtitle}</p>}
          </div>

          <div className="p-6 sm:p-8">
            {children}
          </div>

          <div className="mx-6 border-t border-[#EEEAE5] py-5 text-center dark:border-[#34312D] sm:mx-8">
            <p className="text-xs text-[#6F6B64] dark:text-[#B8B2A9]">Chi Tiêu NTK</p>
          </div>
        </div>
      </main>
    </div>
  );
}
