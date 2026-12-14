import type { MealSlot, FoodUnit, ServingTotals } from './nutrition';
import type { ModuleId, Audience } from './portal';
import type { PublicPostPreview } from './posts';
export type Relationship =
  | 'self'
  | 'none'
  | 'incoming'
  | 'outgoing'
  | 'friends'
  | 'blocked';
export const CONNECTION_ACTIONS = [
  'request',
  'accept',
  'decline',
  'cancel',
  'unfriend',
  'block',
  'unblock',
  'mute',
  'unmute',
] as const;
export type ConnectionAction = (typeof CONNECTION_ACTIONS)[number];
export interface SharedStat {
  label: string;
  value: string;
  estimated?: boolean;
}
export interface SharedWidget {
  module: ModuleId;
  title: string;
  audience: Audience;
  stats: SharedStat[];
  hasDiary?: boolean;
  /** Spec 046: its size on the portal, as its owner arranged it. */
  size?: import('./dashboard').PortalWidgetSize;
  /** Spec 046: Food on a portal, each part only behind its own sharing switch. */
  food?: PortalFood;
  /**
   * Spec 046: Home's own card for this module, built for its owner and stripped of what is not
   * shared (no quick action, no alert), so a portal widget shows what Home shows. Absent for Food,
   * which is drawn from `food`.
   */
  card?: import('./dashboard').WidgetCard;
  /** Spec 046: Training on a portal, each part only behind its own sharing switch. */
  training?: import('./training').PortalTraining;
}

/**
 * Spec 046: Food on a portal. `today` and `week` only with meals shared; `targets` only with
 * targets shared. Weight stays a stat, behind its own switch.
 */
export interface PortalFood {
  today?: { eatenKcal: number; proteinG: number; carbG: number; fatG: number };
  targets?: { kcal?: number; proteinG?: number; carbG?: number; fatG?: number; estimated: boolean };
  /** This week, Monday to Sunday, as Training's beside it; `upcoming` is a day still to come (LP-455). */
  week?: { days: { day: string; kcal: number; upcoming?: boolean }[]; daysLogged: number; avgKcal?: number };
}
export interface SocialPerson {
  userId: string;
  username: string;
  displayName: string;
  bio: string;
  /** A signed, short-lived link to the profile photo. Absent when there is none. */
  avatarUrl?: string;
  relationship: Relationship;
  muted: boolean;
  widgets?: SharedWidget[];
  /** Spec 040: a page, not a person. A page has no friends and shares no tracking. */
  isPage?: true;
  /** Spec 040: the app's own page. */
  official?: true;
  /** LP-90: a person the owner verified, while they are on Plus. */
  verified?: true;
  /** Spec 040: a page its manager says is run with AI. */
  aiManaged?: true;
  /** Whether the viewer follows this account: on a page for anyone, on a person only when the viewer is a page. */
  following?: boolean;
}
export interface SocialProfile extends SocialPerson {
  widgets: SharedWidget[];
  /** A page only: how many follow it, and whether the viewer does (absent on its own profile). */
  followerCount?: number;
  discoverable?: boolean;
  /** Accepted friends. Only on your own profile: other people's counts are not shown. */
  friendCount?: number;
  /** Spec 048: shown to whoever can open the portal, like the profile photo. */
  wallpaper?: PortalWallpaper;
}
/**
 * Spec 048: the portal's preset wallpapers, drawn for the app (`apps/web/scripts/wallpapers.mjs`)
 * and served from `/wallpapers/<id>.jpg`. `top` is the colour of the picture's top edge, which
 * Android's status bar takes while the portal is open.
 */
export const PORTAL_WALLPAPERS = [
  { id: 'dusk', label: 'Dusk', top: '#f6ad49' },
  { id: 'aurora', label: 'Aurora', top: '#041623' },
  { id: 'ocean', label: 'Ocean', top: '#0d2b5c' },
  { id: 'dunes', label: 'Dunes', top: '#f7c4a1' },
  { id: 'forest', label: 'Forest', top: '#9cc5bd' },
  { id: 'nebula', label: 'Nebula', top: '#0b0617' },
  { id: 'alpine', label: 'Alpine', top: '#bad5f4' },
  { id: 'lavender', label: 'Lavender', top: '#c2b2fd' },
  { id: 'city', label: 'City', top: '#1f1c4c' },
  { id: 'ember', label: 'Ember', top: '#3d1b11' },
] as const;
export type PortalWallpaperPreset = (typeof PORTAL_WALLPAPERS)[number]['id'];
/** A portal's wallpaper: one of the presets, or the person's own photo behind a signed link. */
export type PortalWallpaper = { preset: PortalWallpaperPreset } | { url: string };
/** Spec 048: sets the wallpaper to a preset, or to a photo uploaded with `POST /media`. */
export type SocialWallpaperUpdate = { preset: PortalWallpaperPreset } | { mediaId: string };

/** Sets the profile photo from an upload (`POST /media`). */
export interface SocialAvatarUpdate {
  mediaId: string;
}
export interface PeoplePage {
  people: SocialPerson[];
  hasMore: boolean;
  nextSkip: number;
}
export type ConnectionList = 'friends' | 'incoming' | 'outgoing' | 'blocked';
export interface SocialProfileUpdate {
  username: string;
  displayName: string;
  bio: string;
  discoverable: boolean;
}

/** A live daily projection, with no private tracking IDs or notes. */
export interface SharedFoodDiary {
  day: string;
  today: string;
  totals: ServingTotals;
  slots: {
    slot: MealSlot;
    foods: {
      name: string;
      brand?: string;
      amount: number;
      unit: FoodUnit;
      totals: ServingTotals;
    }[];
  }[];
}

/**
 * Spec 046: a portal as someone without an account sees it. Only what the person made public,
 * and only if they can be found by strangers; a page always. Nothing else reaches a visitor.
 */
export interface PublicPortal {
  username: string;
  displayName: string;
  bio: string;
  avatarUrl?: string;
  isPage?: true;
  official?: true;
  aiManaged?: true;
  /** Modules shared with everyone, as read-only cards. */
  widgets: SharedWidget[];
  /** The two newest public posts, in the link preview's narrow form. */
  posts: PublicPostPreview[];
  /** Spec 048: the portal's wallpaper, as signed-in viewers see it. */
  wallpaper?: PortalWallpaper;
}
