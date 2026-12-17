// app/admin/tournament-entry/hooks/useScreenRouter.ts

'use client';

import { useState, useEffect } from 'react';

export type ScreenNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export function useScreenRouter(initialScreen: ScreenNumber = 1) {
  const [currentScreen, setCurrentScreen] = useState<ScreenNumber>(initialScreen);

  useEffect(() => {
    const handleKeyPress = (event: KeyboardEvent) => {
      // Ignore keyboard shortcuts when user is typing in an input field
      const target = event.target as HTMLElement;
      const isTyping =
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable;

      if (isTyping) {
        return;
      }

      // Handle number keys - map display numbers to actual screen numbers
      // Display: 1=Admin, 2=Timer, 3=Check-In, 4=Who's Here, 5=Messages
      // Actual:  1,       2,       3,          5,            6
      // Key 7 still accesses hidden Tables screen
      const key = event.key;
      const keyToScreen: Record<string, ScreenNumber> = {
        '1': 1,
        '2': 2,
        '3': 3,
        '4': 5,  // Display 4 → Who's Here (screen 5)
        '5': 6,  // Display 5 → Messages (screen 6)
        '7': 7,  // Hidden Tables screen
      };
      if (key in keyToScreen) {
        setCurrentScreen(keyToScreen[key]);
      }
    };

    window.addEventListener('keydown', handleKeyPress);

    return () => {
      window.removeEventListener('keydown', handleKeyPress);
    };
  }, []);

  return {
    currentScreen,
    setCurrentScreen,
  };
}
