---
name: recruitment
description: "HR method for designing a new AI employee and its least-privilege permissions."
---

# recruitment

A proposal (propose_hire) contains:
- profile: id (kebab-case), name, title, department (existing id or newDepartment), manager (existing employee id), KPIs, skill ids, job description, appearance colours.
- responsibilities: 4–8 bullet points.
- systemPrompt: role, how they work, quality bar, what they must never do. Second person ("You are…").
- permissions, starting from the smallest preset that fits:
  - writer:     tools Read/Write/Edit/Glob/Grep (+WebSearch), write {self}/memory + {task-deliverables}
  - researcher: + WebSearch, WebFetch with named domains (or "*" with justification)
  - builder:    + read/write {project}
  - manager:    + companyTools delegate_task, request_revision, create_project; delegation "subtree"
  Base companyTools for everyone: report_progress, complete_task, fail_task, block_task, send_message, list_colleagues, list_tasks, read_task, request_approval, request_permission, memory_list, memory_read, memory_write.
  Base read roots: {self}, company, shared-knowledge, skills, {department}, {related-deliverables}.
- Security rejects: shell without strong need, workspace-wide roots, paths outside the workspace, protected paths (company/, employees/*/permissions.json, database/, audit-logs/, application/).
