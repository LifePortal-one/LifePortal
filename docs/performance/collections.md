# Collections and indexes (LP-357, part 2)

133 collections, 425 indexes counting `_id` (measured, local, after a full start at `96f19f74`).
`u` unique, `p` partial, `s` sparse; `-1` is descending; `_id` is left out. "Not exercised" means no
command of the integration suite or the hot requests touched the collection. A whole read of a small
configuration table, an admin report or an account deletion counts as fine. The findings are in
[`audit.md`](audit.md): PERF-037 added indexes (LP-373) and PERF-038 dropped the ones that only cost (LP-379).

| Collection | Indexes | Verdict |
|---|---|---|
| `ai_chat_messages` | `{userId, _id -1}` `{photoUntil}` s | PERF-038: the ones that only cost are gone (LP-379) |
| `ai_chat_settings` | `{userId}` u | fine |
| `ai_daily` | `{day, model, feature}` u | fine |
| `ai_day_counts` | `{userId, day}` u `{day, photos}` | fine |
| `ai_memories` | `{userId}` | fine |
| `ai_photo_times` | `{userId, createdAt}` `{createdAt}` | fine |
| `ai_quality` | `{day, model}` u | fine |
| `ai_settings` | `{key}` u | fine |
| `ai_settings_log` | none | fine |
| `ai_usage` | `{userId, month}` u `{month}` | fine |
| `assistant_settings` | `{key}` u | fine |
| `auth_email_tokens` | `{tokenHash}` u `{expiresAt}` `{userId, purpose, usedAt}` | PERF-038: the ones that only cost are gone (LP-379) |
| `auth_rate_limits` | `{key}` u `{expiresAt}` | fine |
| `auth_sessions` | `{tokenHash}` u `{expiresAt}` `{userId, revokedAt}` | PERF-038: the ones that only cost are gone (LP-379) |
| `badge_awards` | `{userId, badgeId, tier}` u `{userId, createdAt -1}` | fine |
| `badge_selections` | `{userId}` u | fine |
| `billing_customers` | `{userId}` u `{customerId}` u | PERF-037: add `{subscriptionId}` |
| `board_contributions` | `{boardId}` `{userId, boardId, date -1}` | PERF-038: the ones that only cost are gone (LP-379) |
| `board_notes` | `{userId}` `{boardId}` | fine |
| `board_people` | `{userId}` `{boardId}` `{attentionState}` | fine |
| `board_tasks` | `{boardId}` `{status}` `{userId, boardId, status, priority}` | PERF-038: the ones that only cost are gone (LP-379) |
| `board_wins` | `{userId}` `{boardId}` | fine |
| `bank_texts` | `{userId, receivedAt -1}` | fine |
| `spend_sort_runs` | `{userId, createdAt -1}` | fine |
| `boards` | `{userId, key}` u | PERF-038: the ones that only cost are gone (LP-379) |
| `cash_balances` | `{asOf}` `{userId, asOf -1}` | PERF-038: the ones that only cost are gone (LP-379) |
| `challenges` | `{groupId}` `{participants.userId}` | a whole read for its schedules; small (part 4) |
| `cheat_meals` | `{userId, order}` | PERF-038: the ones that only cost are gone (LP-379) |
| `coach_credit_lots` | `{provider, purchaseId}` u `{userId, expiresOn}` | fine |
| `code_payments` | `{userId}` `{paymentId}` u `{kind, orderId, refundId}` u | fine |
| `conversations` | `{memberIds}` `{pair}` u p | fine |
| `creator_applications` | `{userId}` u `{status}` `{bioName}` u s `{bioOldNames.name}` | fine |
| `creator_bonuses` | `{requestId}` u `{creatorId}` `{paymentIds}` u | fine |
| `creator_settings` | `{key}` u | fine |
| `dev_mail` | `{to}` `{expiresAt}` | fine |
| `entitlements` | `{userId}` u | fine |
| `error_events` | `{day, fingerprint}` u `{expiresAt}` | fine |
| `espp_plans` | `{userId}` | fine |
| `exercises` | `{userId, postImportKey}` p `{seedKey}` u p `{userId, archived, name}` `{searchName}` | fine; scans only while a new database is seeded |
| `expenses` | `{userId}` `{linkedLoanId}` `{linkedPersonalPlanId}` | fine |
| `feature_policies` | `{cohort}` u | fine |
| `feed_feedback` | `{userId, kind, targetId}` u | fine |
| `feed_metric_keys` | `{key}` u `{owner}` `{expiresAt}` | not exercised; indexes read only |
| `feed_metrics_daily` | `{day, postId}` u `{expiresAt}` | not exercised; indexes read only |
| `feed_preferences` | `{userId}` u | fine |
| `feedback` | `{userId}` `{createdAt -1}` | fine |
| `follows` | `{pageId}` `{followerId, pageId}` u | fine |
| `food_brands` | `{userId, key}` u | fine |
| `food_posts` | `{userId, requestId}` u `{userId, createdAt -1, _id -1}` `{repostOf, createdAt -1}` s | PERF-037: replace `{audience, deleted, createdAt -1, _id -1}` with `{audience, createdAt -1, _id -1}`; PERF-038: the ones that only cost are gone (LP-379) |
| `foods` | `{userId, name}` `{userId, postImportKey}` u p `{userId, favourite -1}` `{userId, barcode}` s | PERF-037: add `{sourceRef}`; PERF-038: the ones that only cost are gone (LP-379) |
| `for_you_sessions` | `{userId}` u `{expiresAt}` | fine |
| `fx_rate_history` | `{base}` u | fine |
| `idempotency_keys` | `{userId, key}` u `{expiresAt}` | fine |
| `income_sources` | `{userId}` | fine |
| `ingest_tokens` | `{userId}` | fine |
| `known_image_matches` | `{userId}` `{reportedAt, foundAt -1}` | fine |
| `loan_payments` | `{loanId}` `{userId, loanId, date -1}` | PERF-038: the ones that only cost are gone (LP-379) |
| `loans` | `{status}` `{userId, status, priority}` | PERF-038: the ones that only cost are gone (LP-379) |
| `mcp_oauth_clients` | `{clientId}` u | not exercised; indexes read only |
| `mcp_oauth_credentials` | `{key}` u `{expiresAt}` `{userId, grantId}` | fine |
| `meal_entries` | `{userId, day, slot}` `{userId, foodId, day}` | PERF-038: the ones that only cost are gone (LP-379) |
| `meal_guess_counts` | `{userId, day}` u | fine |
| `meal_guess_daily` | `{day, model}` u | fine |
| `meal_guess_runs` | `{userId, createdAt -1}` | fine |
| `meal_guess_settings` | `{key}` u | fine |
| `meal_plans` | `{userId, name}` `{userId, postImportKey}` u p | PERF-038: the ones that only cost are gone (LP-379) |
| `meal_scans` | `{userId, _id -1}` `{photoUntil}` | PERF-038: the ones that only cost are gone (LP-379) |
| `messages` | `{conversationId, senderId, requestId}` u `{conversationId, _id -1}` `{senderId, createdAt -1}` `{conversationId, reactedAt}` s | the admin report scans by date; hot reads are fine |
| `notification_deliveries` | `{recipientId, type, collapseKey}` u `{lastSentAt}` | fine |
| `notification_preferences` | `{userId}` u | fine |
| `nutrition_health` | `{userId}` u | PERF-037: add `{deviceKeys.hash}` |
| `nutrition_health_days` | `{userId, connectionId, day}` u | fine |
| `nutrition_profiles` | `{userId}` u | fine |
| `oauth_flows` | `{keyHash}` u `{expiresAt}` | fine |
| `page_assistant_actions` | `{pageId, kind, day}` `{pageId, createdAt -1}` `{createdAt}` | fine |
| `page_invites` | `{personId}` `{pageId, personId}` u `{expiresAt}` | fine |
| `page_scheduled_actions` | `{status, runAt}` `{pageId, runAt}` `{doneAt}` s | fine |
| `personal_plans` | `{userId}` `{status}` | fine |
| `post_comment_likes` | `{commentId, userId}` u `{postId}` `{userId}` | fine |
| `post_comments` | `{postId, userId, requestId}` u `{postId, deleted, _id -1}` `{userId, createdAt -1}` `{parentUserId, createdAt -1}` s | fine |
| `post_likes` | `{postId, userId}` u `{userId, createdAt -1}` | fine |
| `post_media` | `{userId, createdAt -1}` `{postId}` s | fine |
| `post_reports` | `{userId, postId}` u | PERF-038: the ones that only cost are gone (LP-379) |
| `post_view_keys` | `{key}` u `{expiresAt}` | fine |
| `post_views_daily` | `{postId, day}` u `{pageId, day}` `{expiresAt}` | fine |
| `programmes` | `{userId}` | fine |
| `progress_analyses` | `{userId}` | fine |
| `progress_photos` | `{userId, day -1, _id -1}` `{userId, angle, day -1}` | PERF-038: the ones that only cost are gone (LP-379) |
| `progress_settings` | `{userId}` u | fine |
| `push_devices` | `{endpoint}` u `{userId, lastUsedAt -1}` | PERF-038: the ones that only cost are gone (LP-379) |
| `repayment_plans` | `{userId}` `{loanId}` `{linkedExpenseId}` | fine |
| `saved_meals` | `{userId, postImportKey}` u p `{userId, name}` | PERF-038: the ones that only cost are gone (LP-379) |
| `security_events` | `{userId}` `{expiresAt}` `{type, at -1}` | fine |
| `sellable_items` | `{userId}` `{status}` `{allocateToLoanId}` | fine |
| `signup_codes` | `{email}` u `{expiresAt}` | fine |
| `site_counts_daily` | `{day, metric, key}` u `{expiresAt}` | fine |
| `social_connections` | `{pair}` u `{lowId}` `{highId}` | fine |
| `social_profiles` | `{userId}` u `{username}` u | PERF-037: add `{kind, userId}` partial; PERF-038: the ones that only cost are gone (LP-379) |
| `spend_payments` | `{day}` `{userId, day}` | PERF-038: the ones that only cost are gone (LP-379) |
| `stock_fundamentals` | `{symbol}` u | fine |
| `stock_lots` | `{userId}` `{symbol}` `{allocateToLoanId}` | fine |
| `stock_price_history` | `{symbol}` u | fine |
| `stock_quotes` | `{symbol}` u | fine |
| `stock_targets` | `{userId, symbol}` u | PERF-038: the ones that only cost are gone (LP-379) |
| `store_subscriptions` | `{userId}` u | fine |
| `subscription_events` | `{day}` | fine |
| `sync_health_daily` | `{day, metric, key}` u `{expiresAt}` | fine |
| `team_commits` | `{sha}` u `{taskNumbers}` | fine |
| `team_counters` | `{key}` u | fine |
| `team_epics` | `{key}` u | fine |
| `team_settings` | `{key}` u | fine |
| `team_task_comments` | `{taskId}` | fine |
| `team_tasks` | `{number}` u `{status}` `{blockedById}` | PERF-037: add `{foundInId}` |
| `theme_settings` | `{key}` u | not exercised; indexes read only |
| `themes` | none | not exercised; indexes read only |
| `tournament_entries` | `{userId, exerciseId, season}` u `{season, exerciseId, category}` `{expireAt}` | fine |
| `tournament_groups` | `{season, exerciseId, category, index}` u `{expireAt}` | fine |
| `tournament_locks` | `{season, exerciseId, category}` u `{expireAt}` | not exercised; indexes read only |
| `tournament_reminders` | `{season}` u `{expireAt}` | not exercised; indexes read only |
| `training_external_workouts` | `{userId, provider, healthId}` u `{userId, day}` | PERF-038: the ones that only cost are gone (LP-379) |
| `training_machines` | `{userId, archived, name}` `{userId, exerciseIds}` | fine |
| `training_plans` | `{userId, archived, updatedAt -1}` `{seedKey}` u p `{userId, requestId}` u p `{userId, workouts.exercises.exerciseId}` `{userId, postImportKey}` p | fine |
| `training_profiles` | `{userId}` u | fine |
| `trybe_link_visits` | `{day, code}` u `{code}` | fine |
| `trybe_orders` | `{userId}` `{kind, orderId, refundId}` u `{status, nextAt}` | fine |
| `user_identities` | `{provider, subject}` u `{userId, provider}` u | fine |
| `user_settings` | `{userId}` u | fine |
| `users` | `{email}` u `{managers}` s `{createdBy}` s | PERF-037: add `{kind}` partial |
| `verification_requests` | `{userId}` u `{status}` | fine |
| `weigh_ins` | `{userId, day}` u | PERF-038: the ones that only cost are gone (LP-379) |
| `workout_exercises` | `{userId, requestId}` u `{sessionId, order}` `{userId, exerciseId, createdAt -1}` | fine |
| `workout_sessions` | `{userId, requestId}` u `{userId}` u p `{userId, day -1, startedAt -1}` `{userId, plan.planId, day -1}` `{userId, planUpdate.planId, day -1}` p | fine |
| `workout_sets` | `{userId, requestId}` u `{workoutExerciseId, order}` `{userId, exerciseId, loggedAt -1}` `{userId, sessionId}` | fine |
| `world_food_imports` | `{key}` u | fine |
| `world_foods` | `{source, ref}` u `{barcode}` s `{words, uses -1}` | admin and import reads scan it (part 4) |
