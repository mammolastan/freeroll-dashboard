'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import styles from './DisplaySettingsMenu.module.css';
import { DisplaySettings, SIZE_OPTIONS, SORT_OPTIONS } from '../displaySettings';

interface DisplaySettingsMenuProps {
  settings: DisplaySettings;
  onChange: (settings: DisplaySettings) => void;
}

export function DisplaySettingsMenu({ settings, onChange }: DisplaySettingsMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const gearRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        gearRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  return (
    <>
      <button
        ref={gearRef}
        type="button"
        className={styles.gear}
        aria-label="Display settings"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        title="Display settings"
        onClick={() => setIsOpen(open => !open)}
      >
        <Settings size={18} />
      </button>

      {isOpen && (
        <>
          <div className={styles.backdrop} onClick={() => setIsOpen(false)} />
          <div className={styles.menu} role="dialog" aria-label="Display settings">
            <div role="group" aria-label="Sort players still in">
              <div className={styles.label}>Sort players still in</div>
              <div className={styles.options}>
                {SORT_OPTIONS.map(({ value, label }) => (
                  <button
                    key={value}
                    type="button"
                    className={styles.option}
                    aria-pressed={settings.sort === value}
                    onClick={() => onChange({ ...settings, sort: value })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div role="group" aria-label="Card size">
              <div className={styles.label}>Card size</div>
              <div className={styles.options}>
                {SIZE_OPTIONS.map(({ value, label, name }) => (
                  <button
                    key={value}
                    type="button"
                    className={styles.option}
                    aria-label={name}
                    aria-pressed={settings.size === value}
                    title={name}
                    onClick={() => onChange({ ...settings, size: value })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.showPhotos}
              className={styles.switchRow}
              onClick={() => onChange({ ...settings, showPhotos: !settings.showPhotos })}
            >
              <span>Profile photos</span>
              <span className={styles.track}>
                <span className={styles.thumb} />
              </span>
            </button>
          </div>
        </>
      )}
    </>
  );
}
