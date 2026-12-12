import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { NotificationType } from '@life-portal/shared-types';

/**
 * Three collections, each holding only facts (see data-model.md):
 * a device that can receive pushes, a member's choices, and when we last pushed something.
 * Activity and unread counts are derived on read and never stored here.
 */

@Schema({ collection: 'push_devices', timestamps: true, versionKey: false })
export class PushDevice {
  @Prop({ required: true }) userId!: string;
  /**
   * Capability URL for this device, or (LP-134) `fcm:<token>` for the Android app. Either way it
   * addresses one phone: never returned in a response or written to a log.
   */
  @Prop({ required: true, unique: true, maxlength: 1024 }) endpoint!: string;
  /** Web Push only. */
  @Prop({
    type: { p256dh: { type: String, required: true }, auth: { type: String, required: true } },
    _id: false,
  })
  keys?: { p256dh: string; auth: string };
  /** LP-134: absent for Web Push; `fcm` for the Android app; (LP-186) `apns` for the iPhone app. */
  @Prop({ type: String, enum: ['fcm', 'apns'] }) platform?: 'fcm' | 'apns';
  /** LP-186: an iPhone build from Xcode, whose token is for Apple's development push service. */
  @Prop() sandbox?: boolean;
  @Prop({ required: true, maxlength: 60 }) label!: string;
  @Prop({ required: true }) lastUsedAt!: Date;
  @Prop() lastSuccessAt?: Date;
  /**
   * Spec 045: the page this device is using the app as, as it last said (on start and on every
   * switch). Absent: the person. Only ever a page the device's person manages.
   */
  @Prop() actingAs?: string;
  createdAt!: Date;
}
export const PushDeviceSchema = SchemaFactory.createForClass(PushDevice);
PushDeviceSchema.index({ userId: 1, lastUsedAt: -1 });

/** No Mongo defaults on optional fields: a missing value must read as missing. */
@Schema({ collection: 'notification_preferences', timestamps: true, versionKey: false })
export class NotificationPreferencesRecord {
  @Prop({ required: true, unique: true }) userId!: string;
  @Prop() enabled?: boolean;
  @Prop({ type: Object }) types?: Partial<Record<NotificationType, boolean>>;
  @Prop() showCommentPreviews?: boolean;
  @Prop() showMessagePreviews?: boolean;
  @Prop() activitySeenAt?: Date;
  @Prop() offerDismissedAt?: Date;
  /** Spec 045: pages whose notifications reach this manager only while a device is using the app as them. */
  @Prop({ type: [String], default: undefined }) pagesWhileActing?: string[];
}
export const NotificationPreferencesSchema = SchemaFactory.createForClass(
  NotificationPreferencesRecord,
);

/** Collapse state only. Losing it at worst sends one extra notification. */
@Schema({ collection: 'notification_deliveries', versionKey: false })
export class NotificationDelivery {
  @Prop({ required: true }) recipientId!: string;
  @Prop({ required: true }) type!: string;
  @Prop({ required: true }) collapseKey!: string;
  @Prop({ required: true }) lastSentAt!: Date;
  @Prop({ required: true }) suppressed!: number;
  /**
   * LP-196: who the notification last shown on the phones was about, when, and how many others it
   * named ("and 2 others"). An undo by that person (an unlike, a deleted comment, an unsent
   * message) takes the notification back when it named no one else.
   */
  @Prop() shownActorId?: string;
  @Prop() shownAt?: Date;
  @Prop() shownOthers?: number;
}
export const NotificationDeliverySchema =
  SchemaFactory.createForClass(NotificationDelivery);
NotificationDeliverySchema.index(
  { recipientId: 1, type: 1, collapseKey: 1 },
  { unique: true },
);
NotificationDeliverySchema.index({ lastSentAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });
