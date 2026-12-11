/** The terminal font, subset to what the site draws (src/lib/fonts.ts). */
import type { APIRoute, GetStaticPaths } from "astro";
import { FONTS, subset } from "@/lib/fonts";

export const getStaticPaths = (() =>
  FONTS.map((f) => ({ params: { file: f.file } }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ params }) =>
  new Response(new Uint8Array(await subset(params.file ?? "")), {
    headers: { "Content-Type": "font/woff2" },
  });
