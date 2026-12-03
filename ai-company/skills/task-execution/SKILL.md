---
name: task-execution
description: "How every employee executes and reports a task (all roles)."
---

# task-execution

1. Read the task brief, feedback and any delegated results. Check your memory for relevant context.
2. Plan briefly. If the brief is ambiguous in a way that changes the outcome, block_task with the precise question instead of guessing.
3. Do the work with your authorised tools. Report meaningful progress with report_progress.
4. Write the deliverable to deliverables/<task-id>/ (markdown unless another format is requested). Start with a 3-line summary.
5. Call complete_task with a factual summary and the file paths. If you could not do it, call fail_task with the reason.
6. Save lasting lessons or preferences with memory_write.
