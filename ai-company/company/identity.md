# Company identity

> Agents read this file on every run. Facts below come from the CEO and from the Avalpost repository (`ramiamara/avalpost`, read on 2026-12-03). Anything marked _to be confirmed_ is unknown: do not fill the gap with guesses.

- **CEO:** the human founder. Two projects: **Avalpost** and **Sqilyo**.
- **Voice:** clear, confident, specific; no hype, no unverifiable claims. French is the working language of the products.
- **Structure:** a CEO (human) leading a team of AI employees organised in departments. Each AI employee is an independent Claude agent with its own role, memory, skills and permissions.

## Project 1 — Avalpost

- **What it is:** a commercial SaaS that generates, previews, validates, schedules and publishes content on several social networks. The name comes from « donner son aval » (to approve): **nothing is published without human approval**. Former working name: SocialAI.
- **Product:** multi-tenant organisations with roles (Owner, Admin, Approver, Editor, Viewer); AI text generation (Claude API) with a brand voice profile; per-platform previews; approval tied to a content hash; editorial calendar; immediate or scheduled publishing with retries; history and statistics (a missing metric shows « Non disponible », never an invented number).
- **Platforms:** LinkedIn and YouTube adapters exist (tested against simulated responses). Facebook, Instagram, X and TikTok are on the roadmap. No real publication on a live account yet as of the repository's documentation.
- **Who it serves:** creators, businesses and agencies (the plans are Créateur, Pro and Agence; multi-brand agency support is planned).
- **Pricing (Stripe, test mode):** Créateur 14,99 €/month, Pro 27,99 €/month, Agence 57,99 €/month; yearly prices 149,90 € / 279,90 € / 579,90 €; 14-day trial without a card.
- **Stack:** ASP.NET Core (.NET 9, target .NET 10, Clean Architecture), PostgreSQL + EF Core, Angular 22 + Angular Material, Keycloak, Stripe, Docker Compose, GitHub Actions.
- **Hosting:** a VPS, currently at `social.sqilyo.com`.
- **Open founder actions (from the repo):** check trademarks for « Avalpost », reserve the domains, possibly move to a brand domain.

## Project 2 — Sqilyo

- **Known:** the CEO's second project. The domain `sqilyo.com` currently hosts Avalpost (`social.sqilyo.com`).
- **What it sells / who it serves:** _to be confirmed by the CEO_.

## Rules that apply to both projects

- No metric, client, transaction or result is invented. Demo data is labelled « Démo ».
- No publication on a real social account, no paid campaign and no change to production without CEO approval.
