# Changelog

All notable changes to **QuakeSim** are documented in this file.

## [1.0.0] - 2026-12-18

### Added
- **RK4 MDOF Physics Engine**: Coupled 2–12 story shear-building solver (`dt = 0.002 s`) with Rayleigh damping, bilinear kinematic hysteretic yielding, stiffness degradation, and ASCE 7-22 drift classification (`IO`, `LS`, `CP`, `COLLAPSE`).
- **Jacobi Modal Eigensolver**: Exact computation of natural frequencies ($f_1, f_2, f_3$), periods ($T_1, T_2$), modal participation factors, and normalized eigenmodes ($\phi_1, \phi_2, \phi_3$).
- **Retrofit Systems**: Den Hartog optimal Tuned Mass Damper (plus manual mistune controls), Lead-Rubber Base Isolation bearings, and Diagonal Steel Cross-Bracing.
- **Kanai-Tajimi & Clough-Penzien Ground Motion Engine**: 1985 Mexico City, 1995 Kobe Near-Fault Pulse, 1940 El Centro, 2011 Tohoku, Harmonic Resonance Sweep (`0.2–5.0 Hz`), and Interactive Manual Shake Pad across Soil Classes A, C, and E.
- **WebGL2 Studio Scene**: Dual hydraulic shake tables, Architectural Glass & X-Ray CAD modes, live Von Mises stress heatmap with `UnrealBloomPass`, Taipei-101-style 3D TMD pendulum with 3D motion trail, instanced spark/dust failure VFX, and 5 damped camera presets.
- **Mission-Control Telemetry & Verification**: 4 HiDPI canvas charts (Time-History, FFT Spectrum, Story Drift Profile, Hysteresis), Engineer's Challenge Mode (3 missions), Built-In Physics Verification Suite (`Verify Math`), CSV Export, Printable Engineering Summary Report, and Web Audio soundscape.
- **CI/CD**: GitHub Actions pipeline running typecheck, Vitest unit tests, production build, and GitHub Pages deployment.
