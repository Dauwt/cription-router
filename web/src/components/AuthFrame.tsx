import type { ReactNode } from "react";
import { Logo } from "./Logo";

/** Centred frame for screens shown before sign-in (setup, sign-in, connection errors). */
export function AuthFrame({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-[380px] animate-rise-in">
        <Logo size={40} className="mb-8" />
        <h1 className="font-serif text-[30px] leading-tight font-normal tracking-[-0.01em]">{title}</h1>
        {children && <div className="mt-4 space-y-4">{children}</div>}
      </div>
    </div>
  );
}
