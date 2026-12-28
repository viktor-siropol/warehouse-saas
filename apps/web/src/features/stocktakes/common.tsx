import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const field = "min-h-9 rounded-md border bg-background px-3 py-1 text-sm shadow-xs";
export const date = (value: string) => new Date(value).toISOString().slice(0, 16).replace("T", " ") + " UTC";
export const words = (value: string) => value.toLowerCase().replaceAll("_", " ");
export function Status({ value }: { value: string }) {
  return <Badge variant={value === "RECONCILED" ? "default" : "secondary"} className="uppercase">{words(value)}</Badge>;
}
export function Pager({ path, index, size, more, name, extra = {} }: {
  path: string; index: number; size: number; more: boolean; name: string; extra?: Record<string, string>;
}) {
  const url = (n: number) => path + "?" + new URLSearchParams({ ...extra, [name]: String(n) });
  if (!index && !more) return null;
  return <div className="flex items-center justify-end gap-3 text-sm">
    {index > 0 && <Button asChild variant="outline"><Link href={url(Math.max(0, index-size))}>Previous</Link></Button>}
    Page {Math.floor(index / size) + 1}
    {more && <Button asChild variant="outline"><Link href={url(index+size)}>Next</Link></Button>}
  </div>;
}
