// lib/default-triggers.ts
// System default triggers that appear for all leagues with bonus triggers enabled
// These are stored in the database with league_id = 0

export interface DefaultTrigger {
  id: string; // Unique identifier for the default
  name: string;
  points: number;
  description: string;
  icon: string;
}

export const SYSTEM_DEFAULT_TRIGGERS: DefaultTrigger[] = [
  {
    id: "bounty_chip",
    name: "Bounty Chip",
    points: 500,
    description: "KO a 'Bounty' player, earn the chip.",
    icon: "🎯",
  },
];

// Get a default trigger by its ID
export function getDefaultTriggerById(id: string): DefaultTrigger | undefined {
  return SYSTEM_DEFAULT_TRIGGERS.find((t) => t.id === id);
}

// Check if a trigger name matches a system default
export function isSystemDefaultName(name: string): boolean {
  return SYSTEM_DEFAULT_TRIGGERS.some(
    (t) => t.name.toLowerCase() === name.toLowerCase()
  );
}
