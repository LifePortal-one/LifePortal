/**
 * What happens to each collection when an account is deleted or exported (spec 038).
 *
 * Every collection the API declares must be listed here: `account-plan.spec.ts` reads the source
 * for `collection: '…'` and fails when one is missing, so a new module cannot be forgotten.
 *
 * - `owned`: rows that belong to one account, found by `field` (default `userId`). Deleted with
 *   the account. Exported unless `export: false` (sign-in state and other machinery).
 * - `custom`: handled by name in `AccountService`, because the account is one of several people
 *   in a row, or the row is the account itself.
 * - `kept`: holds no person, or nothing of this one. `why` says which.
 */
export type CollectionRule =
  | { kind: 'owned'; field?: string; export?: false }
  | { kind: 'custom'; how: string }
  | { kind: 'kept'; why: string };

const owned: CollectionRule = { kind: 'owned' };
/** Owned, but machinery: sessions, tokens, caches. Deleted, not exported. */
const machinery: CollectionRule = { kind: 'owned', export: false };
const noPerson = (why: string): CollectionRule => ({ kind: 'kept', why });

export const ACCOUNT_PLAN: Record<string, CollectionRule> = {
  // ---- the account and how it signs in
  users: { kind: 'custom', how: 'The account itself: deleted last, so an interrupted deletion can be run again.' },
  auth_sessions: machinery,
  auth_email_tokens: machinery,
  signup_codes: noPerson('A sign-up not yet confirmed: no account exists (and, with marketing consent, the Trybe visitor ID and creator link click it will carry). Deleted when its code is used or after 30 minutes.'),
  oauth_flows: machinery,
  user_identities: owned,
  security_events: owned,
  auth_rate_limits: noPerson('Counters keyed by a hash; they expire within the hour.'),
  ingest_tokens: machinery,
  mcp_oauth_credentials: machinery,
  mcp_oauth_clients: noPerson('Assistant apps that registered, not accounts.'),
  idempotency_keys: machinery,
  push_devices: machinery,
  notification_preferences: owned,
  notification_deliveries: { kind: 'owned', field: 'recipientId', export: false },
  user_settings: owned,

  // ---- money, work and plans
  loans: owned,
  loan_payments: owned,
  repayment_plans: owned,
  cash_balances: owned,
  income_sources: owned,
  expenses: owned,
  sellable_items: owned,
  stock_lots: owned,
  stock_targets: owned,
  espp_plans: owned,
  spend_payments: owned,
  bank_texts: owned,
  money_accounts: owned,
  savings_pots: owned,
  pot_moves: owned,
  payday_plan: owned,
  money_messages: owned,
  spend_sort_runs: owned,
  spend_categories: owned,
  spend_projects: owned,
  spend_receipts: owned,
  spend_shops: owned,
  spend_sorting: owned,
  personal_plans: owned,
  wishes: { kind: 'custom', how: 'LP-457: own wishes are deleted with their pictures; reservations the account made on other people’s wishes are taken off them. LP-468: it leaves every group gift (an organiser’s passes to the next member) and its name comes off past lapses.' },
  boards: owned,
  board_tasks: owned,
  board_notes: owned,
  board_people: owned,
  board_contributions: owned,
  board_wins: owned,
  stock_quotes: noPerson('Market prices.'),
  stock_price_history: noPerson('Market prices.'),
  stock_fundamentals: noPerson('Market data.'),
  fx_rate_history: noPerson('Exchange rates.'),

  // ---- food
  foods: owned,
  food_brands: owned,
  meal_entries: owned,
  saved_meals: owned,
  meal_plans: owned,
  programmes: owned,
  cheat_meals: owned,
  weigh_ins: owned,
  nutrition_profiles: owned,
  nutrition_health: owned,
  nutrition_health_days: owned,
  training_external_workouts: owned,

  // ---- training
  exercises: owned,
  training_machines: owned,
  training_profiles: owned,
  training_plans: owned,
  workout_sessions: owned,
  // Spec 055: private body photos (files) and their settings.
  progress_photos: owned,
  progress_settings: owned,
  progress_analyses: owned,
  workout_exercises: owned,
  workout_sets: owned,
  tournament_entries: owned,
  tournament_groups: { kind: 'custom', how: 'Shared by its members: the account and its frozen result are taken out of each group.' },
  challenges: { kind: 'custom', how: 'Spec 057: shared by a group: the account is taken out of each challenge it joined, and its name off any it started.' },
  tournament_locks: noPerson('Which season was formed, per exercise.'),
  tournament_reminders: noPerson('Which reminder went out, per season.'),
  badge_awards: owned,
  badge_selections: owned,

  // ---- social
  social_profiles: owned,
  social_connections: { kind: 'custom', how: 'A row joins two people: every row naming the account is deleted.' },
  page_assistant_actions: { kind: 'owned', field: 'pageId', export: false },
  page_scheduled_actions: { kind: 'owned', field: 'pageId', export: false },
  assistant_settings: noPerson('One row of app configuration: the assistant’s default caps.'),
  page_invites: { kind: 'custom', how: 'Invitations to help run a page: every one naming the account, as invited, inviter or page, is deleted.' },
  follows: { kind: 'custom', how: 'A row joins a follower and a page: every row naming the account, as either, is deleted.' },
  food_posts: { kind: 'custom', how: 'Own posts and reposts are deleted, with other people’s reposts, likes, comments and reports of them.' },
  post_likes: owned,
  post_comments: owned,
  post_comment_likes: owned,
  post_views_daily: { kind: 'owned', field: 'pageId', export: false },
  post_view_keys: noPerson('A keyed hash of account, post and day, unreadable without the server secret; gone within 2 days.'),
  post_reports: owned,
  // LP-262: evidence of a known-image match (docs/runbooks/csam-reporting.md). Never exported to
  // the person: it would warn them before the authorities act.
  known_image_matches: { kind: 'owned', export: false },
  post_media: owned,
  feed_feedback: owned,
  feed_preferences: owned,
  for_you_sessions: machinery,
  feed_metric_keys: noPerson('Keyed by a keyed hash of account and day, unreadable without the server secret; gone within 8 days.'),
  feed_metrics_daily: noPerson('Daily totals with no account.'),
  conversations: { kind: 'custom', how: 'A direct conversation is deleted with its messages. A group (spec 057) loses the account and its messages and photos; an empty group is deleted.' },
  messages: { kind: 'custom', how: 'Deleted with their conversation; in a group that goes on, the account\'s messages and its reactions to others\' (LP-264) go. The export holds the ones the account sent.' },

  // ---- the app
  feature_policies: noPerson('Feature switches per group.'),
  themes: noPerson('The app’s colour themes.'),
  theme_settings: noPerson('Which theme is active.'),
  error_events: noPerson('Scrubbed error counts.'),
  // LP-256: what the person reported (a problem or an idea) and where it was seen.
  feedback: owned,
  // LP-279: a creator application (name, handles, Trybe name); the grant itself is in entitlements.
  creator_applications: owned,
  // LP-331: Manual Bonuses sent to creators through Trybe. About creators (Trybe's creator id and
  // name) and payments (their trybe_orders row ids), never an account: kept, so a payment whose
  // customer deleted their account is still never paid twice.
  creator_bonuses: noPerson('Manual Bonuses sent to creators through Trybe: Trybe\'s creator id and name, amounts, and the reported payments they covered (row ids, no account); who marked them (the developer).'),
  creator_settings: noPerson('One row: the commission rate for creators\' Manual Bonuses.'),
  // Spec 059: what happened to subscriptions (trial, paid, renewal, ended…), with no person.
  subscription_events: noPerson('Counted subscription events: a day, what happened, the plan, an estimated amount and the account\'s arrival campaign and sign-up week; no id.'),
  sync_health_daily: noPerson('Daily counters with no account.'),
  // LP-379: `app/schema-sync.ts`.
  schema_state: noPerson('One row: a fingerprint of the database indexes last built.'),
  site_counts_daily: noPerson('LP-45: daily counts of public-page visits, where they came from (a group), and sign-up codes sent. No address, cookie or account.'),
  trybe_link_visits: noPerson('LP-332: daily counts of opens of a creator link (/join?trybe=<code>): a day, the code and a count. No address, cookie or account.'),
  dev_mail: noPerson('Development only; never written in production.'),

  // ---- the team's board (spec 049): work on the app, shared by the team
  team_epics: noPerson('The app’s areas of work.'),
  team_tasks: { kind: 'custom', how: 'Shared work on the app: the account is taken off as assignee and reporter, and its screenshots are deleted; the task stays.' },
  team_task_comments: { kind: 'custom', how: 'The account’s own comments are deleted; the rest of the task stays.' },
  team_counters: noPerson('The next task number.'),
  team_commits: noPerson('Commits to the app’s own repository and their deploys.'),
  team_settings: noPerson('One row: the board’s links to GitHub and Render.'),
  world_foods: noPerson('The shared food catalogue: products from Open Food Facts and USDA, no account.'),
  world_food_imports: noPerson('Where the USDA import has got to.'),
  barcode_scans_daily: noPerson('How many scans a day were found or not (LP-529), no account.'),
  barcode_misses: noPerson('Barcodes the food database does not have and how often they were scanned (LP-529), no account.'),
  us_foods: noPerson('US packaged foods by barcode, from USDA (LP-528), no account.'),
  meal_guess_settings: noPerson('One row: which model the meal guess uses.'),
  meal_guess_daily: noPerson('Meal guesses a day by model: counts, tokens and cost, never a person.'),
  meal_guess_counts: machinery,
  meal_guess_runs: owned,
  entitlements: { kind: 'owned' },
  ai_settings: noPerson('One row: the AI settings per tier.'),
  ai_settings_log: noPerson('Changes to the AI settings: who changed them (the developer), never a person’s data.'),
  ai_usage: owned,
  coach_credit_lots: owned,
  meal_scans: owned,
  billing_customers: owned,
  store_subscriptions: owned,
  // LP-287: payments and refunds queued for Trybe (creator attribution). Deleted with the account;
  // not exported: the visitor ID is never shown to anyone (spec 062).
  trybe_orders: machinery,
  // LP-341: Plus payments and refunds of an account that came through a creator link with no
  // visitor ID, kept for the creator's Manual Bonus and never sent anywhere. Deleted with the account.
  code_payments: machinery,
  verification_requests: owned,
  ai_chat_messages: owned,
  ai_memories: owned,
  ai_chat_settings: owned,
  ai_day_counts: machinery,
  ai_photo_times: machinery,
  ai_daily: noPerson('AI calls by day, model and feature: counts, tokens and cost, never a person.'),
  ai_quality: noPerson('How often meal guesses are corrected, by day and model: counts only.'),
};

/** Collections whose rows may point at stored files that go with the account. */
export const FILE_COLLECTIONS = ['post_media', 'foods', 'food_brands', 'exercises', 'training_machines', 'training_plans', 'social_profiles', 'food_posts', 'meal_scans', 'ai_chat_messages', 'workout_sessions', 'progress_photos', 'known_image_matches', 'wishes', 'feedback', 'spend_receipts'] as const;
