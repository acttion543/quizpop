# QuizPop arena implementation decisions

The verified skill match is Trivia & Quiz Game / Vibrant & Block-based.
These product-specific decisions override the generic marketing layout in MASTER.md.

- Audience: students joining a live classroom quiz on phones; admins project the lobby.
- Existing stack: Next.js16 / React19 / plain CSS / Firebase.
- Primary: #2563EB with white text. Stage: #10254D with #C5D3EB secondary text.
- Accent: #FBBF24 with #17213B text. Answer choices keep four colors and shape/letter cues.
- Body: Noto Sans Thai, self-hosted with next/font. Brand/timer: Chakra Petch.
- Login: left game atmosphere and labeled decorative preview; right single Google CTA.
- Mobile login: short brand introduction, Google CTA immediately below. Hide preview.
- Student home: welcome stage, nickname/PIN join form, existing rooms.
- In-room: large PIN/QR, visible player names and leave/change-name controls.
- Question: navy stage, gold timer, high-contrast answers; preserve existing receipt/retry protocol.
- Results: gold/navy stage, existing reveal sequence and reduced-motion support.
- No fabricated testimonials or statistics. No new animation/runtime dependencies.
- Minimum48px controls, visible focus, no color-only state, safe-area-aware spacing.
