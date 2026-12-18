# QuakeSim System Architecture & Mathematical Derivations

This document details the numerical structural dynamics engine, seismic ground-motion synthesis, WebGL2 studio rendering pipeline, and telemetry architecture powering **QuakeSim**.

---

## 1. End-to-End Architecture

```mermaid
flowchart LR
    subgraph Ground["Seismic Excitation Engine (src/physics/earthquakes.ts)"]
        G1["Historical Wavelets / Sweep / Manual Pad"] --> G2["Kanai-Tajimi Soil Filter (Class A / C / E)"]
        G2 --> G3["Clough-Penzien Washout Filter (500 Hz Table)"]
    end

    subgraph Solver["Structural Dynamics Engine (src/physics/)"]
        M1["Jacobi Generalized Eigensolver (modalAnalysis.ts)"] --> R1["Rayleigh Damping + Den Hartog TMD (retrofits.ts)"]
        G3 --> S1["Fixed-Timestep RK4 MDOF Integrator (dt = 0.002s)"]
        R1 --> S1
        S1 --> S2["Bilinear Hysteresis + Stiffness Degradation + ASCE 7-22"]
    end

    subgraph Render["WebGL2 Studio Engine (src/scene/)"]
        S2 --> V1["Dual Hydraulic ShakeTables (ShakeTable3D.ts)"]
        S2 --> V2["3D Skyscrapers + Stress Heatmap + 3D TMD (BuildingMesh3D.ts)"]
        S2 --> V3["Instanced Sparks & Concrete Dust (ParticleSystem3D.ts)"]
        V1 & V2 & V3 --> V4["PMREM Environment + UnrealBloomPass (LaboratoryScene.ts)"]
    end

    subgraph Telemetry["Mission Control HUD & Telemetry (src/charts/, src/ui/)"]
        S2 --> C1["Time-History & Hysteresis Plots"]
        S2 --> C2["Cooley-Tukey Radix-2 FFT Spectrum (fft.ts)"]
        S2 --> C3["ASCE 7-22 Story Drift Profile"]
        S2 --> A1["Web Audio Sub-Bass & Tension Synth"]
        S2 --> E1["Verify Math · Challenge Mode · PDF Report · CSV"]
    end
```

---

## 2. Coupled Multi-Degree-of-Freedom (MDOF) Equations of Motion

For an $N$-story shear building ($2 \le N \le 12$) subjected to horizontal seismic ground acceleration $\ddot{u}_g(t)$, let $\mathbf{u} = [u_1, \dots, u_N]^T$ denote lateral floor displacements relative to the shake-table platen.

### Superstructure Matrix Formulation

$$\mathbf{M}\ddot{\mathbf{u}} + \mathbf{C}\dot{\mathbf{u}} + \mathbf{f}_s(\mathbf{u}, \mathbf{u}_p) = -\mathbf{M}\mathbf{1}\ddot{u}_g(t) + \mathbf{e}_N f_{\text{TMD}}$$

where:
- $\mathbf{M} = \operatorname{diag}(m_1, \dots, m_N)$ is the lumped floor mass matrix.
- $\mathbf{C} = \alpha \mathbf{M} + \beta \mathbf{K}$ is classical **Rayleigh damping** matched to modal damping ratio $\zeta$ at the first two natural angular frequencies $\omega_1, \omega_2$:
  $$\alpha = \zeta \frac{2\omega_1\omega_2}{\omega_1 + \omega_2}, \qquad \beta = \zeta \frac{2}{\omega_1 + \omega_2}$$
- When Lead-Rubber Base Isolation is enabled, a base-slab DOF $u_0$ (mass $m_0$) is prepended below story 1, and superstructure mass-proportional damping acts on relative velocity $(\dot{u}_i - \dot{u}_0)$ so rigid-body isolation motion incurs zero artificial drag.

### Bilinear Kinematic Hysteresis & Plastic Stiffness Degradation

Each story $i$ computes inter-story drift $\delta_i = u_i - u_{i-1}$. Using a post-yield hardening slope $\alpha_h$ and committed plastic slip $\delta_{p,i}$, the restoring force splits into hardening and slider components:

$$f_{s,i}(\delta_i, \delta_{p,i}) = \alpha_h k_{\text{eff},i}\,\delta_i + \operatorname{clamp}\!\Big((1-\alpha_h)k_{\text{eff},i}(\delta_i - \delta_{p,i}),\; \pm (1-\alpha_h)k_{\text{eff},i}\delta_{y,i}\Big)$$

Once story ductility $\mu_i = |\delta_i|/\delta_{y,i}$ exceeds $1.25$, monotonic P-Delta / plastic-hinge softening degrades effective stiffness down to a bounded floor of $0.35\,k_i$, visibly inducing soft-story failure and triggering `ParticleSystem3D` sparks and concrete dust when drift breaches ASCE 7-22 Collapse Prevention ($\ge 2.5\%$).

### Fixed-Timestep RK4 Integration & Numerical Stability

- Integration uses a fixed timestep $\Delta t = 0.002\text{ s}$ ($500\text{ Hz}$ sub-stepping inside `stepTowerRK4` in `src/physics/mdofSolver.ts`).
- Pre-allocated `Float64Array` workspaces per DOF count eliminate per-frame garbage collection pauses.
- Plastic slip $\delta_{p,i}$ is held constant across the 4 intermediate RK4 slope evaluations and committed once per step, keeping stage evaluations $C^0$-continuous and avoiding mid-step hysteresis chatter.
- Every step verifies `Number.isFinite` across all state variables as a hard NaN/overflow guard.

---

## 3. Generalized Jacobi Eigenvalue Solver (`src/physics/modalAnalysis.ts`)

To obtain exact natural frequencies $f_r$, periods $T_r$, and mode shapes $\boldsymbol{\phi}_r$ of $\mathbf{K}\boldsymbol{\phi} = \omega^2\mathbf{M}\boldsymbol{\phi}$:

1. Because $\mathbf{M}$ is strictly positive-definite diagonal, compute the symmetric mass-orthonormal matrix:
   $$\tilde{\mathbf{K}} = \mathbf{M}^{-1/2} \mathbf{K} \mathbf{M}^{-1/2}$$
2. Diagonalize $\tilde{\mathbf{K}}\boldsymbol{\psi}_r = \omega_r^2 \boldsymbol{\psi}_r$ via cyclic Jacobi rotations until off-diagonal residuals drop below $10^{-13}$.
3. Recover physical mode shapes $\boldsymbol{\phi}_r = \mathbf{M}^{-1/2}\boldsymbol{\psi}_r$, normalize to unit peak amplitude, and compute modal participation factors $\Gamma_r = (\boldsymbol{\phi}_r^T\mathbf{M}\mathbf{1}) / (\boldsymbol{\phi}_r^T\mathbf{M}\boldsymbol{\phi}_r)$.

---

## 4. Den Hartog Optimal Tuned Mass Damper (`src/physics/retrofits.ts`)

With the first mode shape normalized to unit roof displacement ($\phi_{1,N} = 1$), the generalized first-mode mass is $M_1^* = \sum_{i=1}^N m_i \phi_{1,i}^2$, yielding effective modal mass ratio $\mu = m_d / M_1^*$.

Closed-form Den Hartog (1956) fixed-points tuning sets:

$$f_{\text{opt}} = \frac{\omega_d}{\omega_1} = \frac{1}{1 + \mu}, \qquad \zeta_{\text{opt}} = \sqrt{\frac{3\mu}{8(1 + \mu)}}$$

The TMD adds an $(N+1)$-th coupled degree of freedom $u_d$ attached to roof coordinate $u_N$ via $k_d = m_d \omega_d^2$ and $c_d = 2\zeta_d m_d \omega_d$, dissipating kinetic energy at instantaneous power $\dot{E}_{\text{TMD}} = c_d (\dot{u}_d - \dot{u}_N)^2$.

---

## 5. Kanai-Tajimi & Clough-Penzien Soil Amplification (`src/physics/earthquakes.ts`)

Bedrock excitation $\ddot{u}_b(t)$ passes through a 2nd-order Kanai-Tajimi soil stratum filter ($\omega_g, \zeta_g$) followed by a Clough-Penzien washout stage ($\omega_p = 2\pi \cdot 0.14\text{ Hz}, \zeta_p = 0.707$):

$$\ddot{x}_g + 2\zeta_g\omega_g \dot{x}_g + \omega_g^2 x_g = -\ddot{u}_b(t), \qquad \ddot{y} + 2\zeta_p\omega_p\dot{y} + \omega_p^2 y = -(2\zeta_g\omega_g\dot{x}_g + \omega_g^2 x_g)$$

Setting ground displacement $u_g(t) = y(t)$, velocity $\dot{u}_g(t) = \dot{y}(t)$, and acceleration $\ddot{u}_g(t) = \ddot{y}(t)$ guarantees exact kinematic consistency with zero DC drift on the 3D hydraulic shake tables.

---

## 6. WebGL2 Rendering Pipeline (`src/scene/`)

1. **Lighting & Environment**: Studio `RoomEnvironment` baked via `PMREMGenerator` provides PBR specular reflections on glass curtain walls, brushed gold TMD sphere, and chrome hydraulic piston rods.
2. **Continuous Structural Kinematics**: Story column cages and X-braces update midpoint position, shear tilt $-\operatorname{atan2}(\Delta x, h)$, and axial length scale $\sqrt{\Delta x^2 + h^2}/h$ every frame so members remain attached to slabs at arbitrary drift angles.
3. **Post-Processing**: `EffectComposer` renders the scene through `RenderPass` → `UnrealBloomPass` (high luminance threshold `0.86` so only molten yield columns, sparks, LEDs, and TMD motion trails glow) → `OutputPass` with `ACESFilmicToneMapping`.
