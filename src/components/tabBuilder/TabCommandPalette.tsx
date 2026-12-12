import { useEffect, useId, useMemo, useRef, useState } from 'react';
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

const MAX_VISIBLE_COMMANDS = 45;

/**
 * Guitar Pro 8 Command Palette (Cmd/Ctrl+E): instant keyboard-first fuzzy search over every
 * notation symbol, bar structure tool, validation repair, and transform without cluttering the UI.
 */
export function TabCommandPalette({ open, commands, onClose }: TabCommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listboxId = useId();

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

  const visibleCommands = useMemo(
    () => filtered.slice(0, MAX_VISIBLE_COMMANDS),
    [filtered],
  );
  const clampedIdx =
    visibleCommands.length === 0 ? 0 : Math.min(selectedIdx, visibleCommands.length - 1);
  const activeCmd = visibleCommands[clampedIdx];
  const activeOptionId = activeCmd ? `${listboxId}-opt-${activeCmd.id}` : undefined;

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
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={visibleCommands.length > 0}
          aria-controls={visibleCommands.length > 0 ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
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
              setSelectedIdx((i) =>
                visibleCommands.length > 0 ? (i + 1) % visibleCommands.length : 0,
              );
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSelectedIdx((i) =>
                visibleCommands.length > 0
                  ? (i - 1 + visibleCommands.length) % visibleCommands.length
                  : 0,
              );
            } else if (e.key === 'Enter') {
              e.preventDefault();
              execute(activeCmd);
            }
          }}
        />

        {visibleCommands.length === 0 ? (
          <div className={styles.paletteEmpty} role="status" aria-live="polite">
            No matching commands for “{query}”.
          </div>
        ) : (
          <div id={listboxId} className={styles.paletteList} role="listbox" aria-label="Matching commands">
            {visibleCommands.map((cmd, idx) => (
              <button
                key={cmd.id}
                id={`${listboxId}-opt-${cmd.id}`}
                type="button"
                role="option"
                tabIndex={-1}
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
            ))}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}
