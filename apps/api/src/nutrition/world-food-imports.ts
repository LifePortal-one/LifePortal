import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { WorldImportStatus } from '@life-portal/shared-types';

/** Where an import has got to, so a restart or a rate limit carries on instead of starting over. */
@Schema({ collection: 'world_food_imports', timestamps: true, versionKey: false })
export class WorldFoodImportRow {
  @Prop({ required: true, unique: true }) key!: string;
  @Prop({ type: String, required: true, default: 'idle' }) status!: WorldImportStatus;
  @Prop({ default: 0 }) page!: number;
  /** LP-261, the everyday foods: how many have a photo, and which could not be found yet. */
  @Prop() photos?: number;
  @Prop({ type: [String], default: undefined }) missing?: string[];
  /** LP-370: everyday foods whose photo has not come yet, and hourly tries since the last one came. */
  @Prop({ type: [String], default: undefined }) waiting?: string[];
  @Prop() tries?: number;
  /** LP-370: which version of `EVERYDAY_FOODS` was applied, so a changed list is applied once. */
  @Prop() list?: string;
  @Prop({ default: 0 }) imported!: number;
  @Prop() error?: string;
}
export const WorldFoodImportSchema = SchemaFactory.createForClass(WorldFoodImportRow);
