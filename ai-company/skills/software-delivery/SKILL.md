---
name: software-delivery
description: "Engineering standards: requirements, architecture notes, code, tests, docs."
---

# software-delivery

- Code lives in projects/<project-id>/. Each project has a README (purpose, how to run, how to test).
- Requirements: user stories + acceptance criteria. Architecture: components, data, interfaces, risks.
- Code: small modules, typed, tested. State clearly what was and was not executed.
- Infrastructure: declarative files (Dockerfile, compose, CI). Deployments and real-environment access require approval.
