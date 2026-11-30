import * as Dialog from "@radix-ui/react-dialog";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "./core";

function CloseIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-4" aria-hidden>
      <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

const scrim =
  "fixed inset-0 bg-black/45 backdrop-blur-[2px] data-[state=open]:animate-scrim-in data-[state=closed]:animate-scrim-out";

/** Right-hand panel for details. The page behind stays visible, dimmed. */
export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={cx(scrim, "z-40")} />
        <Dialog.Content
          className={cx(
            "fixed top-0 right-0 bottom-0 z-50 flex w-[380px] max-w-full flex-col gap-5 overflow-y-auto bg-surface-1 p-6",
            "shadow-[-24px_0_48px_rgba(0,0,0,0.35)] focus:outline-none",
            "data-[state=open]:animate-drawer-in data-[state=closed]:animate-drawer-out",
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <Dialog.Title className="flex items-center gap-2.5 font-serif text-2xl font-normal">{title}</Dialog.Title>
            <Dialog.Close className="rounded-md p-1.5 text-dim hover:bg-surface-2 hover:text-ink" aria-label="Close">
              <CloseIcon />
            </Dialog.Close>
          </div>
          {description ? (
            <Dialog.Description className="sr-only">{description}</Dialog.Description>
          ) : (
            <Dialog.Description className="sr-only">Details</Dialog.Description>
          )}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Centred dialog for focused tasks (connecting an account, confirmations). */
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  width = 440,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  width?: number;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        {/* Match the drawer layer so this later portal dims an open drawer too. */}
        <Dialog.Overlay className={cx(scrim, "z-50")} />
        <Dialog.Content
          style={{ width }}
          className={cx(
            "fixed top-1/2 left-1/2 z-50 max-h-[calc(100vh-3rem)] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl bg-surface-1 p-6",
            "shadow-[0_24px_60px_rgba(0,0,0,0.5)] focus:outline-none data-[state=open]:animate-modal-in",
          )}
        >
          <Dialog.Close className="absolute top-4 right-4 rounded-md p-1.5 text-dim hover:bg-surface-2 hover:text-ink" aria-label="Close">
            <CloseIcon />
          </Dialog.Close>
          <Dialog.Title className="pr-8 font-serif text-[22px] font-normal">{title}</Dialog.Title>
          <Dialog.Description className={description ? "mt-1 text-sm text-muted" : "sr-only"}>{description ?? title}</Dialog.Description>
          <div className="mt-5">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// ---- Toasts -----------------------------------------------------------------

type Toast = { id: number; message: string; tone: "info" | "error" };
type ToastApi = { show: (message: string, tone?: Toast["tone"]) => void };

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast must be used inside <ToastProvider>");
  return api;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const show = useCallback((message: string, tone: Toast["tone"] = "info") => {
    const id = nextId.current++;
    setToasts((current) => [...current, { id, message, tone }]);
    window.setTimeout(() => setToasts((current) => current.filter((t) => t.id !== id)), tone === "error" ? 6000 : 3500);
  }, []);

  const api = useMemo(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed right-6 bottom-6 z-[60] flex flex-col items-end gap-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={cx(
              "pointer-events-auto max-w-sm animate-rise-in rounded-lg bg-surface-3 px-4 py-2.5 text-sm shadow-[0_12px_30px_rgba(0,0,0,0.4)]",
              toast.tone === "error" && "text-danger",
            )}
          >
            {toast.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
