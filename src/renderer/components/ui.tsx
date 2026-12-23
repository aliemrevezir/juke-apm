import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '@shared/i18n';
import { BackIcon, DownIcon } from './icons';

/**
 * One screen: a translucent toolbar with the content scrolling under it. Every page owns its scroll position,
 * so opening a match starts at the top; `scrollKey` restores the position when the page comes back.
 */
const scrollPositions = new Map<string, number>();

export function Page({ title, sub, back, actions, enter, scrollKey, children }: { title: React.ReactNode; sub?: React.ReactNode; back?: { label: string; onClick: () => void }; actions?: React.ReactNode; enter?: 'push' | 'pop'; scrollKey?: string; children: React.ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scrollKey && scroller.current) scroller.current.scrollTop = scrollPositions.get(scrollKey) ?? 0;
  }, [scrollKey]);
  return (
    <div className="scroll" ref={scroller} onScroll={scrollKey ? (e) => scrollPositions.set(scrollKey, e.currentTarget.scrollTop) : undefined}>
      <header className="toolbar" data-tauri-drag-region>
        {back && (
          <button className="icon-btn" onClick={back.onClick} aria-label={back.label} title={back.label}>
            <BackIcon />
          </button>
        )}
        <div className="toolbar-text">
          <h1>{title}</h1>
          {sub && <span className="toolbar-sub">{sub}</span>}
        </div>
        {actions && <div className="toolbar-actions">{actions}</div>}
      </header>
      <div className={`content ${enter ? `enter-${enter}` : ''}`}>{children}</div>
    </div>
  );
}

export function Section({ title, note, aside, children }: { title: string; note?: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}</h2>
        {aside}
      </div>
      {note && <p className="note section-note">{note}</p>}
      {children}
    </section>
  );
}

export interface Figure {
  label: string;
  value: React.ReactNode;
  unit?: string;
  hint?: string;
  title?: string;
  tone?: 'win' | 'lose' | 'apm';
}

/** A line of related numbers. The first one can lead. */
export function Figures({ items, lead = false }: { items: Figure[]; lead?: boolean }) {
  return (
    <dl className={`figures ${lead ? 'lead' : ''}`}>
      {items.map((f) => (
        <div key={f.label} title={f.title}>
          <dt>{f.label}</dt>
          <dd className={f.tone ?? ''}>
            {f.value}
            {f.unit && <small> {f.unit}</small>}
          </dd>
          {f.hint && <span className="hint">{f.hint}</span>}
        </div>
      ))}
    </dl>
  );
}

/** Label and value pairs, one per line */
export function Facts({ title, items }: { title: string; items: Array<{ label: string; value: React.ReactNode; title?: string }> }) {
  return (
    <div className="facts">
      <h3>{title}</h3>
      <dl>
        {items.map((f) => (
          <div key={f.label} title={f.title}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" className={`switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

/** Button with a small menu that grows out of it */
export function Menu({ label, items }: { label: string; items: Array<{ label: string; onSelect: () => void }> }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'Escape') {
      setOpen(false);
      trigger.current?.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const all = [...(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
      const i = all.indexOf(document.activeElement as HTMLButtonElement);
      all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
    }
  };

  return (
    <div className="menu" ref={root} onKeyDown={onKeyDown}>
      <button ref={trigger} className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
        <DownIcon />
      </button>
      {open && (
        <div className="menu-list" role="menu">
          {items.map((i) => (
            <button
              key={i.label}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
                i.onSelect();
              }}
            >
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** For steps that cannot be undone. Cancel has the focus, Escape cancels. */
export function ConfirmDialog({ title, body, action, onConfirm, onCancel }: { title: string; body: string; action: string; onConfirm: () => void; onCancel: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.querySelector('button')?.focus();
    return () => before?.focus();
  }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onCancel();
    if (e.key !== 'Tab') return;
    // Keep the focus inside: there are only two stops
    e.preventDefault();
    const [a, b] = box.current?.querySelectorAll('button') ?? [];
    (document.activeElement === a ? b : a)?.focus();
  };
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onCancel()} onKeyDown={onKeyDown}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-body" ref={box}>
        <h2 id="confirm-title">{title}</h2>
        <p id="confirm-body">{body}</p>
        <div className="dialog-actions">
          <button className="btn" onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button className="btn danger" onClick={onConfirm}>
            {action}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children && <p>{children}</p>}
    </div>
  );
}
