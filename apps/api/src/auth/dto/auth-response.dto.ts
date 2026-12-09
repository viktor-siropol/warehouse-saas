import { ApiProperty } from '@nestjs/swagger';

import { MembershipRole } from '../../generated/prisma/client.js';

import type {
  AuthMembership,
  AuthUser,
  AuthTokens,
  AuthResponse,
} from '../types/auth.type.js';

export class AuthOrganizationDto {
  @ApiProperty({ type: String })
  id!: string;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ type: String })
  slug!: string;
}

export class AuthMembershipDto implements AuthMembership {
  @ApiProperty({ type: String })
  id!: string;

  @ApiProperty({
    enum: MembershipRole,
    enumName: 'MembershipRole',
  })
  role!: MembershipRole;

  @ApiProperty({ type: () => AuthOrganizationDto })
  organization!: AuthOrganizationDto;
}

export class AuthUserDto implements AuthUser {
  @ApiProperty({ type: String })
  id!: string;

  @ApiProperty({
    type: String,
    format: 'email',
  })
  email!: string;

  @ApiProperty({ type: String })
  firstName!: string;

  @ApiProperty({ type: String })
  lastName!: string;

  @ApiProperty({
    type: () => AuthMembershipDto,
    isArray: true,
  })
  memberships!: AuthMembershipDto[];
}

export class AuthTokensDto implements AuthTokens {
  @ApiProperty({ type: String })
  accessToken!: string;

  @ApiProperty({ type: String })
  refreshToken!: string;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
  })
  accessTokenExpiresInSeconds!: number;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
  })
  refreshTokenExpiresInSeconds!: number;
}

export class AuthResponseDto implements AuthResponse {
  @ApiProperty({ type: () => AuthUserDto })
  user!: AuthUserDto;

  @ApiProperty({ type: () => AuthTokensDto })
  tokens!: AuthTokensDto;
}
