import { createContext, type Dispatch, type SetStateAction } from 'react';

export type ThemeId =
  | 'system'
  | 'light'
  | 'dark'
  | 'forest'
  | 'ocean'
  | 'midnight'
  | 'warm-earth'
  | 'high-contrast';

export type WallpaperId =
  | 'none'
  | 'subtle-gradient'
  | 'eco-pattern'
  | 'leaf-grid'
  | 'mesh-glow'
  | 'minimal-dots';

export type DensityMode = 'comfortable' | 'compact';
export type AnimationMode = 'full' | 'reduced';
export type BorderRadiusMode = 'sharp' | 'medium' | 'rounded';
export type SidebarMode = 'expanded' | 'collapsed';

export interface UserPreferences {
  theme: ThemeId;
  wallpaper: WallpaperId;
  density: DensityMode;
  animation: AnimationMode;
  borderRadius: BorderRadiusMode;
  sidebarMode: SidebarMode;
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'light',
  wallpaper: 'none',
  density: 'comfortable',
  animation: 'full',
  borderRadius: 'medium',
  sidebarMode: 'expanded',
};

interface ThemeContextValue {
  preferences: UserPreferences;
  resolvedTheme: string;
  setPreferences: Dispatch<SetStateAction<UserPreferences>>;
  setTheme: (theme: ThemeId) => void;
  setWallpaper: (wallpaper: WallpaperId) => void;
  setDensity: (density: DensityMode) => void;
  setAnimation: (animation: AnimationMode) => void;
  setBorderRadius: (radius: BorderRadiusMode) => void;
  setSidebarMode: (mode: SidebarMode) => void;
  resetToDefaults: () => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);
