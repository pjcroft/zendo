import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { fetchWithAppSurface } from "@/lib/app-surface";

const skillRows = z.array(z.object({ name: z.string(), info: z.string(), on: z.boolean() }));
const skillsState = z.object({ tierA: skillRows, tierB: skillRows, extras: skillRows, parked: skillRows });
export type SkillsState = z.infer<typeof skillsState>;

export function useSkillsState(open: boolean) {
  return useQuery({
    queryKey: ["cloudroom-skills-state"],
    enabled: open,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetchWithAppSurface("/api/v1/cloudroom/skills", { signal });
      if (!response.ok) throw new Error("Skills unavailable");
      return skillsState.parse(await response.json());
    },
  });
}
