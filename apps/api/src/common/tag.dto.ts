import { IsInt, IsMongoId, Max, Min } from 'class-validator';

/** LP-544: a tag by its place in the text. The server checks that the name there is the person's. */
export class TagDto {
  @IsMongoId() userId!: string;
  @IsInt() @Min(0) @Max(2000) start!: number;
  @IsInt() @Min(2) @Max(2000) length!: number;
}
