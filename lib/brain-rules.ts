// The chat's logging rules, loaded when needed (docs/chat-redesign-plan.md,
// Phase 2). The core prompt is about the owner and how to talk with them; the
// detailed rules for each kind of record come from get_rules. Code makes sure
// they're read: a drafting tool refuses until its area's rules are in context
// (this turn, or a recent reply's lookups).
import { tool, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { Turn } from "./brain";

export const RULE_AREAS = ["meals", "workouts", "checkins", "ailments", "exercises", "feedback", "call"] as const;
export type RuleArea = (typeof RULE_AREAS)[number];

export const RULE_AREA_ABOUT: Record<RuleArea, string> = {
  meals: "drafting and fixing meals, caffeine and sugar, daily targets",
  workouts: "drafting workouts, muscles and intensity, watch matching, ignoring recordings, zone goals",
  checkins: "check-ins, journal entries, habits",
  ailments: "illness, injury and pain",
  exercises: "named lifts, top sets and exercise goals, and questions about maxes, estimated maxes and what to attempt",
  feedback: "app bugs, ideas and changes",
  call: "revising today's training call and the week's plan"
};

// Which area's rules each drafting tool needs.
export const RULE_GATES: Record<string, RuleArea> = {
  draft_meal: "meals",
  draft_workout: "workouts",
  draft_ignore_workout: "workouts",
  draft_zone_goals: "workouts",
  draft_journal: "checkins",
  draft_habits: "checkins",
  draft_habit: "checkins",
  draft_ailment: "ailments",
  draft_exercise: "exercises",
  draft_top_set: "exercises",
  draft_exercise_goal: "exercises",
  draft_feedback: "feedback",
  submit_call: "call"
};

// Areas whose rules a recent reply read in full (they're in its lookups).
export function rulesInHistory(history: readonly Turn[]): Set<RuleArea> {
  const loaded = new Set<RuleArea>();
  for (const turn of history) {
    if (!turn.fullLookups) continue;
    for (const lookup of turn.lookups ?? []) {
      if (lookup.tool !== "get_rules") continue;
      const areas = lookup.input.areas;
      if (Array.isArray(areas)) for (const area of areas) if ((RULE_AREAS as readonly string[]).includes(area)) loaded.add(area as RuleArea);
    }
  }
  return loaded;
}

function text(value: string) {
  return { content: [{ type: "text" as const, text: value }] };
}

export function rulesTool(rules: Record<RuleArea, string>, loaded: Set<RuleArea>) {
  return tool(
    "get_rules",
    `The rules for logging one or more kinds of record. Read an area before drafting in it or starting a check-in: ${RULE_AREAS.map((area) => `${area} (${RULE_AREA_ABOUT[area]})`).join("; ")}.`,
    { areas: z.array(z.enum(RULE_AREAS)).min(1) },
    async (args) => {
      for (const area of args.areas) loaded.add(area);
      return text(args.areas.map((area) => rules[area]).join("\n\n"));
    },
    { annotations: { readOnlyHint: true } }
  );
}

// A drafting tool that refuses until its area's rules have been read.
export function gated<T extends SdkMcpToolDefinition<any>>(definition: T, loaded: Set<RuleArea>): T {
  const area = RULE_GATES[definition.name];
  if (!area) return definition;
  return {
    ...definition,
    handler: async (args: unknown, extra: unknown) =>
      loaded.has(area)
        ? definition.handler(args as never, extra)
        : { ...text(`Read the ${area} rules first: call get_rules with areas ["${area}"], then call ${definition.name} again.`), isError: true }
  };
}
