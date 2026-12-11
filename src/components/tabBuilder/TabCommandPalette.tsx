import { useEffect, useMemo, useRef, useState } from 'react';
import { ModalDialog } from '../ui/Primitives';
import styles from './TabBuilder.module.css';

export interface TabPaletteCommand {
  readonly id: string;
  readonly category: string;
  readonly label: string;
  readonly keywords?: string;
  readonly shortcut?: string;
  readonly run: () => void;
}

export interface TabCommandPaletteProps {
  readonly open: boolean;
  readonly commands: readonly TabPaletteCommand[];
  readonly onClose: () => void;
}

/**
 * Guitar Pro 8 Command Palette (Cmd/Ctrl+E): instant keyboard-first fuzzy search over every
 * notation symbol, bar structure tool, validation repair, and transform without cluttering the UI.
 */
export function TabCommandPalette({ open, commands, onClose }: TabCommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    const tokens = q.split(/\s+/).filter(Boolean);
    return commands.filter((cmd) => {
      const hay = `${cmd.category} ${cmd.label} ${cmd.keywords ?? ''} ${cmd.shortcut ?? ''}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [commands, query]);

  const clampedIdx = filtered.length === 0 ? 0 : Math.min(selectedIdx, filtered.length - 1);

  const execute = (cmd: TabPaletteCommand | undefined) => {
    if (!cmd) return;
    setQuery('');
    setSelectedIdx(0);
    onClose();
    cmd.run();
  };

  return (
    <ModalDialog
      open={open}
      title="Command Palette (⌘E)"
      scrollMode="inner"
      onClose={() => {
        setQuery('');
        setSelectedIdx(0);
        onClose();
      }}
      size="md"
    >
      <div className={styles.paletteBody}>
        <input
          ref={inputRef}
          type="text"
          className={styles.paletteInput}
          placeholder="Search any Guitar Pro command, effect, bar tool, or fix…"
          aria-label="Search tab commands"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIdx(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSelectedIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSelectedIdx((i) =>
                filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0,
              );
            } else if (e.key === 'Enter') {
              e.preventDefault();
              execute(filtered[clampedIdx]);
            }
          }}
        />

        <div className={styles.paletteList} role="listbox" aria-label="Matching commands">
          {filtered.length === 0 ? (
            <div className={styles.paletteEmpty}>No matching commands for “{query}”.</div>
          ) : (
            filtered.slice(0, 45).map((cmd, idx) => (
              <button
                key={cmd.id}
                type="button"
                role="option"
                aria-selected={idx === clampedIdx}
                className={`${styles.paletteItem} ${idx === clampedIdx ? styles.paletteItemActive : ''}`}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => execute(cmd)}
              >
                <span className={styles.paletteItemLeft}>
                  <span className={styles.paletteCategory}>{cmd.category}</span>
                  <span className={styles.paletteLabel}>{cmd.label}</span>
                </span>
                {cmd.shortcut ? (
                  <kbd className={styles.paletteKbd}>{cmd.shortcut}</kbd>
                ) : (
                  <span className={styles.paletteMenuTag}>Menu</span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
