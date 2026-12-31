// Everything the app can do, in one list (Dec 30, 2026): the chat reads it in
// every conversation, so it knows what exists, where it is, and what it can do
// itself. It had told the owner that features they built didn't exist.
// Add a line, or change one, whenever a feature ships, moves or goes.
// tests/app-features.test.ts fails for a server action, chat tool or page no
// line covers. It can't see a feature that adds none of those (a shortcut on
// another tab, a new estimate), so those are on whoever ships them.
export type AppFeature = {
  what: string;
  // Where they do it themselves; null when it's only in chat or runs on its own.
  where: string | null;
  // What you can do about it from chat.
  chat: string;
  tools?: string[];
  actions?: string[];
  pages?: string[];
};

export const APP_FEATURES: AppFeature[] = [
  // Food and drink
  { what: "Log meals", where: null, chat: "you draft it, they save", tools: ["draft_meal", "list_meals"], actions: ["saveDraftAction", "discardDraftAction"], pages: ["chat"] },
  { what: "Edit or delete a saved meal", where: "Today, tap the meal", chat: "you can edit, not delete", actions: ["updateMacroEntryAction", "deleteMacroEntryAction"] },
  { what: "Log or undo water", where: "Today, Nutrition card", chat: "you can read it (get_goals), not log it", tools: ["get_goals"], actions: ["addWaterAction", "undoWaterAction"], pages: ["page"] },
  { what: "Daily goals: calories, macros, water, caffeine and sugar limits", where: "Profile", chat: "you can read them, not change them", actions: ["saveGoalsAction"] },
  { what: "Weight", where: "Today, Nutrition card (every weigh-in)", chat: "you can read it; it comes from their scale's sync, nobody types it in", tools: ["get_health"] },
  // Training
  { what: "Log a workout, or correct a saved one in place", where: "Training, tap the workout to edit it", chat: "you can do both (draft_workout)", tools: ["draft_workout", "list_workouts"], actions: ["updateWorkoutSessionAction"], pages: ["training"] },
  { what: "Delete a logged workout", where: "Training, tap the workout, Edit, Delete", chat: "you can't", actions: ["deleteWorkoutSessionAction"] },
  { what: "Label a watch workout with what was trained", where: "Training's timeline, or the Label button on the workout in Today's timeline", chat: "you can (draft_workout)", actions: ["labelWorkoutAction"] },
  { what: "Zone minutes and strain for a workout without the watch, estimated from similar watch workouts", where: "counted on Today and Training", chat: "you give both when you draft one" },
  { what: "Ignore an accidental watch recording, or restore it", where: "Training, on the workout", chat: "you can (draft_ignore_workout)", tools: ["draft_ignore_workout"], actions: ["ignoreWorkoutAction"] },
  { what: "Combine overlapping watch recordings (duplicates fold on their own), or separate them", where: "Training, on the workout: Merge shows when another overlaps it, Separate when it's combined", chat: "you can't", actions: ["mergeWorkoutsAction", "separateWorkoutAction"] },
  { what: "Set how sore a muscle is, or clear it", where: "Training, body map, tap the muscle", chat: "you can't", actions: ["logSorenessAction", "deleteSorenessAction"] },
  { what: "Weekly goals for moderate, vigorous and peak zone minutes", where: "Training, zone card, Edit goals", chat: "you can (draft_zone_goals)", tools: ["draft_zone_goals"], actions: ["saveZoneGoalsAction"] },
  { what: "Muscles this week, with groin and hips needing one hit a week", where: "Training", chat: "you can read what was trained (list_workouts, get_body_state)" },
  { what: "Lifts: add one, log top sets, set goals, see progress", where: "Training, Lifts & goals, tap a lift for its page", chat: "you can do all of it", tools: ["list_exercises", "draft_exercise", "draft_top_set", "draft_exercise_goal"], actions: ["createLiftAction", "saveTopSetAction", "deleteTopSetAction", "saveLiftGoalAction"], pages: ["training/lifts/[id]"] },
  // How they are
  { what: "Sleep, Recovery and Strain scores, with 7-day trends", where: "Today, tap a score", chat: "you can read them (get_health)" },
  { what: "How they're doing and today's call", where: "Today's check-in card", chat: "you make the call each morning and can revise it", tools: ["get_body_state", "list_body_states", "submit_call"] },
  { what: "Journal", where: "Habits tab to read and edit; delete an entry on Today", chat: "you can write and edit entries, not delete", tools: ["draft_journal", "list_journal"], actions: ["updateJournalEntryAction", "deleteCheckinAction"] },
  { what: "Habits: log, fix or remove a log, and set up or stop one with its goals", where: "Habits", chat: "you can log, fix and set up", tools: ["draft_habits", "draft_habit", "list_habits", "list_habit_logs"], actions: ["logHabitAction", "setHabitDayAction", "updateHabitAction", "updateHabitLogAction", "deleteHabitLogAction"], pages: ["habits"] },
  { what: "Sick days, injuries and pain", where: null, chat: "you log and update them", tools: ["list_ailments", "draft_ailment"] },
  // The app itself
  { what: "Reminders: add, change, snooze an hour, done for today, and push on or off", where: "Habits, Reminders (snooze is also in the chat a notification opens)", chat: "you can see them (get_app_status), not change them", tools: ["get_app_status"], actions: ["saveReminderAction", "deleteReminderAction", "snoozeRemindersAction", "dismissRemindersAction", "savePushSubscriptionAction", "deletePushSubscriptionAction"] },
  { what: "Sync the watch now", where: "pull down from the top of any tab, or just open the app (on a computer, Refresh)", chat: "you can see when it last ran (get_app_status), not start it" },
  { what: "Profile: what you know about them, with its history and an interview", where: "Profile", chat: "you can read it and draft changes", tools: ["get_profile", "get_interview_guide", "draft_profile", "mark_profile_checked"], actions: ["saveProfileAction", "restoreProfileAction"], pages: ["profile", "memories"] },
  { what: "New chat, and undo on a remembered note", where: "the top of the chat, and on the note", chat: "theirs to tap", actions: ["newChatAction", "undoMemoryAction"] },
  { what: "Bugs and ideas for the app", where: null, chat: "you queue them and read the queue", tools: ["draft_feedback", "list_feedback"] },
  { what: "How the app works inside", where: null, chat: "you look it up", tools: ["get_app_docs"] }
];

// Behind the scenes: nothing to tell them about.
export const NOT_FEATURES = {
  tools: ["get_rules"],
  actions: ["loginAction", "logoutAction"],
  pages: ["privacy"]
};

export const featureLines = () =>
  APP_FEATURES.map((feature) => `- ${feature.what}. ${feature.where ? `Theirs: ${feature.where}. ` : ""}Chat: ${feature.chat}.`).join("\n");
