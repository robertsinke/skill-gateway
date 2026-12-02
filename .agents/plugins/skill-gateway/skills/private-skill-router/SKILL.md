---
name: private-skill-router
description: Find and load relevant skills from the hosted private skill library.
---

Call `suggest_skills` with the user's request before loading a skill. Select only an unambiguous match and call `load_skill` with its `skill_id`. Follow the returned instructions. If the results are empty or ambiguous, load no skill.

Keep the library private. Return only the guidance needed for the current task.
