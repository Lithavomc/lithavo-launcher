import { useEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { AlertTriangle, Check as CheckIcon, X } from 'lucide-react';
import { cx } from '../lib/format';

import { tr } from '../lib/i18n';
// ------------------------------------------------------------ Modal

export function Modal(props: {
  title?: ReactNode;
  icon?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'normal' | 'medium' | 'wide';
  dismissable?: boolean;
}) {
  const { onClose, dismissable = true } = props;
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && dismissable && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose, dismissable]);
  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && dismissable && onClose()}>
      <div className={cx('modal', props.size === 'wide' && 'wide', props.size === 'medium' && 'medium')} role="dialog">
        {props.title !== undefined && (
          <div className="modal-head">
            {props.icon}
            <h3>{props.title}</h3>
            <div className="spacer" />
            {dismissable && (
              <button className="icon-btn" onClick={onClose} aria-label={tr("Fermer")}>
                <X size={18} />
              </button>
            )}
          </div>
        )}
        <div className="modal-body">{props.children}</div>
        {props.footer && <div className="modal-foot">{props.footer}</div>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ Contrôles

export function Switch({ on, onChange, disabled, title }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; title?: string }) {
  return <button type="button" title={title} className={cx('switch', on && 'on')} disabled={disabled} onClick={(e) => (e.stopPropagation(), onChange(!on))} aria-pressed={on} />;
}

export function Segmented<T extends string>(props: { value: T; options: { value: T; label: ReactNode; disabled?: boolean }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {props.options.map((o) => (
        <button key={o.value} className={cx(props.value === o.value && 'active')} disabled={o.disabled} onClick={() => props.onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Progress({ value, thin }: { value: number; thin?: boolean }) {
  const indeterminate = value < 0;
  return (
    <div className={cx('progress', thin && 'thin', indeterminate && 'indeterminate')}>
      <div style={{ width: indeterminate ? undefined : `${Math.round(Math.min(1, value) * 100)}%` }} />
    </div>
  );
}

export function Spinner({ size = 18 }: { size?: number }) {
  return <div className="spinner" style={{ width: size, height: size }} />;
}

export function Empty({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="ico">{icon}</div>
      <h3>{title}</h3>
      {children && <div className="muted" style={{ maxWidth: 460, margin: '0 auto' }}>{children}</div>}
      {action && <div style={{ marginTop: 18 }}>{action}</div>}
    </div>
  );
}

export function Check({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <div className={cx('check', on && 'on')} onClick={() => onChange(!on)} role="checkbox" aria-checked={on}>
      <span className="box">{on && <Check2 />}</span>
      {children}
    </div>
  );
}
function Check2() {
  return <CheckIcon size={11} strokeWidth={3.5} />;
}

export function RangeSlider({ value, min, max, step, onChange }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  const p = ((value - min) / (max - min)) * 100;
  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      style={{ ['--p' as any]: `${p}%`, width: '100%' }}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );
}

export function SettingRow({ title, desc, children }: { title: ReactNode; desc?: ReactNode; children?: ReactNode }) {
  return (
    <div className="setting-row">
      <div className="sr-text">
        <div className="sr-title">{title}</div>
        {desc && <div className="sr-desc">{desc}</div>}
      </div>
      {children}
    </div>
  );
}

// ------------------------------------------------------------ Menus contextuels

export interface MenuItem {
  label?: string;
  icon?: ReactNode;
  onClick?: () => void;
  danger?: boolean;
  separator?: boolean;
  disabled?: boolean;
}

const useMenuStore = create<{ x: number; y: number; items: MenuItem[] | null }>(() => ({ x: 0, y: 0, items: null }));

export function openMenu(e: React.MouseEvent, items: MenuItem[]) {
  e.preventDefault();
  e.stopPropagation();
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const x = e.type === 'contextmenu' ? e.clientX : r.right - 200;
  const y = e.type === 'contextmenu' ? e.clientY : r.bottom + 6;
  useMenuStore.setState({ x, y, items });
}

export function MenuHost() {
  const { x, y, items } = useMenuStore();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useEffect(() => {
    if (!items) return;
    const el = ref.current;
    const w = el?.offsetWidth || 200;
    const h = el?.offsetHeight || 200;
    setPos({ x: Math.max(8, Math.min(x, window.innerWidth - w - 8)), y: Math.max(8, Math.min(y, window.innerHeight - h - 8)) });
    const close = () => useMenuStore.setState({ items: null });
    const t = setTimeout(() => {
      window.addEventListener('mousedown', close);
      window.addEventListener('blur', close);
      window.addEventListener('resize', close);
    });
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [items, x, y]);
  if (!items) return null;
  return (
    <div className="menu" ref={ref} style={{ left: pos.x, top: pos.y }} onMouseDown={(e) => e.stopPropagation()}>
      {items.map((it, i) =>
        it.separator ? (
          <hr key={i} />
        ) : (
          <button
            key={i}
            className={cx(it.danger && 'danger')}
            disabled={it.disabled}
            onClick={() => {
              useMenuStore.setState({ items: null });
              it.onClick?.();
            }}
          >
            {it.icon}
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}

// ------------------------------------------------------------ Confirmation

interface ConfirmReq {
  title: string;
  message: ReactNode;
  confirm?: string;
  danger?: boolean;
  resolve: (v: boolean) => void;
}
const useConfirm = create<{ req: ConfirmReq | null }>(() => ({ req: null }));

export function confirmDialog(opts: Omit<ConfirmReq, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => useConfirm.setState({ req: { ...opts, resolve } }));
}

export function ConfirmHost() {
  const req = useConfirm((s) => s.req);
  if (!req) return null;
  const done = (v: boolean) => {
    useConfirm.setState({ req: null });
    req.resolve(v);
  };
  return (
    <Modal
      title={req.title}
      icon={req.danger ? <AlertTriangle size={20} color="var(--danger)" /> : undefined}
      onClose={() => done(false)}
      footer={
        <>
          <button className="btn ghost" onClick={() => done(false)}>
            {tr("Annuler")}
          </button>
          <button className={cx('btn', req.danger ? 'danger' : 'primary')} onClick={() => done(true)} autoFocus>
            {req.confirm || tr("Confirmer")}
          </button>
        </>
      }
    >
      <div className="muted">{req.message}</div>
    </Modal>
  );
}

// ------------------------------------------------------------ Divers

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function Lightbox({ src, onClose }: { src: string; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="lightbox" onClick={onClose}>
      <img src={src} alt="" />
    </div>
  );
}
