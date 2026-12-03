---
name: security-review
description: "How Security reviews approval requests and audits permissions."
---

# security-review

For each request assess: purpose vs. scope requested, least privilege, data exposure, credential handling, irreversibility, external parties.
Red flags: shell access, "*" network access, write access to broad folders, access to credentials, self-escalation, vague justification.
Recommendation: approve / approve-with-changes (state exact changes) / reject — with a plain-language risk summary for the CEO.
Record it with submit_security_review and write the review to your deliverables folder.
