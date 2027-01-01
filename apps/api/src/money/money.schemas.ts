import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ACCOUNT_ROLES, PLAN_GIVES, SPEND_BANKS, SUPPORTED_CURRENCIES } from '@life-portal/shared-types';
import { baseSchemaOptions, centsField, dayField, requiredCentsField, requiredDayField } from '../common/mongoose';

/** What the person said an account held. A balance now is derived from it, never stored (FR-001). */
@Schema({ _id: false })
export class AccountFigureSub {
  @Prop({ required: true, enum: SUPPORTED_CURRENCIES }) currency!: string;
  @Prop(requiredCentsField) amountCents!: number;
  @Prop({ required: true }) at!: string;
}
const AccountFigureSchema = SchemaFactory.createForClass(AccountFigureSub);

@Schema({ ...baseSchemaOptions, collection: 'money_accounts' })
export class MoneyAccount {
  @Prop({ required: true, index: true }) userId!: string;
  @Prop({ required: true, trim: true, maxlength: 60 }) name!: string;
  @Prop({ enum: SPEND_BANKS }) bank?: string;
  @Prop({ required: true, enum: ACCOUNT_ROLES }) role!: string;
  /** Last four digits only. */
  @Prop({ type: [String], default: [] }) cards!: string[];
  @Prop({ type: [AccountFigureSchema], default: [] }) figures!: AccountFigureSub[];
  @Prop({ min: 0, max: 1 }) yearlyRate?: number;
}
export const MoneyAccountSchema = SchemaFactory.createForClass(MoneyAccount);

/** A purpose for saved money. What it holds is the sum of its moves, never stored (FR-003). */
@Schema({ ...baseSchemaOptions, collection: 'savings_pots' })
export class SavingsPot {
  @Prop({ required: true, index: true }) userId!: string;
  @Prop({ required: true, trim: true, maxlength: 60 }) name!: string;
  @Prop({ required: true, enum: SUPPORTED_CURRENCIES }) currency!: string;
  @Prop(centsField) targetCents?: number;
  @Prop({ min: 1, max: 60 }) targetMonths?: number;
  @Prop(dayField) by?: string;
  @Prop() accountId?: string;
  @Prop({ required: true, default: 0 }) order!: number;
}
export const SavingsPotSchema = SchemaFactory.createForClass(SavingsPot);

@Schema({ ...baseSchemaOptions, collection: 'pot_moves' })
export class PotMove {
  @Prop({ required: true }) userId!: string;
  @Prop({ required: true }) potId!: string;
  /** Negative when taken out, so not the shared cents field, which is never below zero. */
  @Prop({ required: true, validate: { validator: Number.isInteger, message: 'Money is whole cents' } }) amountCents!: number;
  @Prop({ required: true, enum: SUPPORTED_CURRENCIES }) currency!: string;
  @Prop(requiredDayField) day!: string;
  @Prop() paymentId?: string;
}
export const PotMoveSchema = SchemaFactory.createForClass(PotMove);
PotMoveSchema.index({ userId: 1, potId: 1 });

@Schema({ _id: false })
export class PlanLineSub {
  @Prop({ required: true }) id!: string;
  @Prop({ required: true, enum: ['pot', 'debt', 'stocks'] }) to!: string;
  @Prop() targetId?: string;
  @Prop({ required: true, enum: PLAN_GIVES }) give!: string;
  @Prop(centsField) cents?: number;
  @Prop({ min: 1, max: 100 }) pct?: number;
  @Prop({ min: 1, max: 60 }) upToMonths?: number;
}
const PlanLineSchema = SchemaFactory.createForClass(PlanLineSub);

/** One row a person: the plan as they changed it (no lines: the starting plan), and the coach's consent. */
@Schema({ ...baseSchemaOptions, collection: 'payday_plan' })
export class PaydayPlanRow {
  @Prop({ required: true, unique: true }) userId!: string;
  @Prop({ type: [PlanLineSchema], default: undefined }) lines?: PlanLineSub[];
  /** What the lines' fixed amounts are in: the currency shown may change after them (LP-604). */
  @Prop({ enum: SUPPORTED_CURRENCIES }) currency?: string;
  /** When they agreed to their figures going to the AI (FR-011). */
  @Prop() coachConsentAt?: string;
  /** LP-615: daily life a month, when they set it. Absent: their real average. */
  @Prop(centsField) lifeCents?: number;
  @Prop({ enum: SUPPORTED_CURRENCIES }) lifeCurrency?: string;
  /** The last day the evening reminder was sent for. */
  @Prop() remindedDay?: string;
}
export const PaydayPlanSchema = SchemaFactory.createForClass(PaydayPlanRow);
