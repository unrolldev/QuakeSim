<div align="center">
  <img src="docs/assets/banner.svg" alt="QuakeSim — 3D Structural Dynamics & Tuned Mass Damper Laboratory" width="100%" />

  <br /><br />

  <a href="https://Mid-NIGHTSHARK.github.io/QuakeSim/">
    <img src="https://img.shields.io/badge/Live_Demo-Launch_3D_Simulator-22d3ee?style=for-the-badge&logo=vercel&logoColor=070b14" alt="Live Demo" />
  </a>
  <a href="https://github.com/Mid-NIGHTSHARK/QuakeSim/actions/workflows/deploy.yml">
    <img src="https://github.com/Mid-NIGHTSHARK/QuakeSim/actions/workflows/deploy.yml/badge.svg" alt="Deploy Status" />
  </a>
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Three.js-WebGL2_PostFX-000000?style=flat-square&logo=threedotjs&logoColor=white" alt="Three.js WebGL2" />
  <img src="https://img.shields.io/badge/Vitest-7%2F7_Passed-10b981?style=flat-square&logo=vitest&logoColor=white" alt="Vitest Passed" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-Apache_2.0-f59e0b?style=flat-square" alt="Apache 2.0 License" />
  </a>

  <h3>Real-Time Coupled MDOF Structural Physics · Jacobi Modal Analysis · Taipei-101 3D Tuned Mass Damper</h3>

  <p>
    <strong><a href="https://Mid-NIGHTSHARK.github.io/QuakeSim/">Launch Live 3D Simulator →</a></strong>
    &nbsp;·&nbsp;
    <a href="ARCHITECTURE.md">System Architecture</a>
    &nbsp;·&nbsp;
    <a href="#physics-verification-benchmarks">Solver Benchmarks</a>
    &nbsp;·&nbsp;
    <a href="#quick-start-local-development">Quick Start</a>
  </p>
</div>

---

## Live Split-Screen Showcase

**QuakeSim** launches straight into an interactive **A/B Hydraulic Shake-Table Experiment** simulating the **1985 Mexico City M8.0 Basin Resonance** on soft lakebed clay (Site Class E):
- **Left Tower (Unprotected Baseline):** Amplifies at $f_1 = 0.72\text{ Hz}$, yields into plastic hinge collapse (`2.93%` drift, ASCE 7-22 `COLLAPSE`), glows molten crimson, and erupts with rebar sparks and concrete dust.
- **Right Tower (Den Hartog TMD Retrofit):** Uses a 6% rooftop brushed-gold spherical pendulum tuned via closed-form Den Hartog optimization, cutting peak drift by **76% (`0.69%`, ASCE 7-22 `IO`)** while visibly counter-swinging out of phase.

<p align="center">
  <img src="docs/screenshots/hero-split-comparison.png" alt="QuakeSim A/B Split-Screen Seismic Resonance Comparison" width="100%" />
</p>

<details open>
<summary><strong>Explore Structural X-Ray CAD Mode, Taipei-101 TMD Close-Up &amp; In-Browser Physics Audit</strong></summary>

| Taipei-101 3D TMD Close-Up (Structural X-Ray CAD Mode) | Live In-Browser Physics Verification Suite |
| :---: | :---: |
| <img src="docs/screenshots/tmd-closeup-xray.png" alt="Taipei-101 3D TMD Pendulum in Structural X-Ray Mode" width="100%" /> | <img src="docs/screenshots/verification-and-telemetry.png" alt="Built-In Physics Verification Suite Modal" width="100%" /> |

</details>

---

## Engineering & Physics Engine

QuakeSim runs a pure client-side **fixed-timestep RK4 Multi-Degree-of-Freedom (MDOF) solver** ($\Delta t = 0.002\text{ s}$, $500\text{ Hz}$) synchronized frame-by-frame to Three.js WebGL2 geometry and HiDPI scientific telemetry plots.

### 1. Coupled Equations of Motion & Hysteretic Nonlinearity

$$\mathbf{M}\ddot{\mathbf{u}} + \mathbf{C}\dot{\mathbf{u}} + \mathbf{f}_s(\mathbf{u}, \mathbf{u}_p) = -\mathbf{M}\mathbf{1}\ddot{u}_g(t) + \mathbf{e}_N f_{\text{TMD}}$$

- **Rayleigh Damping:** $\mathbf{C} = \alpha\mathbf{M} + \beta\mathbf{K}$ calibrated cleanly to modal damping ratio $\zeta$ across $f_1$ and $f_2$.
- **Bilinear Kinematic Hysteresis & P-Delta Degradation:** Tracks committed story plastic slip $\delta_{p,i}$, energy dissipation, and monotonic post-yield stiffness degradation once ductility exceeds $\mu > 1.25$.
- **ASCE 7-22 Performance Classification:** Real-time story drift monitoring against **Immediate Occupancy (`< 0.7%`)**, **Life Safety (`< 1.5%`)**, **Collapse Prevention (`< 2.5%`)**, and **Collapse (`≥ 2.5%`)**.

### 2. Generalized Jacobi Eigenvalue Solver

Solves $\mathbf{K}\boldsymbol{\phi}_r = \omega_r^2\mathbf{M}\boldsymbol{\phi}_r$ via mass-orthonormal symmetric transformation $\tilde{\mathbf{K}} = \mathbf{M}^{-1/2}\mathbf{K}\mathbf{M}^{-1/2}$ and cyclic Jacobi rotations to machine precision, extracting natural frequencies ($f_1, f_2, f_3$), periods ($T_1, T_2$), modal participation factors $\Gamma_r$, and interactive **3D Mode Shape Ghost Holograms**.

### 3. Den Hartog Optimal Tuned Mass Damper (TMD)

Given generalized first-mode mass $M_1^* = \sum_{i=1}^N m_i (\phi_{1,i}/\phi_{1,N})^2$ and effective modal mass ratio $\mu = m_d / M_1^*$, QuakeSim computes closed-form Den Hartog fixed-points tuning:

$$f_{\text{opt}} = \frac{\omega_d}{\omega_1} = \frac{1}{1 + \mu}, \qquad \zeta_{\text{opt}} = \sqrt{\frac{3\mu}{8(1 + \mu)}}$$

Users can purposefully mistune frequency/damping sliders to observe beat resonance return, then snap back via **Auto-Tune Den Hartog Optimal** — alongside **Lead-Rubber Base Isolation** bearings and **Steel Diagonal Cross-Bracing**.

### 4. Kanai-Tajimi Soil-Structure Amplification & Live FFT

All historical ground motions (**1985 Mexico City**, **1995 Kobe Near-Fault Pulse**, **1940 El Centro**, **2011 Tohoku M9.0**), the **0.2–5.0 Hz Harmonic Sweep**, and the **Interactive Manual Shake Pad** pass through a 2nd-order Kanai-Tajimi + Clough-Penzien soil filter (**Site Class A Bedrock**, **Class C Stiff Soil**, **Class E Soft Lakebed Clay**) and feed a **1024-point Cooley-Tukey Radix-2 FFT** engine.

---

## Physics Verification Benchmarks

Verified both via automated **Vitest** (`npm test`) and interactively inside the web app's **Verify Math** modal:

| Benchmark | Analytical Reference | Measured Output | Relative Error | Tolerance | Status |
| :--- | :--- | :--- | :---: | :---: | :---: |
| **1-DOF Frequency vs. Jacobi Eigensolver** | $f = \frac{1}{2\pi}\sqrt{k/m} = 3.902092\text{ Hz}$ | `3.902092 Hz` | `0.000000%` | `< 0.01%` | **PASS** |
| **8-DOF Uniform Shear Beam ($f_1$–$f_3$)** | $\omega_r = 2\sqrt{\frac{k}{m}}\sin\!\left(\frac{(2r-1)\pi}{2(2N+1)}\right)$ | `f₁ = 0.72008 Hz` | `9.25 × 10⁻¹⁴%` | `< 0.01%` | **PASS** |
| **Undamped RK4 Energy Conservation (10 s)** | $E(0) = \frac{1}{2}\mathbf{u}^T\mathbf{K}\mathbf{u} = 7.689\text{ kJ}$ | `7.689 kJ` (5,000 steps) | `5.13 × 10⁻⁸%` | `< 0.05%` | **PASS** |
| **Den Hartog Harmonic Attenuation ($\mu=5\%$)** | Bare $\zeta=2\%$ resonance $\frac{1}{2\zeta\omega_1^2}$ | `81.2%` reduction (`4.2 → 0.8 cm`) | `0.0239%` | `< 2.50%` | **PASS** |

---

## System Architecture

```mermaid
flowchart LR
    A["Earthquakes & Manual Shake Pad"] --> B["Kanai-Tajimi + Clough-Penzien Filter"]
    B --> C["RK4 Coupled MDOF Solver (dt = 0.002 s)"]
    D["Jacobi Eigenvalue Solver"] --> E["Rayleigh Damping + Den Hartog TMD"]
    E --> C
    C --> F["WebGL2 Studio Scene (Glass / X-Ray / Bloom / VFX)"]
    C --> G["HiDPI Telemetry (Time / FFT / Drift / Hysteresis)"]
    C --> H["Challenge Mode · Verify Math · CSV · PDF Report"]
```

For full mathematical derivations and rendering details, see [`ARCHITECTURE.md`](ARCHITECTURE.md).

---

## Key Features & Judging Highlights

- **AAA WebGL2 Engineering Studio:** Procedural HDR studio environment (`PMREMGenerator` + `RoomEnvironment`), `UnrealBloomPass` stress glow, hydraulic shake tables with telescoping chrome actuators, Taipei-101 gold TMD with dynamic cables/dampers/3D motion trail, laminated lead-rubber base isolators, X-Ray CAD wireframe toggle, and GPU-instanced spark/concrete-dust collapse VFX.
- **4 Synchronized HiDPI Telemetry Plots:** Real-time Ground vs. Roof Acceleration Time-History, Live FFT Resonance Spectrum with $f_1, f_2, f_3$ markers, ASCE 7-22 Inter-Story Drift Profile, and Force–Displacement Hysteresis Loops.
- **Engineer's Seismic Challenge Mode:** 3 real-world retrofit missions (1995 Kobe Trauma Hospital, 1985 Mexico Lakebed Tower, 2011 Tohoku CLT Civic Center) scored deterministically on structural safety and capital budget efficiency.
- **Zero-Bloat Portable Export:** 1-click **CSV time-series export**, **Printable PDF Engineering Summary Report**, and optional procedural **Web Audio** seismic rumble & structural tension soundscape.

---

## Quick Start Local Development

```bash
# 1. Clone the repository
git clone https://github.com/Mid-NIGHTSHARK/QuakeSim.git
cd QuakeSim

# 2. Install dependencies
npm install

# 3. Launch live development server
npm run dev

# 4. Run full typecheck, physics unit tests, and production build
npm run typecheck
npm test
npm run build
```

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **3D Graphics & Post-FX** | Three.js (WebGL2, `RoomEnvironment`, `EffectComposer`, `UnrealBloomPass`, `OrbitControls`) |
| **Numerical Physics** | Pure TypeScript (`Float64Array` RK4 MDOF Integrator, Cyclic Jacobi Eigensolver, Cooley-Tukey FFT) |
| **Telemetry & Audio** | Custom HiDPI HTML5 `<canvas>` plots + Web Audio API procedural soundscape |
| **Build & Testing** | Vite 6, TypeScript 5.8 (strict), Vitest 3 |
| **CI/CD & Hosting** | GitHub Actions (`npm ci` → `typecheck` → `test` → `build` → `deploy-pages`) |

---

## Repository Structure

```text
QuakeSim/
├── .github/workflows/deploy.yml   # Automated CI/CD & GitHub Pages deployment
├── docs/
│   ├── assets/banner.svg          # Vector hero banner
│   └── screenshots/               # Verified 1440×900 WebGL2 captures
├── src/
│   ├── audio/SeismicAudio.ts      # Procedural Web Audio sub-bass & strain synth
│   ├── charts/TelemetryCharts.ts  # Time-History, FFT, Drift Profile, Hysteresis
│   ├── physics/                   # RK4 MDOF, Jacobi modal, TMD, earthquakes, FFT
│   ├── scene/                     # LaboratoryScene, BuildingMesh3D, ShakeTable3D, VFX
│   ├── ui/                        # Challenge/Verify/Report modals & CSV exporter
│   ├── main.ts                    # Simulation coordinator & HUD controller
│   └── styles.css                 # Aerospace dark glassmorphism styling
├── tests/physics.test.ts          # Automated Vitest numerical validation suite
├── ARCHITECTURE.md                # Mathematical derivations & rendering pipeline
└── LICENSE                        # Apache License 2.0
```

---

## Acknowledgments

Inspired by structural control landmarks including **Taipei 101's 660-tonne tuned mass damper**, classical vibration theory by **J. P. Den Hartog**, site-response modeling by **K. Kanai & H. Tajimi**, and seismic design provisions of **ASCE/SEI 7-22**.

Licensed under the [Apache License 2.0](LICENSE).
