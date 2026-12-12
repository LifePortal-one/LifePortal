import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { MEDIA_KINDS, type MediaKind } from '@life-portal/shared-types';
import { baseSchemaOptions } from '../common/mongoose';

/**
 * The upload ledger. A row is created when an upload link is handed out and is pending until a
 * post claims it (`postId`). Pending rows older than a day are deleted with their files.
 */
@Schema({ ...baseSchemaOptions, collection: 'post_media' })
export class MediaUploadRecord {
  @Prop({ required: true }) userId!: string;
  @Prop({ type: String, enum: MEDIA_KINDS, required: true }) kind!: MediaKind;
  @Prop({ required: true }) key!: string;
  @Prop() posterKey?: string;
  @Prop() posterBytes?: number;
  /** LP-380: a photo's smaller copies, uploaded beside it. Deleted with it. */
  @Prop() feedKey?: string;
  @Prop() feedBytes?: number;
  @Prop() tileKey?: string;
  @Prop() tileBytes?: number;
  @Prop({ required: true }) contentType!: string;
  @Prop({ required: true }) bytes!: number;
  @Prop({ required: true }) width!: number;
  @Prop({ required: true }) height!: number;
  @Prop() durationMs?: number;
  @Prop() postId?: string;
  /** The create request that claimed it, so a retried publish finds its own media again. */
  @Prop() requestId?: string;
  /**
   * Spec 041: the upload link was handed to an assistant, not a browser. Such a file was not
   * re-encoded on a device, so it may not be attached until the server has looked inside it
   * (`checkedAt`): a real JPEG, its true size, descriptive metadata removed.
   */
  @Prop() viaAssistant?: boolean;
  @Prop() checkedAt?: Date;
  createdAt!: Date;
}
export const MediaUploadSchema = SchemaFactory.createForClass(MediaUploadRecord);
MediaUploadSchema.index({ userId: 1, createdAt: -1 });
MediaUploadSchema.index({ postId: 1 }, { sparse: true });
// The hourly clean-up of uploads never attached. Not partial: Mongo refuses an index on a field
// being absent, so the partial one written here before was never built (LP-376).
MediaUploadSchema.index({ createdAt: 1 });
