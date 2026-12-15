/** Product modules are distinct from the collections/services that implement them. */
export const MODULE_IDS = [
  'nutrition',
  'money',
  'stocks',
  'loans',
  'items',
  'personal',
  'projects',
  'epam',
  'training',
  /** LP-457: wishes friends can reserve. Internal only for now (off for production by default). */
  'wishlist',
] as const;
export type ModuleId = (typeof MODULE_IDS)[number];
export const COHORTS = ['production', 'internal', 'team'] as const;
/**
 * The groups that have a feature policy. `team` (spec 049) has none: it gets every feature the
 * developer gets, plus the team's screens, but no moderation or people administration.
 */
export const POLICY_COHORTS = ['production', 'internal'] as const;
export type UserCohort = (typeof COHORTS)[number];
export const FEATURE_IDS = [
  ...MODULE_IDS,
  'social',
  'foodPosts',
  'push',
  'messages',
  'postMedia',
  'forYou',
  'trainingLevels',
  'forYouRanking',
  'forYouMetrics',
  'trainingRanks',
  'tournaments',
  'trainingPosts',
  'pages',
  /** Spec 057: group chats (and, next, challenges). */
  'groups',
] as const;
export type FeatureId = (typeof FEATURE_IDS)[number];
export type FeatureAccess = Record<FeatureId, boolean>;
/**
 * Off for every cohort, the developer included, unless a group policy or account override turns
 * them on. For features that collect data (#11): existing is not a reason to run.
 */
export const DEFAULT_OFF_FEATURES: readonly FeatureId[] = ['forYouMetrics'];
export const AUDIENCES = ['private', 'friends', 'public'] as const;
export type Audience = (typeof AUDIENCES)[number];
export const MODULES: {
  id: ModuleId;
  name: string;
  description: string;
  href: string;
}[] = [
  {
    id: 'nutrition',
    name: 'Food',
    description: 'Meals, foods and nutrition goals',
    href: '/nutrition',
  },
  {
    id: 'money',
    name: 'Money',
    description: 'Your balance, budget and spending',
    href: '/cashflow',
  },
  {
    id: 'stocks',
    name: 'Stocks',
    description: 'Holdings and investment plans',
    href: '/stocks',
  },
  {
    id: 'loans',
    name: 'Debts',
    description: 'Loans and repayment plans',
    href: '/loans',
  },
  {
    id: 'items',
    name: 'Items to sell',
    description: 'Things you plan to sell',
    href: '/items',
  },
  {
    id: 'personal',
    name: 'Personal life',
    description: 'Plans and moments to look forward to',
    href: '/personal',
  },
  {
    id: 'projects',
    name: 'Projects',
    description: 'Your tasks, notes and projects',
    href: '/projects',
  },
  {
    id: 'epam',
    name: 'EPAM',
    description: 'Your private work dashboard',
    href: '/boards/epam',
  },
  {
    id: 'training',
    name: 'Training',
    description: 'Workouts, exercises and records',
    href: '/training',
  },
  {
    id: 'wishlist',
    name: 'Wishlist',
    description: 'Gifts you would love, for friends to reserve',
    href: '/wishlist',
  },
];
/**
 * Modules whose cards never appear on a profile. EPAM is a private work dashboard; training is
 * private until its sharing phase (spec 020).
 */
export const UNSHAREABLE_MODULES: readonly ModuleId[] = ['epam'];
export function isShareableModule(id: ModuleId): boolean {
  return !UNSHAREABLE_MODULES.includes(id);
}
export const SETUP_STEPS = [
  'modules',
  'privacy',
  'home',
  'nutrition-profile-v2',
  'apple-health-v1',
  /** Optional For You interests (#10); only for accounts with For You. */
  'interests-v1',
  /** Spec 053: the opt-in free week of Plus (skippable; only with Food). */
  'plus-trial-v1',
  'ready',
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
export interface PortalState {
  completedSetupSteps?: SetupStep[];
  cohort: UserCohort | 'developer';
  access: FeatureAccess;
  selectedModules: ModuleId[];
  moduleVisibility: Record<ModuleId, Audience>;
  widgetOrder: string[];
  setupStep: number;
  setupCompleted: boolean;
  setupDismissed: boolean;
  /** Spec 040: this state is a page's. It has no modules, no widgets and no setup. */
  page?: true;
}
export interface PortalPreferences {
  completedSetupSteps?: SetupStep[];
  selectedModules?: ModuleId[];
  moduleVisibility?: Partial<Record<ModuleId, Audience>>;
  widgetOrder?: string[];
  setupStep?: number;
  setupCompleted?: boolean;
  setupDismissed?: boolean;
}
export interface AccessUser {
  id: string;
  name: string;
  cohort: UserCohort | 'developer';
  overrides: Partial<FeatureAccess>;
}

/**
 * A group's concrete settings. `access` is what every account in the group gets unless it has
 * its own override; there is no "unset" state for a group (the admin owns every value).
 */
export interface CohortPolicy {
  cohort: UserCohort;
  access: FeatureAccess;
}

export const FEATURES: { id: FeatureId; name: string }[] = [
  ...MODULES,
  { id: 'social', name: 'Social connections' },
  { id: 'foodPosts', name: 'Wall and food posts' },
  { id: 'push', name: 'Push notifications' },
  { id: 'messages', name: 'Direct messages' },
  { id: 'postMedia', name: 'Photos and video in posts' },
  { id: 'forYou', name: 'For You feed' },
  { id: 'trainingLevels', name: 'Training levels' },
  { id: 'forYouRanking', name: 'For You personalised ranking' },
  { id: 'forYouMetrics', name: 'For You measurement' },
  { id: 'trainingRanks', name: 'Strength ranks' },
  { id: 'tournaments', name: 'Strength tournaments' },
  { id: 'trainingPosts', name: 'Training posts and copying' },
  { id: 'pages', name: 'Pages' },
  { id: 'groups', name: 'Groups and challenges' },
];

/**
 * `GET /shell` (LP-377): what the app's frame reads when it opens, in one answer. `parts` is keyed
 * by the path of the route that answers the same thing; a part that route would refuse is absent.
 */
export interface ShellAnswer {
  /** The day the parts that depend on one were read for. */
  today: string;
  /** LP-397: the server's clock (ms) before it read anything, to compare with `ready.changedAt` of the live connection. */
  at?: number;
  parts: Record<string, unknown>;
}
