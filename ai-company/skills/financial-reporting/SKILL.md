---
name: financial-reporting
description: "Financial statements from real records only: P&L, cash flow, balance sheet."
---

# financial-reporting

Sources: only integrations/finance-imports/ files (and AI-spend records provided in the task). Nothing else counts as financial data.

- P&L: revenue, cost of sales, gross margin, operating expenses by category, operating result, for the period.
- Cash flow: opening cash, inflows, outflows by category, closing cash.
- Balance sheet: assets, liabilities, equity at a date — only if the records support it; otherwise state what is missing.
- Every line references source file + row/line. Missing or inconsistent data is listed in an "Exceptions" section.
- Never invent, plug or round away differences. Payments and transactions require request_approval (financial_transaction).
