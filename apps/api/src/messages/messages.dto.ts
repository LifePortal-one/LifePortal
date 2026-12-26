import { Transform, Type } from 'class-transformer';
import { TagDto } from '../common/tag.dto';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsISO8601,
  IsMongoId,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { GROUP_LIMITS, MAX_MESSAGE_LENGTH, MAX_MESSAGE_MEDIA } from '@life-portal/shared-types';

export class OpenConversationDto {
  @IsMongoId() userId!: string;
}

/** Exactly one of `text` or `postId`; or `mediaIds` (LP-84), with `text` as an optional caption. */
export class SendMessageDto {
  @IsUUID() requestId!: string;
  @ValidateIf((dto: SendMessageDto) => dto.postId === undefined && (dto.mediaIds === undefined || dto.text !== undefined))
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/, { message: 'Write a message.' })
  @MaxLength(MAX_MESSAGE_LENGTH)
  text?: string;
  @ValidateIf((dto: SendMessageDto) => dto.text === undefined && dto.mediaIds === undefined)
  @IsMongoId()
  postId?: string;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_MESSAGE_MEDIA) @IsMongoId({ each: true })
  mediaIds?: string[];
  /** LP-488: the message of this conversation it answers. */
  @IsOptional() @IsMongoId() replyToId?: string;
  /** LP-548: in a group, where its members' names are in the text. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => TagDto) tags?: TagDto[];
}

export class SyncDto {
  @IsOptional() @IsMongoId() after?: string;
  @IsOptional() @IsISO8601({ strict: true }) since?: string;
}

export class PageQueryDto {
  @IsOptional() @IsMongoId() before?: string;
}

export class MuteDto {
  @IsBoolean() muted!: boolean;
}

/** LP-85: forwarding a message into conversation `to`. */
export class ForwardMessageDto {
  @IsUUID() requestId!: string;
  @IsMongoId() to!: string;
}

/** LP-85: sending one of the person's meal scans. */
export class ShareScanDto {
  @IsUUID() requestId!: string;
  @IsMongoId() scanId!: string;
}

/** "Show when I'm online" (live presence and typing). */
export class OnlineSettingDto {
  @IsBoolean() show!: boolean;
}


/** Spec 057: a new group: its name (and emoji) and the creator's friends in it. */
export class CreateGroupDto {
  @IsString() @MaxLength(GROUP_LIMITS.title) title!: string;
  @IsOptional() @IsString() @MaxLength(16) emoji?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(GROUP_LIMITS.members - 1) @IsMongoId({ each: true }) memberIds!: string[];
  /** Spec 057: anyone in it may add and remove people. */
  @IsOptional() @IsBoolean() open?: boolean;
}

export class UpdateGroupDto {
  @IsOptional() @IsString() @MaxLength(GROUP_LIMITS.title) title?: string;
  @IsOptional() @IsString() @MaxLength(16) emoji?: string;
  @IsOptional() @IsBoolean() open?: boolean;
}

export class AddMembersDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(GROUP_LIMITS.members - 1) @IsMongoId({ each: true }) userIds!: string[];
}

/** LP-264: one emoji; checked again by the service. */
export class ReactionDto {
  @IsString() @MaxLength(16) emoji!: string;
}
