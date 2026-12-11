/**
 * What the site was built from: the registry index's sequence and each
 * plugin's group. The daily deploy (.github/workflows/deploy.yml) compares
 * the sequence with the registry's and only redeploys when it changed.
 */
import type { APIRoute } from "astro";
import { getRegistry } from "@/lib/registry";

export const GET: APIRoute = async () => {
  const { sequence, plugins } = await getRegistry();
  const body = {
    registry_sequence: sequence,
    plugins: plugins.map((p) => ({
      id: p.id,
      version: p.version,
      group: p.group,
      examples: p.examples.length,
    })),
  };
  return new Response(`${JSON.stringify(body, null, 2)}\n`, {
    headers: { "Content-Type": "application/json" },
  });
};
