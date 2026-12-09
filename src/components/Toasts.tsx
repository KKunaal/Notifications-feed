import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Tone } from '../lib/format';
import { Icon } from './Icon';

type Toast = { id: number; tone: Tone; title: string; detail?: string };
type ToastApi = (toast: Omit<Toast, 'id'>) => void;

const ToastContext = createContext<ToastApi>(() => undefined);
let nextId = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((toast) => toast.id !== id)), []);
  const push = useCallback<ToastApi>(
    (toast) => {
      const id = ++nextId;
      setToasts((list) => [...list.slice(-3), { ...toast, id }]);
      window.setTimeout(() => dismiss(id), toast.tone === 'danger' ? 10000 : 6000);
    },
    [dismiss],
  );
  const api = useMemo(() => push, [push]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.tone}`} role={toast.tone === 'danger' ? 'alert' : 'status'}>
            <Icon name={toast.tone === 'danger' || toast.tone === 'warning' ? 'alert' : 'check'} />
            <div>
              <strong>{toast.title}</strong>
              {toast.detail && <p>{toast.detail}</p>}
            </div>
            <button type="button" className="icon-btn tiny" aria-label="Dismiss" onClick={() => dismiss(toast.id)}>
              <Icon name="x" size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastContext);
}
