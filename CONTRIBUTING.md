# Contributing to QuakeSim

Thank you for contributing to **QuakeSim** — an open-source 3D structural dynamics, seismic resonance, and Tuned Mass Damper laboratory!

## Development Workflow

1. Fork the repository and create a branch from `main`:
   ```bash
   git checkout -b feat/your-feature
   ```
2. Install dependencies and start the local Vite dev server:
   ```bash
   npm install
   npm run dev
   ```
3. Before opening a pull request, verify all quality gates pass:
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```

## Physics & Numerics Guidelines

- All structural equations must use consistent SI units (`m`, `kg`, `N`, `s`, `Hz`, `J`).
- Fixed-timestep integration (`DT_PHYSICS = 0.002 s`) must avoid per-step heap allocations to sustain 60 FPS WebGL2 rendering.
- Any new solver behavior, retrofit law, or seismic filter must include corresponding analytical or numerical validation tests in `tests/physics.test.ts`.

## Code Style

- Strict TypeScript (`noUnusedLocals`, `noUnusedParameters`, `strict: true`).
- Follow conventional commit messages (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`).
