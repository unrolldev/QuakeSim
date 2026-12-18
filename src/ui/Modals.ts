import { CHALLENGE_MISSIONS, evaluateChallengeMission } from '../physics/challenges';
import { SCENARIOS } from '../physics/earthquakes';
import { MATERIALS, SOIL_CLASSES } from '../physics/materials';
import { estimateRetrofitCostUsd } from '../physics/retrofits';
import {
  BuildingParams,
  ChallengeEvaluation,
  ChallengeMission,
  RetrofitParams,
  ScenarioId,
  SoilClass,
  StructuralSystem,
  TowerState,
} from '../physics/types';
import { runPhysicsVerificationSuite } from '../physics/verification';

export interface ReportData {
  building: BuildingParams;
  retrofit: RetrofitParams;
  scenarioId: ScenarioId;
  soilClass: SoilClass;
  intensity: number;
  simTimeS: number;
  peakGroundAccelG: number;
  systemA: StructuralSystem;
  systemB: StructuralSystem;
  stateA: TowerState;
  stateB: TowerState;
}

export interface ModalCallbacks {
  getCurrentRetrofit: () => RetrofitParams;
  loadMissionInLab: (mission: ChallengeMission) => void;
  getReportData: () => ReportData;
}

export class ModalManager {
  private overlay: HTMLElement;
  private card: HTMLElement;
  private callbacks: ModalCallbacks;
  private challengeResults = new Map<string, ChallengeEvaluation>();

  constructor(callbacks: ModalCallbacks) {
    this.callbacks = callbacks;

    this.overlay = document.createElement('div');
    this.overlay.className = 'modal-overlay hidden';
    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) this.close();
    });

    this.card = document.createElement('div');
    this.card.className = 'modal-card';
    this.overlay.appendChild(this.card);
    document.body.appendChild(this.overlay);

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.overlay.classList.contains('hidden')) {
        this.close();
      }
    });
  }

  public close(): void {
    this.overlay.classList.add('hidden');
    this.card.innerHTML = '';
  }

  public openVerifyMath(): void {
    const render = () => {
      const checks = runPhysicsVerificationSuite();
      const allPassed = checks.every((c) => c.passed);

      this.card.innerHTML = `
        <div class="modal-header">
          <div>
            <div class="modal-kicker">NUMERICAL SOLVER AUDIT</div>
            <h2>Built-In Physics Verification Suite</h2>
          </div>
          <div class="modal-header-actions">
            <span class="badge ${allPassed ? 'badge-pass' : 'badge-fail'}">
              ${allPassed ? 'ALL 4 BENCHMARKS PASSED' : 'AUDIT WARNING'}
            </span>
            <button class="btn btn-secondary" data-action="rerun">Re-Run Live</button>
            <button class="btn-icon" data-action="close" aria-label="Close">✕</button>
          </div>
        </div>
        <div class="modal-body">
          <p class="modal-intro">
            Executed live in-browser directly against QuakeSim's <code>RK4 (dt = 0.002s)</code> integrator,
            cyclic Jacobi generalized eigenvalue solver, and Den Hartog optimal damping formulas.
          </p>
          <div class="verify-grid">
            ${checks
              .map(
                (c) => `
              <div class="verify-card ${c.passed ? 'is-pass' : 'is-fail'}">
                <div class="verify-top">
                  <div>
                    <div class="verify-title">${c.name}</div>
                    <div class="verify-eq"><code>${c.equation}</code></div>
                  </div>
                  <span class="badge ${c.passed ? 'badge-pass' : 'badge-fail'}">
                    ${c.passed ? 'PASS' : 'FAIL'}
                  </span>
                </div>
                <div class="verify-metrics">
                  <div><span class="lbl">Analytical</span><strong>${c.expectedLabel}</strong></div>
                  <div><span class="lbl">Measured</span><strong>${c.measuredLabel}</strong></div>
                  <div><span class="lbl">Rel. Error</span><strong class="mono">${c.errorPct.toFixed(4)}%</strong></div>
                  <div><span class="lbl">Limit</span><strong class="mono">&lt; ${c.tolerancePct}%</strong></div>
                </div>
                <div class="verify-detail">${c.details}</div>
              </div>
            `,
              )
              .join('')}
          </div>
        </div>
      `;

      this.card.querySelector('[data-action="close"]')?.addEventListener('click', () => this.close());
      this.card.querySelector('[data-action="rerun"]')?.addEventListener('click', render);
    };

    render();
    this.overlay.classList.remove('hidden');
  }

  public openChallengeMode(): void {
    const render = () => {
      const retrofit = this.callbacks.getCurrentRetrofit();
      const tmdDesc = retrofit.tmdEnabled
        ? `TMD ${(retrofit.tmdMassRatio * 100).toFixed(1)}% (${(retrofit.tmdTuningScale * 100).toFixed(0)}% tune)`
        : 'No TMD';
      const isoDesc = retrofit.baseIsolationEnabled
        ? `Base Isolation (${retrofit.isolationPeriodS.toFixed(1)}s)`
        : 'Fixed Base';
      const braceDesc = retrofit.crossBracingEnabled ? 'X-Bracing ON' : 'No Bracing';

      this.card.innerHTML = `
        <div class="modal-header">
          <div>
            <div class="modal-kicker">RETROFIT DESIGN TRIALS</div>
            <h2>Engineer's Seismic Challenge Mode</h2>
          </div>
          <div class="modal-header-actions">
            <button class="btn-icon" data-action="close" aria-label="Close">✕</button>
          </div>
        </div>
        <div class="modal-body">
          <div class="challenge-current-bar">
            <span><strong>Active Tower B Design:</strong> ${tmdDesc} · ${isoDesc} · ${braceDesc}</span>
            <span class="muted">Adjust retrofits in the left inspector, then evaluate below.</span>
          </div>
          <div class="challenge-list">
            ${CHALLENGE_MISSIONS.map((m) => {
              const estCost = estimateRetrofitCostUsd(m.building, retrofit);
              const evalRes = this.challengeResults.get(m.id);
              return `
                <div class="challenge-card ${evalRes ? (evalRes.passed ? 'is-pass' : 'is-fail') : ''}">
                  <div class="challenge-head">
                    <div>
                      <div class="challenge-title">${m.title}</div>
                      <div class="challenge-sub">${m.subtitle}</div>
                    </div>
                    ${
                      evalRes
                        ? `<div class="challenge-score">
                            <span class="badge ${evalRes.passed ? 'badge-pass' : 'badge-fail'}">
                              ${evalRes.passed ? 'PASS' : 'FAIL'} · ${evalRes.score}/100
                            </span>
                          </div>`
                        : ''
                    }
                  </div>
                  <div class="challenge-specs">
                    <div><span>Structure</span><strong>${m.building.stories}F ${MATERIALS[m.building.material].shortName}</strong></div>
                    <div><span>Soil</span><strong>${SOIL_CLASSES[m.soilClass].code}</strong></div>
                    <div><span>Target</span><strong>&le; ${m.maxAllowedDriftPct.toFixed(2)}% (${m.requiredAsce})</strong></div>
                    <div><span>Max Budget</span><strong>$${(m.maxBudgetUsd / 1e3).toFixed(0)}k</strong></div>
                    <div><span>Est. Cost</span><strong class="${estCost > m.maxBudgetUsd ? 'text-danger' : 'text-cyan'}">$${(estCost / 1e3).toFixed(0)}k</strong></div>
                  </div>
                  <p class="challenge-hint"><strong>Engineering Brief:</strong> ${m.engineeringHint}</p>
                  ${
                    evalRes
                      ? `<div class="challenge-result">
                          <div><strong>Peak Drift:</strong> ${evalRes.peakDriftPct.toFixed(2)}% (${evalRes.asceLevel}) · <strong>Roof Accel:</strong> ${evalRes.peakRoofAccelG.toFixed(2)}g</div>
                          <ul>${evalRes.reasons.map((r) => `<li>${r}</li>`).join('')}</ul>
                        </div>`
                      : ''
                  }
                  <div class="challenge-actions">
                    <button class="btn btn-primary" data-eval="${m.id}">Run Full RK4 Evaluation</button>
                    <button class="btn btn-secondary" data-load="${m.id}">Load Scenario in 3D Lab</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;

      this.card.querySelector('[data-action="close"]')?.addEventListener('click', () => this.close());
      for (const m of CHALLENGE_MISSIONS) {
        this.card.querySelector(`[data-eval="${m.id}"]`)?.addEventListener('click', () => {
          const result = evaluateChallengeMission(m, this.callbacks.getCurrentRetrofit());
          this.challengeResults.set(m.id, result);
          render();
        });
        this.card.querySelector(`[data-load="${m.id}"]`)?.addEventListener('click', () => {
          this.callbacks.loadMissionInLab(m);
          this.close();
        });
      }
    };

    render();
    this.overlay.classList.remove('hidden');
  }

  public openEngineeringReport(): void {
    const data = this.callbacks.getReportData();
    const mat = MATERIALS[data.building.material];
    const soil = SOIL_CLASSES[data.soilClass];
    const scenario = SCENARIOS[data.scenarioId];

    const driftAPct = data.stateA.maxDriftRatio * 100;
    const driftBPct = data.stateB.maxDriftRatio * 100;
    const driftReduction =
      driftAPct > 0.001 ? ((driftAPct - driftBPct) / driftAPct) * 100 : 0;

    const accAG = data.stateA.peakRoofAccelMps2 / 9.80665;
    const accBG = data.stateB.peakRoofAccelMps2 / 9.80665;
    const accReduction = accAG > 0.001 ? ((accAG - accBG) / accAG) * 100 : 0;

    const shearAMN = data.stateA.peakBaseShearN / 1e6;
    const shearBMN = data.stateB.peakBaseShearN / 1e6;
    const shearReduction = shearAMN > 0.001 ? ((shearAMN - shearBMN) / shearAMN) * 100 : 0;

    const retrofitCost = estimateRetrofitCostUsd(data.building, data.retrofit);
    const activeRetrofits: string[] = [];
    if (data.retrofit.tmdEnabled) {
      activeRetrofits.push(
        `Den Hartog TMD (${(data.retrofit.tmdMassRatio * 100).toFixed(1)}% mass, ${(data.systemB.tmd.massKg / 1000).toFixed(1)} t, f_d = ${data.systemB.tmd.freqHz.toFixed(3)} Hz)`,
      );
    }
    if (data.retrofit.baseIsolationEnabled) {
      activeRetrofits.push(`Lead-Rubber Base Isolation (T_iso = ${data.retrofit.isolationPeriodS.toFixed(2)} s)`);
    }
    if (data.retrofit.crossBracingEnabled) {
      activeRetrofits.push('Steel Diagonal Cross-Bracing (2.35× stiffness)');
    }
    if (activeRetrofits.length === 0) activeRetrofits.push('None (Unprotected Baseline)');

    this.card.innerHTML = `
      <div class="modal-header no-print">
        <div>
          <div class="modal-kicker">STRUCTURAL TELEMETRY DATASHEET</div>
          <h2>QuakeSim Engineering Summary Report</h2>
        </div>
        <div class="modal-header-actions">
          <button class="btn btn-primary" data-action="print">Print / Save PDF</button>
          <button class="btn-icon" data-action="close" aria-label="Close">✕</button>
        </div>
      </div>
      <div class="modal-body report-sheet">
        <div class="report-banner">
          <div>
            <h3>QUAKESIM STRUCTURAL DYNAMICS &amp; SEISMIC RETROFIT REPORT</h3>
            <p>${scenario.name} · ${soil.name} · Intensity ${data.intensity.toFixed(2)}× · Sim Time ${data.simTimeS.toFixed(1)} s</p>
          </div>
          <div class="report-stamp">ASCE 7-22</div>
        </div>

        <div class="report-grid-2">
          <div class="report-box">
            <h4>Structural System</h4>
            <table>
              <tr><td>Elevation</td><td><strong>${data.building.stories} Stories (${(data.building.stories * data.building.storyHeightM).toFixed(1)} m)</strong></td></tr>
              <tr><td>Lateral System</td><td><strong>${mat.name}</strong></td></tr>
              <tr><td>Total Mass</td><td><strong>${(data.systemA.totalMassKg / 1e6).toFixed(2)} kt</strong></td></tr>
              <tr><td>Rayleigh Damping</td><td><strong>${(data.building.dampingRatio * 100).toFixed(1)}%</strong></td></tr>
              <tr><td>Baseline Mode 1 (f₁ / T₁)</td><td><strong>${(data.systemA.modalFrequenciesHz[0] ?? 0).toFixed(3)} Hz / ${(data.systemA.modalPeriodsS[0] ?? 0).toFixed(2)} s</strong></td></tr>
              <tr><td>Baseline Mode 2 (f₂)</td><td><strong>${(data.systemA.modalFrequenciesHz[1] ?? 0).toFixed(3)} Hz</strong></td></tr>
            </table>
          </div>
          <div class="report-box">
            <h4>Tower B Retrofit Configuration</h4>
            <p class="report-retro-list">${activeRetrofits.join('<br/>')}</p>
            <table>
              <tr><td>Retrofitted Mode 1 (f₁ / T₁)</td><td><strong>${(data.systemB.modalFrequenciesHz[0] ?? 0).toFixed(3)} Hz / ${(data.systemB.modalPeriodsS[0] ?? 0).toFixed(2)} s</strong></td></tr>
              <tr><td>Estimated CapEx</td><td><strong>$${retrofitCost.toLocaleString()} USD</strong></td></tr>
              <tr><td>Measured Ground PGA</td><td><strong>${data.peakGroundAccelG.toFixed(3)} g</strong></td></tr>
            </table>
          </div>
        </div>

        <div class="report-box">
          <h4>A/B Seismic Response &amp; ASCE 7-22 Compliance</h4>
          <table class="report-compare-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th>Tower A (Baseline)</th>
                <th>Tower B (Retrofitted)</th>
                <th>Delta / Attenuation</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Peak Inter-Story Drift</td>
                <td>${driftAPct.toFixed(2)}%</td>
                <td>${driftBPct.toFixed(2)}%</td>
                <td class="${driftReduction >= 0 ? 'text-pass' : 'text-danger'}">${driftReduction >= 0 ? '-' : '+'}${Math.abs(driftReduction).toFixed(1)}%</td>
              </tr>
              <tr>
                <td>Peak Roof Acceleration</td>
                <td>${accAG.toFixed(3)} g</td>
                <td>${accBG.toFixed(3)} g</td>
                <td class="${accReduction >= 0 ? 'text-pass' : 'text-danger'}">${accReduction >= 0 ? '-' : '+'}${Math.abs(accReduction).toFixed(1)}%</td>
              </tr>
              <tr>
                <td>Peak Base Shear</td>
                <td>${shearAMN.toFixed(2)} MN</td>
                <td>${shearBMN.toFixed(2)} MN</td>
                <td class="${shearReduction >= 0 ? 'text-pass' : 'text-danger'}">${shearReduction >= 0 ? '-' : '+'}${Math.abs(shearReduction).toFixed(1)}%</td>
              </tr>
              <tr>
                <td>TMD Energy Dissipated</td>
                <td>0.0 kJ</td>
                <td>${(data.stateB.tmdEnergyDissipatedJ / 1000).toFixed(1)} kJ</td>
                <td>Viscous Damper Absorption</td>
              </tr>
              <tr>
                <td>ASCE 7-22 Performance</td>
                <td><strong>${data.stateA.asceLevel}</strong></td>
                <td><strong>${data.stateB.asceLevel}</strong></td>
                <td>Limit: IO &lt;0.7% · LS &lt;1.5% · CP &lt;2.5%</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="report-footer">
          Generated by <strong>QuakeSim</strong> · Live Lab:
          <a href="https://Mid-NIGHTSHARK.github.io/QuakeSim/" target="_blank" rel="noreferrer">https://Mid-NIGHTSHARK.github.io/QuakeSim/</a>
          · Source:
          <a href="https://github.com/Mid-NIGHTSHARK/QuakeSim" target="_blank" rel="noreferrer">https://github.com/Mid-NIGHTSHARK/QuakeSim</a>
        </div>
      </div>
    `;

    this.card.querySelector('[data-action="close"]')?.addEventListener('click', () => this.close());
    this.card.querySelector('[data-action="print"]')?.addEventListener('click', () => window.print());
    this.overlay.classList.remove('hidden');
  }
}
