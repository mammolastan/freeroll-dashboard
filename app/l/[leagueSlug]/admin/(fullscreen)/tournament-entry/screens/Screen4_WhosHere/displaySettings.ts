// Display options for the Who's Here screen. Saved per device, so a TD's phone
// and a venue laptop can each keep their own layout.

export type SortOrder = 'alphabetical' | 'checkin';
export type CardSize = 'auto' | 'small' | 'medium' | 'large' | 'xlarge';

export interface DisplaySettings {
  sort: SortOrder;
  sortReversed: boolean;
  size: CardSize;
  showPhotos: boolean;
}

export const SORT_OPTIONS: { value: SortOrder; name: string; reversedName: string }[] = [
  { value: 'alphabetical', name: 'A to Z', reversedName: 'Z to A' },
  {
    value: 'checkin',
    name: 'Check-in time, earliest first',
    reversedName: 'Check-in time, latest first',
  },
];

// 'auto' picks the number of columns from the player count.
export const SIZE_OPTIONS: { value: CardSize; label: string; name: string }[] = [
  { value: 'auto', label: 'Auto', name: 'Auto' },
  { value: 'small', label: 'S', name: 'Small' },
  { value: 'medium', label: 'M', name: 'Medium' },
  { value: 'large', label: 'L', name: 'Large' },
  { value: 'xlarge', label: 'XL', name: 'Extra large, one per line' },
];

export const DEFAULT_SETTINGS: DisplaySettings = {
  sort: 'alphabetical',
  sortReversed: false,
  size: 'auto',
  showPhotos: false,
};

const STORAGE_KEY = 'whos-here-display';

export function loadSettings(): DisplaySettings {
  if (typeof window === 'undefined') return DEFAULT_SETTINGS;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {};
    return {
      sort: SORT_OPTIONS.some(o => o.value === saved.sort) ? saved.sort : DEFAULT_SETTINGS.sort,
      sortReversed: typeof saved.sortReversed === 'boolean' ? saved.sortReversed : DEFAULT_SETTINGS.sortReversed,
      size: SIZE_OPTIONS.some(o => o.value === saved.size) ? saved.size : DEFAULT_SETTINGS.size,
      showPhotos: typeof saved.showPhotos === 'boolean' ? saved.showPhotos : DEFAULT_SETTINGS.showPhotos,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: DisplaySettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage can be blocked or full; the choice still applies until the screen closes.
  }
}
