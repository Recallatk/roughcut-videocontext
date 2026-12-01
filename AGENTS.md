# AGENTS.md

This repository is the maintained fork of VideoContext, published as `@videocontext/core`.

## Purpose

The short-term goal is to stabilize the existing engine for production use.

The long-term goal is to evolve this fork into a maintained, community-friendly browser video-composition engine.

## Current phase

Stabilisation and public release are complete. We are now in the hardening and integration phase.

Priority now:

- verify stability under real usage
- expand integration test coverage, especially cache lifecycle under rapid seek/reset
- define adapter boundary for app integration
- reduce remaining `@typescript-eslint/no-explicit-any` warnings
- see `docs/roadmap.md` for full phase breakdown

## Integration context

The primary consumer application uses VideoContext in its preview player.

Important integration files in the app repo:

- `src/context/video-player-context.tsx`
- `src/context/video-context-functions.ts`
- `src/app/(authenticated)/project/[projectId]/preview/preview-content.tsx`

The app already "makes it work", and this fork exists to reduce fragility and improve ownership.

## Out of scope

- application UI concerns
- Convex or app-side state ownership issues

## Working approach

1. Add regression tests for critical playback behavior.
2. Make a narrow stabilization patch.
3. Verify against the consumer app.
4. Only then begin modernization in separate phases.
