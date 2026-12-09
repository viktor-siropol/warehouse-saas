import type { components } from "@/generated/openapi";

type Schemas = components["schemas"];

export type AuthMembership =
  Schemas["AuthMembershipDto"];

export type MembershipRole =
  AuthMembership["role"];

export type AuthUser =
  Schemas["AuthUserDto"];

export type AuthTokens =
  Schemas["AuthTokensDto"];

export type AuthResponse =
  Schemas["AuthResponseDto"];

export type AuthActionState = {
  error: string | null;
};
