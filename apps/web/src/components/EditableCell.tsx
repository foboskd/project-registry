'use client';

import { Input, InputNumber, Select } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';

type Kind = 'text' | 'hours' | 'money' | 'select';

interface Props {
  kind: Kind;
  value: string | number | null | undefined;
  display: ReactNode;
  editable: boolean;
  required?: boolean;
  min?: number;
  options?: { value: string; label: string }[];
  className?: string;
  /** Сохранение; при ошибке ячейка возвращается к прежнему значению. */
  onSave: (value: string | number | null) => Promise<unknown>;
}

/** Ячейка таблицы работ: клик — редактирование, Enter/Tab/клик мимо — сохранение, Esc — отмена. */
export function EditableCell({ kind, value, display, editable, required, min, options, className, onSave }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string | number | null>(value ?? null);
  const [saving, setSaving] = useState(false);
  const done = useRef(false);

  useEffect(() => {
    if (!editing) setDraft(value ?? null);
  }, [value, editing]);

  if (!editable) return <div className={className}>{display}</div>;

  const commit = async (next: string | number | null = draft) => {
    if (done.current) return;
    done.current = true;
    const normalized = typeof next === 'string' ? next.trim() : next;
    const empty = normalized === '' || normalized === null || normalized === undefined;
    if ((required && empty) || String(normalized ?? '') === String(value ?? '')) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      await onSave(empty ? null : normalized);
    } catch {
      setDraft(value ?? null);
    } finally {
      setSaving(false);
      setEditing(false);
    }
  };

  const start = () => {
    done.current = false;
    setDraft(value ?? null);
    setEditing(true);
  };
  const cancel = () => {
    done.current = true;
    setEditing(false);
  };

  if (!editing) {
    return (
      <div className={`editable-cell ${className ?? ''}`} onClick={start} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && start()}>
        {display}
      </div>
    );
  }

  const common = { autoFocus: true, disabled: saving, size: 'small' as const, style: { width: '100%' } };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') cancel();
    if (e.key === 'Enter') void commit();
  };

  switch (kind) {
    case 'select':
      return (
        <Select
          {...common}
          defaultOpen
          value={draft as string}
          options={options}
          onChange={(v) => void commit(v)}
          onBlur={() => void commit()}
          onKeyDown={(e) => e.key === 'Escape' && cancel()}
        />
      );
    case 'hours':
      return (
        <InputNumber
          {...common}
          min={min ?? 0}
          max={99999}
          step={0.5}
          precision={2}
          decimalSeparator=","
          value={draft as number | null}
          onChange={(v) => setDraft(v)}
          onBlur={() => void commit()}
          onKeyDown={keys}
        />
      );
    case 'money':
      return (
        <InputNumber<string>
          {...common}
          stringMode
          min="0"
          max="999999999999.99"
          precision={2}
          decimalSeparator=","
          value={draft as string | null}
          onChange={(v) => setDraft(v)}
          onBlur={() => void commit()}
          onKeyDown={keys}
        />
      );
    default:
      return (
        <Input
          {...common}
          maxLength={255}
          value={(draft as string) ?? ''}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={keys}
        />
      );
  }
}
