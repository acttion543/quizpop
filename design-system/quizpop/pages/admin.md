# Admin page override

Use the arena palette and self-hosted Noto Sans Thai / Chakra Petch from arena.md.
Audience: teachers/hosts preparing a classroom game. Stack: Next.js16, React19, plain CSS.
Maintain a calm white workspace with a navy navigation rail and navy/gold host stage.
Primary actions are choose quiz/open room and create quiz; room status uses real room data.
Use visible Thai navigation labels on mobile, wrapping category filters, and a full-width search.
Quiz cards, detail dialogs and question editor share blue borders and generous controls.
Editor correct-answer radios have44px label targets and selected rows have borders plus native checked state.
No new dashboard animation or library. Preserve API/auth/score/audio/room behavior.
Validate the real AdminApp rendered in an isolated fixture; mock network outside production only.
