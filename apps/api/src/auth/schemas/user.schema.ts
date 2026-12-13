import { watchAccounts } from '../../access/kept-accounts';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { FeatureAccess } from '@life-portal/shared-types';
import { HydratedDocument } from 'mongoose';
import { baseSchemaOptions } from '../../common/mongoose';

/** LP-287 / LP-331: where a new account came from. Either part may be missing, never both. */
export interface UserAttribution {
  trybeVid?: string;
  /** When the account was made with it (absent when only later clicks were recorded). */
  at?: Date;
  trybeCode?: string;
  clickedAt?: Date;
  /** LP-355: `bio` when that click came through the creator's bio link (`/c/<name>`). */
  via?: 'bio';
  /**
   * LP-333: creator links opened while signed in, with marketing consent, as spans of clicks of
   * one code (`addLaterClick()`): at most 20, none older than 400 days. Used only so a creator's
   * bonus never pays for a payment Trybe credited after a later click.
   */
  clicks?: { code: string; from: Date; to: Date }[];
}

@Schema({
  ...baseSchemaOptions,
  collection: 'users',
  toJSON: {
    ...(baseSchemaOptions.toJSON as object),
    // Belt and braces: even if a controller returns a raw user, no hash leaves the process.
    transform: (doc, ret: Record<string, unknown>) => {
      const base = (
        baseSchemaOptions.toJSON as {
          transform: (
            d: unknown,
            r: Record<string, unknown>,
          ) => Record<string, unknown>;
        }
      ).transform;
      const out = base(doc, ret);
      delete out['passwordHash'];
      delete out['refreshTokenHash'];
      // LP-287: the creator attribution is never in any response.
      delete out['attribution'];
      return out;
    },
  },
})
export class User {
  @Prop({
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    index: true,
  })
  email!: string;

  @Prop({ required: true, trim: true })
  name!: string;

  /**
   * Absent for an account made with Google (issue #28) until a password is added through
   * "Forgot password". Sign-in, change and unlink all handle that.
   */
  @Prop({ select: false })
  passwordHash?: string;

  /**
   * @deprecated Never read since issue #27; sessions live in `auth_sessions`. It was a bcrypt
   * hash, and bcrypt only reads 72 bytes, which every refresh token of one user shared, so it
   * could not revoke anything. Kept in the schema only so sign-in can `$unset` it.
   */
  @Prop({ select: false })
  refreshTokenHash?: string;

  @Prop({ type: [String], default: ['owner'] })
  roles!: string[];

  // Missing on legacy accounts; resolved as internal without changing stored data.
  // Spec 049: `team` is the testers and developers who work on the app with its owner.
  /**
   * Spec 059: where the account came from (the first public page's source group and campaign
   * tags), set once just after it was made. Never shown per person; deleted with the account.
   */
  @Prop({ type: Object }) arrival?: { group: string; source?: string; medium?: string; campaign?: string };

  /**
   * LP-287 (spec 062): the Trybe visitor ID the browser had when the account was made, so the
   * creator who sent the person is credited for their Plus payments. Set only at creation, never
   * changed; never shown to anyone and never in a response (`select: false`, and `toJSON` drops
   * it). Deleted with the account row.
   *
   * LP-331: with it, the creator link's code (`?trybe=<code>`, one approved video) and when it was
   * last clicked before sign-up, so a creator is paid a Manual Bonus for the payments Trybe does
   * not credit (`docs/modules/creators.md`). Same rules: at creation only, never in a response.
   *
   * LP-333: the one later change is `clicks`, the creator links the signed-in person opened since
   * (`TrybeService.recordClick()`); the sign-up fields above never change.
   */
  @Prop({ type: Object, select: false }) attribution?: UserAttribution;

  @Prop({ type: String, enum: ['production', 'internal', 'team'] })
  cohort?: 'production' | 'internal' | 'team';

  @Prop({ type: Object, default: {} })
  featureOverrides?: Partial<FeatureAccess>;

  @Prop()
  lastLoginAt?: Date;

  /**
   * When the person proved they read this address (issue #27): a verification link, or a
   * password reset, which needs the inbox too. Missing on every account made before #27, which
   * is never blocked for it. Linking another sign-in method (#28) requires it.
   */
  @Prop()
  emailVerifiedAt?: Date;

  /**
   * Spec 040: a page is an account nobody signs in to. `kind` is absent for a person. A page has
   * no password and no sign-in identity; its `email` is a reserved address that cannot receive
   * mail, there only because the field is required and unique.
   */
  @Prop({ type: String, enum: ['page'] })
  kind?: 'page';

  /** A page's managers: the people who may act as it (spec 045: up to 10). */
  @Prop({ type: [String], default: undefined })
  managers?: string[];

  /** The person who created the page. What their page limit counts, even after a handover. */
  @Prop()
  createdBy?: string;

  /** Spec 045: the page's owner once ownership was handed over; absent: its creator. */
  @Prop()
  ownerId?: string;

  /** The app's own page, set by the owner. */
  @Prop()
  official?: boolean;

  /** Run with AI, as a manager declared. */
  @Prop()
  aiManaged?: boolean;

  /** LP-94, on the developer or a team member: pay for real instead of through Paddle's sandbox. */
  @Prop()
  billingLive?: boolean;

  /** On a person: how many pages they may create. Absent: the default; -1: no limit. */
  @Prop()
  pageLimit?: number;

  /** Spec 041, on a page: switched off by its manager. Hidden everywhere, nothing deleted. */
  @Prop()
  disabledAt?: Date;

  /** Spec 041, on a person: whether a linked AI assistant may act as the pages they marked "run with AI". */
  @Prop()
  assistantPages?: boolean;

  /** Spec 041, on a person: the owner's override of the assistant's daily caps, per kind. Absent: the defaults. */
  @Prop({ type: Object })
  assistantCaps?: Record<string, number>;

  /**
   * When the person agreed to the terms, privacy policy and community rules, and to their health
   * information being stored, and which dated version (`LEGAL_VERSION`). Absent on accounts made
   * before 2026-11-22, by invitation.
   */
  @Prop()
  agreedAt?: Date;

  @Prop({ maxlength: 20 })
  agreedVersion?: string;

  /**
   * When the person confirmed at sign-up that they are old enough for LifePortal: 16 or older
   * (owner, 2026-12-08; named while the minimum was briefly 18). Absent on accounts made before
   * the tick existed.
   */
  @Prop()
  adultConfirmedAt?: Date;

  /**
   * Spec 039: set by the reviewer. A suspended account cannot sign in, has no session, and
   * every feature reads as off for it, so nothing it posted is shown to anyone.
   */
  @Prop()
  suspendedAt?: Date;

  @Prop({ maxlength: 200 })
  suspendedReason?: string;

  /** Spec 045: a page suspended because none of its managers can act; restored with one of them. */
  @Prop()
  suspendedForManagers?: boolean;
}

export type UserDocument = HydratedDocument<User>;
export const UserSchema = SchemaFactory.createForClass(User);
// LP-397: what an account may use is kept for a few seconds; any write here drops it at once.
watchAccounts(UserSchema);
UserSchema.index({ managers: 1 }, { sparse: true });
UserSchema.index({ createdBy: 1 }, { sparse: true });
// LP-373: the pages, a few rows among all accounts (suggested pages, on every Home).
UserSchema.index({ kind: 1 }, { partialFilterExpression: { kind: 'page' } });
