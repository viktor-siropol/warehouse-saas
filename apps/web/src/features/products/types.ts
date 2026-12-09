import type { components } from "@/generated/openapi";

type Schemas = components["schemas"];

export type Category = Pick<
  Schemas["CategoryResponseDto"],
  "id" | "name"
>;

export type Product = Schemas["ProductResponseDto"];

export type CreateProductInput =
  Schemas["CreateProductDto"];
