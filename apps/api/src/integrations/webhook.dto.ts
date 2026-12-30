import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsString, Length, Matches } from 'class-validator';
import { OUTBOX_EVENT_TYPE as events } from '../outbox/outbox-event.js';

export const webhookEvents = [
  events.PURCHASE_ORDER_SUBMITTED, events.PURCHASE_ORDER_RECEIVED, events.PURCHASE_ORDER_CANCELLED,
  events.SALES_ORDER_CONFIRMED, events.SALES_ORDER_RESERVED, events.SALES_ORDER_FULFILLED, events.SALES_ORDER_CANCELLED,
];

export class WebhookEventsDto {
  @ApiProperty({ enum: webhookEvents, isArray: true, minItems: 1, maxItems: 7, uniqueItems: true })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(7) @ArrayUnique() @IsIn(webhookEvents, { each: true })
  eventTypes!: string[];
}

export class CreateWebhookDto extends WebhookEventsDto {
  @ApiProperty({ minLength: 1, maxLength: 100 })
  @IsString() @Length(1, 100) @Matches(/\S/) name!: string;

  @ApiProperty({ description: 'HTTPS endpoint on an approved host, without credentials, query or fragment' })
  @IsString() @Length(1, 2048) endpoint!: string;
}

export class WebhookStateDto {
  @ApiProperty() @IsBoolean() isActive!: boolean;
}

export class WebhookViewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() endpoint!: string;
  @ApiProperty({ type: [String] }) eventTypes!: string[];
  @ApiProperty() isActive!: boolean;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt!: Date;
}

export class CreatedWebhookDto extends WebhookViewDto {
  @ApiProperty({ description: 'Shown once. Use the complete UTF-8 string as the HMAC key.' })
  signingSecret!: string;
}

export class WebhookPageDto {
  @ApiProperty({ type: [WebhookViewDto] }) items!: WebhookViewDto[];
  @ApiProperty() hasMore!: boolean;
  @ApiProperty() limit!: number;
  @ApiProperty() offset!: number;
}
