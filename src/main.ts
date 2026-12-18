import {
  Activity,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Eye,
  FileText,
  Layers,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Trophy,
  Volume2,
  VolumeX,
  Zap,
  createElement,
} from 'lucide';
import { SeismicAudio } from './audio/SeismicAudio';
import {
  renderDriftProfileChart,
  renderFftSpectrumChart,
  renderHysteresisChart,
  renderTimeHistoryChart,
} from './charts/TelemetryCharts';
import { GroundMotionEngine, SCENARIOS } from './physics/earthquakes';
import { MATERIALS, SOIL_CLASSES } from './physics/materials';
import { createTowerState, DT_PHYSICS, stepTowerRK4 } from './physics/mdofSolver';
import { buildStructuralSystem, estimateRetrofitCostUsd } from './physics/retrofits';
import {
  AsceLevel,
  BuildingParams,
  ChallengeMission,
  MaterialId,
  RetrofitParams,
  ScenarioId,
  SoilClass,
  StructuralSystem,
  TelemetryPoint,
  TowerState,
} from './physics/types';
import { CameraPreset } from './scene/CameraRig';
import { LaboratoryScene } from './scene/LaboratoryScene';
import './styles.css';
import { exportTelemetryCsv } from './ui/CsvExport';
import { ModalManager } from './ui/Modals';

function svgIcon(node: Parameters<typeof createElement>[0]): SVGElement {
  return createElement(node);
}

const BASELINE_RETROFIT: RetrofitParams = {
  tmdEnabled: false,
  tmdMassRatio: 0.05,
  tmdTuningScale: 1.0,
  tmdDampingScale: 1.0,
  baseIsolationEnabled: false,
  isolationPeriodS: 2.6,
  crossBracingEnabled: false,
};

class QuakeSimApp {
  private building: BuildingParams = {
    stories: 8,
    storyHeightM: 3.5,
    material: 'steel',
    dampingRatio: 0.02,
  };

  private retrofit: RetrofitParams = {
    tmdEnabled: true,
    tmdMassRatio: 0.06,
    tmdTuningScale: 1.0,
    tmdDampingScale: 1.0,
    baseIsolationEnabled: false,
    isolationPeriodS: 2.6,
    crossBracingEnabled: false,
  };

  private scenarioId: ScenarioId = 'mexico-1985';
  private soilClass: SoilClass = 'E';
  private intensity = 1.0;

  private splitMode = true;
  private xrayMode = false;
  private modeOverlay: 0 | 1 | 2 | 3 = 0;
  private timeScale = 1.0;
  private isPlaying = true;

  private ground = new GroundMotionEngine('mexico-1985', 'E', 1.0);
  private systemA!: StructuralSystem;
  private systemB!: StructuralSystem;
  private stateA!: TowerState;
  private stateB!: TowerState;

  private simTimeS = 0;
  private physicsAccumulator = 0;
  private telemetrySampleAccum = 0;
  private telemetrySampleRateHz = 50; // 20ms sample interval for crisp FFT up to 25 Hz
  private telemetryHistory: TelemetryPoint[] = [];
  private groundFftBuf: number[] = [];
  private roofAFftBuf: number[] = [];
  private roofBFftBuf: number[] = [];
  private currentGroundSample = { timeS: 0, accelMps2: 0, velMps: 0, dispM: 0 };

  private scene!: LaboratoryScene;
  private audio = new SeismicAudio();
  private modals!: ModalManager;

  // DOM Elements
  private rootEl!: HTMLElement;
  private topBarEl!: HTMLElement;
  private kpiRibbonEl!: HTMLElement;
  private cameraBarEl!: HTMLElement;
  private inspectorEl!: HTMLElement;
  private reopenBtnEl!: HTMLElement;
  private dockEl!: HTMLElement;
  private telemetryGridEl!: HTMLElement;
  private towerATagEl!: HTMLElement;
  private towerBTagEl!: HTMLElement;

  private canvasTime!: HTMLCanvasElement;
  private canvasFft!: HTMLCanvasElement;
  private canvasDrift!: HTMLCanvasElement;
  private canvasHyst!: HTMLCanvasElement;

  private playPauseBtn!: HTMLButtonElement;
  private audioBtn!: HTMLButtonElement;
  private xrayBtn!: HTMLButtonElement;
  private splitBtn!: HTMLButtonElement;
  private modeBtn!: HTMLButtonElement;
  private speedBtn!: HTMLButtonElement;
  private scenarioBtns = new Map<ScenarioId, HTMLButtonElement>();
  private cameraBtns = new Map<CameraPreset, HTMLButtonElement>();

  // Inspector dynamic controls
  private storiesValEl!: HTMLElement;
  private dampingSlider!: HTMLInputElement;
  private dampingValEl!: HTMLElement;
  private intensityValEl!: HTMLElement;
  private soilSelect!: HTMLSelectElement;
  private materialSelect!: HTMLSelectElement;
  private storiesSlider!: HTMLInputElement;
  private intensitySlider!: HTMLInputElement;

  private tmdToggle!: HTMLInputElement;
  private tmdMassSlider!: HTMLInputElement;
  private tmdMassValEl!: HTMLElement;
  private tmdTuneSlider!: HTMLInputElement;
  private tmdTuneValEl!: HTMLElement;
  private tmdDampSlider!: HTMLInputElement;
  private tmdDampValEl!: HTMLElement;
  private tmdStatsEl!: HTMLElement;
  private isoPeriodSlider!: HTMLInputElement;
  private isoPeriodValEl!: HTMLElement;
  private capexReadoutEl!: HTMLElement;

  private shakePadEl!: HTMLElement;
  private shakeKnobEl!: HTMLElement;

  // KPI dynamic fields
  private kpiDriftDeltaEl!: HTMLElement;
  private kpiAccelDeltaEl!: HTMLElement;
  private kpiTmdEnergyEl!: HTMLElement;
  private kpiModalEl!: HTMLElement;
  private kpiClockEl!: HTMLElement;
  private kpiAsceAEl!: HTMLElement;
  private kpiAsceBEl!: HTMLElement;

  private activeChartTab: 'all' | 'time' | 'fft' | 'drift' | 'hyst' = 'all';
  private lastFrameMs = performance.now();
  private chartFrameCounter = 0;

  constructor(container: HTMLElement) {
    this.rootEl = container;
    this.buildDom();

    const viewport = this.rootEl.querySelector('.viewport-canvas') as HTMLElement;
    this.scene = new LaboratoryScene(viewport);

    this.modals = new ModalManager({
      getCurrentRetrofit: () => ({ ...this.retrofit }),
      loadMissionInLab: (mission) => this.loadMission(mission),
      getReportData: () => ({
        building: { ...this.building },
        retrofit: { ...this.retrofit },
        scenarioId: this.scenarioId,
        soilClass: this.soilClass,
        intensity: this.intensity,
        simTimeS: this.simTimeS,
        peakGroundAccelG: this.ground.getPeakGroundAccelG(),
        systemA: this.systemA,
        systemB: this.systemB,
        stateA: this.stateA,
        stateB: this.stateB,
      }),
    });

    this.rebuildSystemsAndReset(true);
    // Pre-advance 3.0s on first boot so Hero opens mid-shake with live charts & dramatic A/B delta within 3s
    this.prewarmSimulation(3.0);

    window.addEventListener('resize', () => this.scene.resize());
    requestAnimationFrame((now) => this.tick(now));
  }

  private buildDom(): void {
    this.rootEl.innerHTML = '';

    const viewport = document.createElement('div');
    viewport.className = 'viewport-canvas';
    this.rootEl.appendChild(viewport);

    // 1. Top Command Bar
    this.topBarEl = document.createElement('header');
    this.topBarEl.className = 'top-bar hud-glass';

    const brand = document.createElement('div');
    brand.className = 'brand-group';
    const mark = document.createElement('div');
    mark.className = 'brand-mark';
    mark.appendChild(svgIcon(Activity));
    const bText = document.createElement('div');
    bText.className = 'brand-text';
    bText.innerHTML = `<span class="brand-title">QUAKESIM</span><span class="brand-sub">DYNAMICS LAB</span>`;
    brand.append(mark, bText);
    this.topBarEl.appendChild(brand);

    // Scenario presets
    const scenarioSec = document.createElement('div');
    scenarioSec.className = 'bar-section';
    const scenarioOrder: ScenarioId[] = [
      'mexico-1985',
      'kobe-1995',
      'el-centro-1940',
      'tohoku-2011',
      'resonance-sweep',
      'manual',
    ];
    for (const id of scenarioOrder) {
      const btn = document.createElement('button');
      btn.className = `pill-btn ${id === this.scenarioId ? 'is-active' : ''}`;
      btn.textContent = SCENARIOS[id].shortName;
      btn.title = SCENARIOS[id].description;
      btn.addEventListener('click', () => this.selectScenario(id));
      this.scenarioBtns.set(id, btn);
      scenarioSec.appendChild(btn);
    }
    this.topBarEl.appendChild(scenarioSec);

    this.topBarEl.appendChild(this.makeDivider());

    // Playback controls
    const playSec = document.createElement('div');
    playSec.className = 'bar-section';
    this.playPauseBtn = this.makeIconPill(Pause, 'Pause', true, () => this.togglePlay());
    const resetBtn = this.makeIconPill(RotateCcw, 'Reset', false, () => this.resetSimulation());
    this.speedBtn = this.makeIconPill(Zap, '1.0×', false, () => this.cycleSpeed());
    this.splitBtn = this.makeIconPill(Layers, 'A/B', true, () => this.toggleSplitMode());
    playSec.append(this.playPauseBtn, resetBtn, this.speedBtn, this.splitBtn);
    this.topBarEl.appendChild(playSec);

    this.topBarEl.appendChild(this.makeDivider());

    // View toggles
    const viewSec = document.createElement('div');
    viewSec.className = 'bar-section';
    this.xrayBtn = this.makeIconPill(Eye, 'X-Ray', false, () => this.toggleXray());
    this.modeBtn = this.makeIconPill(Activity, 'Modes', false, () => this.cycleModeOverlay());
    this.audioBtn = this.makeIconPill(VolumeX, 'Audio', false, () => this.toggleAudio());
    viewSec.append(this.xrayBtn, this.modeBtn, this.audioBtn);
    this.topBarEl.appendChild(viewSec);

    this.topBarEl.appendChild(this.makeDivider());

    // Modals & export
    const actionSec = document.createElement('div');
    actionSec.className = 'bar-section';
    const challengeBtn = this.makeIconPill(Trophy, 'Challenge', false, () =>
      this.modals.openChallengeMode(),
    );
    challengeBtn.classList.add('is-accent');
    const verifyBtn = this.makeIconPill(ShieldCheck, 'Verify Math', false, () =>
      this.modals.openVerifyMath(),
    );
    const reportBtn = this.makeIconPill(FileText, 'Report', false, () =>
      this.modals.openEngineeringReport(),
    );
    const csvBtn = this.makeIconPill(Download, 'CSV', false, () =>
      exportTelemetryCsv(this.scenarioId, this.telemetryHistory),
    );
    actionSec.append(challengeBtn, verifyBtn, reportBtn, csvBtn);
    this.topBarEl.appendChild(actionSec);

    this.rootEl.appendChild(this.topBarEl);

    // 2. Floating Live Delta KPI Ribbon
    this.kpiRibbonEl = document.createElement('div');
    this.kpiRibbonEl.className = 'kpi-ribbon hud-glass';
    this.kpiRibbonEl.innerHTML = `
      <div class="kpi-item"><span class="kpi-lbl">Peak Drift Δ</span><span class="kpi-val is-good" data-kpi="drift-delta">0%</span></div>
      <div class="kpi-item"><span class="kpi-lbl">Roof Accel Δ</span><span class="kpi-val is-cyan" data-kpi="accel-delta">0%</span></div>
      <div class="kpi-item"><span class="kpi-lbl">TMD Dissipated</span><span class="kpi-val is-warn" data-kpi="tmd-energy">0 kJ</span></div>
      <div class="kpi-item"><span class="kpi-lbl">Mode 1 (f₁ / T₁)</span><span class="kpi-val" data-kpi="modal">0.72 Hz</span></div>
      <div class="kpi-item"><span class="kpi-lbl">Clock · PGA</span><span class="kpi-val" data-kpi="clock">0.0 s</span></div>
      <div class="kpi-item"><span class="kpi-lbl">Tower A · Baseline</span><span class="asce-pill asce-IO" data-kpi="asce-a">IO · 0.00%</span></div>
      <div class="kpi-item"><span class="kpi-lbl">Tower B · Retrofit</span><span class="asce-pill asce-IO" data-kpi="asce-b">IO · 0.00%</span></div>
    `;
    this.kpiDriftDeltaEl = this.kpiRibbonEl.querySelector('[data-kpi="drift-delta"]')!;
    this.kpiAccelDeltaEl = this.kpiRibbonEl.querySelector('[data-kpi="accel-delta"]')!;
    this.kpiTmdEnergyEl = this.kpiRibbonEl.querySelector('[data-kpi="tmd-energy"]')!;
    this.kpiModalEl = this.kpiRibbonEl.querySelector('[data-kpi="modal"]')!;
    this.kpiClockEl = this.kpiRibbonEl.querySelector('[data-kpi="clock"]')!;
    this.kpiAsceAEl = this.kpiRibbonEl.querySelector('[data-kpi="asce-a"]')!;
    this.kpiAsceBEl = this.kpiRibbonEl.querySelector('[data-kpi="asce-b"]')!;
    this.rootEl.appendChild(this.kpiRibbonEl);

    // 3. Camera Preset Bar
    this.cameraBarEl = document.createElement('div');
    this.cameraBarEl.className = 'camera-bar';
    const camWrap = document.createElement('div');
    camWrap.className = 'camera-pill-wrap hud-glass';
    const camIcon = svgIcon(Camera);
    camIcon.style.width = '13px';
    camIcon.style.height = '13px';
    camIcon.style.color = '#22d3ee';
    camIcon.style.margin = '0 4px';
    camWrap.appendChild(camIcon);

    const presets: Array<[CameraPreset, string]> = [
      ['overview', 'Overview'],
      ['tmd', 'TMD Close-Up'],
      ['isolator', 'Base Isolator'],
      ['elevation', 'Elevation 2D'],
      ['orbit', 'Auto-Orbit'],
    ];
    for (const [preset, label] of presets) {
      const btn = document.createElement('button');
      btn.className = `pill-btn ${preset === 'overview' ? 'is-active' : ''}`;
      btn.textContent = label;
      btn.addEventListener('click', () => this.selectCameraPreset(preset));
      this.cameraBtns.set(preset, btn);
      camWrap.appendChild(btn);
    }
    this.cameraBarEl.appendChild(camWrap);
    this.rootEl.appendChild(this.cameraBarEl);

    // 4. Collapsible Left Engineering Inspector
    this.buildLeftInspector();

    // 5. Collapsible Bottom Telemetry Dock
    this.buildTelemetryDock();

    // 6. Floating 3D Tower HUD Badges
    this.towerATagEl = document.createElement('div');
    this.towerATagEl.className = 'tower-tag';
    this.towerBTagEl = document.createElement('div');
    this.towerBTagEl.className = 'tower-tag';
    this.rootEl.append(this.towerATagEl, this.towerBTagEl);
  }

  private buildLeftInspector(): void {
    this.reopenBtnEl = document.createElement('button');
    this.reopenBtnEl.className = 'inspector-reopen-btn hud-glass';
    this.reopenBtnEl.title = 'Expand Engineering Inspector';
    this.reopenBtnEl.appendChild(svgIcon(ChevronRight));
    this.reopenBtnEl.addEventListener('click', () => this.setInspectorCollapsed(false));
    this.rootEl.appendChild(this.reopenBtnEl);

    this.inspectorEl = document.createElement('aside');
    this.inspectorEl.className = 'left-inspector hud-glass';

    const header = document.createElement('div');
    header.className = 'panel-header';
    const title = document.createElement('div');
    title.className = 'panel-title';
    title.appendChild(svgIcon(Sliders));
    title.append('Engineering Inspector');
    const collapseBtn = document.createElement('button');
    collapseBtn.className = 'collapse-btn';
    collapseBtn.title = 'Collapse Inspector';
    collapseBtn.appendChild(svgIcon(ChevronLeft));
    collapseBtn.addEventListener('click', () => this.setInspectorCollapsed(true));
    header.append(title, collapseBtn);
    this.inspectorEl.appendChild(header);

    const scroll = document.createElement('div');
    scroll.className = 'inspector-scroll';

    // Section A: Building & Soil
    const secStruct = document.createElement('div');
    secStruct.className = 'section-card';
    secStruct.innerHTML = `<div class="section-heading"><span>Structure &amp; Soil</span></div>`;

    // Stories
    const rStories = this.makeRangeRow('Stories', '8 F', 2, 12, 1, 8, (v) => {
      this.building.stories = v;
      this.storiesValEl.textContent = `${v} F (${(v * this.building.storyHeightM).toFixed(0)}m)`;
      this.rebuildSystemsAndReset(true);
    });
    this.storiesSlider = rStories.input;
    this.storiesValEl = rStories.valEl;
    this.storiesValEl.textContent = '8 F (28m)';
    secStruct.appendChild(rStories.row);

    // Material
    const matRow = document.createElement('div');
    matRow.className = 'control-row';
    matRow.innerHTML = `<div class="control-label"><span>Structural System</span></div>`;
    this.materialSelect = document.createElement('select');
    this.materialSelect.className = 'hud-select';
    for (const mat of Object.values(MATERIALS)) {
      const opt = document.createElement('option');
      opt.value = mat.id;
      opt.textContent = mat.name;
      if (mat.id === this.building.material) opt.selected = true;
      this.materialSelect.appendChild(opt);
    }
    this.materialSelect.addEventListener('change', () => {
      const m = this.materialSelect.value as MaterialId;
      this.building.material = m;
      this.building.dampingRatio = MATERIALS[m].defaultDamping;
      this.dampingSlider.value = String(this.building.dampingRatio * 100);
      this.dampingValEl.textContent = `${(this.building.dampingRatio * 100).toFixed(1)}%`;
      this.rebuildSystemsAndReset(true);
    });
    matRow.appendChild(this.materialSelect);
    secStruct.appendChild(matRow);

    // Damping
    const rDamp = this.makeRangeRow('Inherent Damping ζ', '2.0%', 0, 10, 0.5, 2.0, (v) => {
      this.building.dampingRatio = v / 100;
      this.dampingValEl.textContent = `${v.toFixed(1)}%`;
      this.rebuildSystemsAndReset(true);
    });
    this.dampingSlider = rDamp.input;
    this.dampingValEl = rDamp.valEl;
    secStruct.appendChild(rDamp.row);

    // Soil Class
    const soilRow = document.createElement('div');
    soilRow.className = 'control-row';
    soilRow.innerHTML = `<div class="control-label"><span>Kanai-Tajimi Soil Site</span></div>`;
    this.soilSelect = document.createElement('select');
    this.soilSelect.className = 'hud-select';
    for (const soil of Object.values(SOIL_CLASSES)) {
      const opt = document.createElement('option');
      opt.value = soil.id;
      opt.textContent = soil.name;
      if (soil.id === this.soilClass) opt.selected = true;
      this.soilSelect.appendChild(opt);
    }
    this.soilSelect.addEventListener('change', () => {
      this.soilClass = this.soilSelect.value as SoilClass;
      this.ground.configure(this.scenarioId, this.soilClass, this.intensity);
      this.resetSimulation();
    });
    soilRow.appendChild(this.soilSelect);
    secStruct.appendChild(soilRow);

    // Excitation Intensity
    const rInt = this.makeRangeRow('Excitation Scale', '1.00×', 0.3, 2.0, 0.05, 1.0, (v) => {
      this.intensity = v;
      this.intensityValEl.textContent = `${v.toFixed(2)}×`;
      this.ground.configure(this.scenarioId, this.soilClass, this.intensity);
      if (this.scenarioId !== 'manual') this.resetSimulation();
    });
    this.intensitySlider = rInt.input;
    this.intensityValEl = rInt.valEl;
    secStruct.appendChild(rInt.row);

    scroll.appendChild(secStruct);

    // Section B: Tower B Retrofit Designer
    const secRetro = document.createElement('div');
    secRetro.className = 'section-card';
    secRetro.innerHTML = `
      <div class="section-heading">
        <span>Tower B Retrofit</span>
        <span class="mono" data-capex="$580k">$580k</span>
      </div>
    `;
    this.capexReadoutEl = secRetro.querySelector('[data-capex]')!;

    // TMD Toggle
    const tmdTog = this.makeToggleRow('Tuned Mass Damper (TMD)', this.retrofit.tmdEnabled, (checked) => {
      this.retrofit.tmdEnabled = checked;
      this.rebuildSystemsAndReset(true);
    });
    this.tmdToggle = tmdTog.input;
    secRetro.appendChild(tmdTog.row);

    const rTmdMass = this.makeRangeRow('TMD Mass Ratio μ', '6.0%', 1, 10, 0.5, 6.0, (v) => {
      this.retrofit.tmdMassRatio = v / 100;
      this.tmdMassValEl.textContent = `${v.toFixed(1)}%`;
      this.rebuildSystemsAndReset(true);
    });
    this.tmdMassSlider = rTmdMass.input;
    this.tmdMassValEl = rTmdMass.valEl;
    secRetro.appendChild(rTmdMass.row);

    const autoTuneBtn = document.createElement('button');
    autoTuneBtn.className = 'btn btn-autotune';
    autoTuneBtn.textContent = 'Auto-Tune Den Hartog Optimal';
    autoTuneBtn.addEventListener('click', () => this.autoTuneDenHartog());
    secRetro.appendChild(autoTuneBtn);

    const rTmdTune = this.makeRangeRow('Frequency Mistune', '1.00×', 0.5, 1.5, 0.02, 1.0, (v) => {
      this.retrofit.tmdTuningScale = v;
      this.tmdTuneValEl.textContent = `${v.toFixed(2)}×`;
      this.rebuildSystemsAndReset(false);
    });
    this.tmdTuneSlider = rTmdTune.input;
    this.tmdTuneValEl = rTmdTune.valEl;
    secRetro.appendChild(rTmdTune.row);

    const rTmdDamp = this.makeRangeRow('Damper Damping Scale', '1.00×', 0.2, 2.5, 0.05, 1.0, (v) => {
      this.retrofit.tmdDampingScale = v;
      this.tmdDampValEl.textContent = `${v.toFixed(2)}×`;
      this.rebuildSystemsAndReset(false);
    });
    this.tmdDampSlider = rTmdDamp.input;
    this.tmdDampValEl = rTmdDamp.valEl;
    secRetro.appendChild(rTmdDamp.row);

    this.tmdStatsEl = document.createElement('div');
    this.tmdStatsEl.className = 'tmd-stats-mini';
    secRetro.appendChild(this.tmdStatsEl);

    // Base Isolation Toggle
    const isoTog = this.makeToggleRow(
      'Lead-Rubber Base Isolation',
      this.retrofit.baseIsolationEnabled,
      (checked) => {
        this.retrofit.baseIsolationEnabled = checked;
        this.rebuildSystemsAndReset(true);
      },
    );
    secRetro.appendChild(isoTog.row);

    const rIsoP = this.makeRangeRow('Isolated Period T_iso', '2.6 s', 1.6, 3.6, 0.1, 2.6, (v) => {
      this.retrofit.isolationPeriodS = v;
      this.isoPeriodValEl.textContent = `${v.toFixed(1)} s`;
      this.rebuildSystemsAndReset(true);
    });
    this.isoPeriodSlider = rIsoP.input;
    this.isoPeriodValEl = rIsoP.valEl;
    secRetro.appendChild(rIsoP.row);

    // Cross-Bracing Toggle
    const braceTog = this.makeToggleRow(
      'Steel X-Bracing / Shear',
      this.retrofit.crossBracingEnabled,
      (checked) => {
        this.retrofit.crossBracingEnabled = checked;
        this.rebuildSystemsAndReset(true);
      },
    );
    secRetro.appendChild(braceTog.row);

    scroll.appendChild(secRetro);

    // Section C: Interactive Manual Shake Pad
    const secPad = document.createElement('div');
    secPad.className = 'section-card';
    secPad.innerHTML = `<div class="section-heading"><span>Manual Shake Actuator</span></div>`;

    this.shakePadEl = document.createElement('div');
    this.shakePadEl.className = 'shake-pad';
    this.shakePadEl.innerHTML = `
      <div class="shake-pad-center"></div>
      <div class="shake-pad-knob"></div>
      <span class="shake-pad-hint">DRAG HORIZONTALLY TO SHAKE</span>
    `;
    this.shakeKnobEl = this.shakePadEl.querySelector('.shake-pad-knob')!;
    this.setupManualShakePad();
    secPad.appendChild(this.shakePadEl);
    scroll.appendChild(secPad);

    this.inspectorEl.appendChild(scroll);
    this.rootEl.appendChild(this.inspectorEl);
  }

  private buildTelemetryDock(): void {
    this.dockEl = document.createElement('section');
    this.dockEl.className = 'telemetry-dock hud-glass';

    const header = document.createElement('div');
    header.className = 'dock-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'dock-tabs';
    const tabs: Array<['all' | 'time' | 'fft' | 'drift' | 'hyst', string]> = [
      ['all', 'All Telemetry'],
      ['time', 'Time-History'],
      ['fft', 'FFT Spectrum'],
      ['drift', 'Story Drift'],
      ['hyst', 'Hysteresis'],
    ];
    for (const [id, label] of tabs) {
      const btn = document.createElement('button');
      btn.className = `dock-tab ${id === 'all' ? 'is-active' : ''}`;
      btn.textContent = label;
      btn.addEventListener('click', () => {
        this.activeChartTab = id;
        header.querySelectorAll('.dock-tab').forEach((el) => el.classList.remove('is-active'));
        btn.classList.add('is-active');
        this.updateChartGridVisibility();
      });
      titleWrap.appendChild(btn);
    }

    const collapseDockBtn = document.createElement('button');
    collapseDockBtn.className = 'collapse-btn';
    collapseDockBtn.title = 'Toggle Telemetry Dock';
    const iconDown = svgIcon(ChevronDown);
    const iconUp = svgIcon(ChevronUp);
    iconUp.style.display = 'none';
    collapseDockBtn.append(iconDown, iconUp);
    collapseDockBtn.addEventListener('click', () => {
      const collapsed = this.dockEl.classList.toggle('is-collapsed');
      this.cameraBarEl.classList.toggle('dock-collapsed', collapsed);
      iconDown.style.display = collapsed ? 'none' : 'block';
      iconUp.style.display = collapsed ? 'block' : 'none';
    });

    header.append(titleWrap, collapseDockBtn);
    this.dockEl.appendChild(header);

    this.telemetryGridEl = document.createElement('div');
    this.telemetryGridEl.className = 'telemetry-grid';

    const mkSlot = (key: string) => {
      const slot = document.createElement('div');
      slot.className = 'chart-slot';
      slot.dataset.chart = key;
      const canvas = document.createElement('canvas');
      slot.appendChild(canvas);
      this.telemetryGridEl.appendChild(slot);
      return canvas;
    };

    this.canvasTime = mkSlot('time');
    this.canvasFft = mkSlot('fft');
    this.canvasDrift = mkSlot('drift');
    this.canvasHyst = mkSlot('hyst');

    this.dockEl.appendChild(this.telemetryGridEl);
    this.rootEl.appendChild(this.dockEl);
  }

  private updateChartGridVisibility(): void {
    const isAll = this.activeChartTab === 'all';
    this.telemetryGridEl.classList.toggle('single-view', !isAll);
    this.telemetryGridEl.querySelectorAll('.chart-slot').forEach((slot) => {
      const el = slot as HTMLElement;
      const show = isAll || el.dataset.chart === this.activeChartTab;
      el.classList.toggle('is-hidden', !show);
    });
  }

  private setupManualShakePad(): void {
    let dragging = false;
    const handlePointer = (clientX: number) => {
      const rect = this.shakePadEl.getBoundingClientRect();
      const norm = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const clamped = Math.max(-1, Math.min(1, norm));
      this.shakeKnobEl.style.left = `${(clamped * 0.5 + 0.5) * 100}%`;
      this.ground.setManualTarget(clamped);
    };

    this.shakePadEl.addEventListener('pointerdown', (e) => {
      dragging = true;
      this.shakePadEl.setPointerCapture(e.pointerId);
      this.shakePadEl.classList.add('is-active');
      if (this.scenarioId !== 'manual') {
        this.selectScenario('manual');
      }
      if (!this.isPlaying) this.togglePlay();
      handlePointer(e.clientX);
    });

    this.shakePadEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      handlePointer(e.clientX);
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      this.shakePadEl.classList.remove('is-active');
      this.shakeKnobEl.style.left = '50%';
      this.ground.setManualTarget(0);
    };
    this.shakePadEl.addEventListener('pointerup', endDrag);
    this.shakePadEl.addEventListener('pointercancel', endDrag);
  }

  private setInspectorCollapsed(collapsed: boolean): void {
    this.inspectorEl.classList.toggle('is-collapsed', collapsed);
    this.reopenBtnEl.classList.toggle('is-visible', collapsed);
    this.kpiRibbonEl.classList.toggle('inspector-collapsed', collapsed);
    this.cameraBarEl.classList.toggle('inspector-collapsed', collapsed);
    this.dockEl.classList.toggle('inspector-collapsed', collapsed);
  }

  private makeDivider(): HTMLElement {
    const d = document.createElement('div');
    d.className = 'bar-divider';
    return d;
  }

  private makeIconPill(
    iconNode: Parameters<typeof createElement>[0],
    label: string,
    active: boolean,
    onClick: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = `pill-btn ${active ? 'is-active' : ''}`;
    btn.appendChild(svgIcon(iconNode));
    const span = document.createElement('span');
    span.textContent = label;
    btn.appendChild(span);
    btn.addEventListener('click', onClick);
    return btn;
  }

  private makeRangeRow(
    label: string,
    initValText: string,
    min: number,
    max: number,
    step: number,
    value: number,
    onChange: (val: number) => void,
  ): { row: HTMLElement; input: HTMLInputElement; valEl: HTMLElement } {
    const row = document.createElement('div');
    row.className = 'control-row';
    const lbl = document.createElement('div');
    lbl.className = 'control-label';
    const title = document.createElement('span');
    title.textContent = label;
    const valEl = document.createElement('strong');
    valEl.textContent = initValText;
    lbl.append(title, valEl);

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.addEventListener('input', () => onChange(parseFloat(input.value)));

    row.append(lbl, input);
    return { row, input, valEl };
  }

  private makeToggleRow(
    label: string,
    checked: boolean,
    onChange: (checked: boolean) => void,
  ): { row: HTMLElement; input: HTMLInputElement } {
    const row = document.createElement('label');
    row.className = 'toggle-line';
    const txt = document.createElement('span');
    txt.textContent = label;

    const wrap = document.createElement('span');
    wrap.className = 'switch';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    const track = document.createElement('span');
    track.className = 'switch-track';
    wrap.append(input, track);

    row.append(txt, wrap);
    return { row, input };
  }

  private selectScenario(id: ScenarioId): void {
    this.scenarioId = id;
    for (const [key, btn] of this.scenarioBtns) {
      btn.classList.toggle('is-active', key === id);
    }

    // Automatically match authentic reference soil for historic scenarios
    if (id === 'mexico-1985') {
      this.soilClass = 'E';
    } else if (id === 'kobe-1995' || id === 'el-centro-1940' || id === 'tohoku-2011') {
      this.soilClass = 'C';
    }
    this.soilSelect.value = this.soilClass;

    this.ground.configure(this.scenarioId, this.soilClass, this.intensity);
    this.ground.resetManual();
    this.resetSimulation();
    if (!this.isPlaying) this.togglePlay();
  }

  private selectCameraPreset(preset: CameraPreset): void {
    for (const [key, btn] of this.cameraBtns) {
      btn.classList.toggle('is-active', key === preset);
    }
    this.scene.setCameraPreset(preset);
  }

  private togglePlay(): void {
    this.isPlaying = !this.isPlaying;
    const span = this.playPauseBtn.querySelector('span')!;
    const oldSvg = this.playPauseBtn.querySelector('svg');
    if (oldSvg) oldSvg.remove();
    this.playPauseBtn.prepend(svgIcon(this.isPlaying ? Pause : Play));
    span.textContent = this.isPlaying ? 'Pause' : 'Play';
    this.playPauseBtn.classList.toggle('is-active', this.isPlaying);
  }

  private cycleSpeed(): void {
    const speeds = [1.0, 0.5, 0.25];
    const nextIdx = (speeds.indexOf(this.timeScale) + 1) % speeds.length;
    this.timeScale = speeds[nextIdx]!;
    this.speedBtn.querySelector('span')!.textContent = `${this.timeScale}×`;
  }

  private toggleSplitMode(): void {
    this.splitMode = !this.splitMode;
    this.splitBtn.classList.toggle('is-active', this.splitMode);
    this.scene.setSplitMode(this.splitMode);
  }

  private toggleXray(): void {
    this.xrayMode = !this.xrayMode;
    this.xrayBtn.classList.toggle('is-active', this.xrayMode);
    this.scene.setXrayMode(this.xrayMode);
  }

  private cycleModeOverlay(): void {
    this.modeOverlay = ((this.modeOverlay + 1) % 4) as 0 | 1 | 2 | 3;
    this.scene.setModeOverlay(this.modeOverlay);
    this.modeBtn.classList.toggle('is-active', this.modeOverlay !== 0);
    this.modeBtn.querySelector('span')!.textContent =
      this.modeOverlay === 0 ? 'Modes' : `Mode φ${this.modeOverlay}`;
  }

  private toggleAudio(): void {
    const next = !this.audio.isEnabled();
    this.audio.setEnabled(next);
    this.audioBtn.classList.toggle('is-active', next);
    const oldSvg = this.audioBtn.querySelector('svg');
    if (oldSvg) oldSvg.remove();
    this.audioBtn.prepend(svgIcon(next ? Volume2 : VolumeX));
  }

  private autoTuneDenHartog(): void {
    this.retrofit.tmdEnabled = true;
    this.retrofit.tmdTuningScale = 1.0;
    this.retrofit.tmdDampingScale = 1.0;
    this.tmdToggle.checked = true;
    this.tmdTuneSlider.value = '1.0';
    this.tmdTuneValEl.textContent = '1.00×';
    this.tmdDampSlider.value = '1.0';
    this.tmdDampValEl.textContent = '1.00×';
    this.rebuildSystemsAndReset(true);
  }

  private loadMission(mission: ChallengeMission): void {
    this.building = { ...mission.building };
    this.scenarioId = mission.scenarioId;
    this.soilClass = mission.soilClass;
    this.intensity = mission.intensity;

    // Sync inspector controls
    this.storiesSlider.value = String(this.building.stories);
    this.storiesValEl.textContent = `${this.building.stories} F (${(this.building.stories * this.building.storyHeightM).toFixed(0)}m)`;
    this.materialSelect.value = this.building.material;
    this.dampingSlider.value = String(this.building.dampingRatio * 100);
    this.dampingValEl.textContent = `${(this.building.dampingRatio * 100).toFixed(1)}%`;
    this.soilSelect.value = this.soilClass;
    this.intensitySlider.value = String(this.intensity);
    this.intensityValEl.textContent = `${this.intensity.toFixed(2)}×`;

    for (const [key, btn] of this.scenarioBtns) {
      btn.classList.toggle('is-active', key === this.scenarioId);
    }

    this.ground.configure(this.scenarioId, this.soilClass, this.intensity);
    this.rebuildSystemsAndReset(true);
    if (!this.isPlaying) this.togglePlay();
  }

  private rebuildSystemsAndReset(rebuildMesh: boolean): void {
    this.systemA = buildStructuralSystem(this.building, BASELINE_RETROFIT);
    this.systemB = buildStructuralSystem(this.building, this.retrofit);

    const tmd = this.systemB.tmd;
    this.tmdStatsEl.innerHTML = `
      <div>Mass<strong>${(tmd.massKg / 1000).toFixed(1)} t</strong></div>
      <div>f_d / opt<strong>${tmd.freqHz.toFixed(2)} Hz</strong></div>
      <div>ζ_d<strong>${(tmd.dampingRatio * 100).toFixed(1)}%</strong></div>
    `;
    const capex = estimateRetrofitCostUsd(this.building, this.retrofit);
    this.capexReadoutEl.textContent = `$${(capex / 1000).toFixed(0)}k`;

    this.tmdMassSlider.disabled = !this.retrofit.tmdEnabled;
    this.tmdTuneSlider.disabled = !this.retrofit.tmdEnabled;
    this.tmdDampSlider.disabled = !this.retrofit.tmdEnabled;
    this.isoPeriodSlider.disabled = !this.retrofit.baseIsolationEnabled;

    if (rebuildMesh) {
      this.scene.rebuildTowers(
        this.building,
        BASELINE_RETROFIT,
        this.retrofit,
        this.systemA,
        this.systemB,
      );
    }
    this.resetSimulation();
  }

  private resetSimulation(): void {
    this.stateA = createTowerState(this.systemA);
    this.stateB = createTowerState(this.systemB);
    this.simTimeS = 0;
    this.physicsAccumulator = 0;
    this.telemetrySampleAccum = 0;
    this.telemetryHistory = [];
    this.groundFftBuf = [];
    this.roofAFftBuf = [];
    this.roofBFftBuf = [];
    this.currentGroundSample = this.ground.getSampleAt(0);
    this.scene.clearParticles();
  }

  private prewarmSimulation(durationS: number): void {
    const steps = Math.round(durationS / DT_PHYSICS);
    for (let i = 0; i < steps; i++) {
      this.stepPhysicsOnce();
    }
  }

  private stepPhysicsOnce(): void {
    if (this.scenarioId === 'manual') {
      this.currentGroundSample = this.ground.stepManual(DT_PHYSICS);
      const ag = this.currentGroundSample.accelMps2;
      stepTowerRK4(this.systemA, this.stateA, () => ag, this.simTimeS, DT_PHYSICS);
      stepTowerRK4(this.systemB, this.stateB, () => ag, this.simTimeS, DT_PHYSICS);
    } else {
      const groundFn = (t: number) => this.ground.getAccelerationAt(t);
      stepTowerRK4(this.systemA, this.stateA, groundFn, this.simTimeS, DT_PHYSICS);
      stepTowerRK4(this.systemB, this.stateB, groundFn, this.simTimeS, DT_PHYSICS);
      this.currentGroundSample = this.ground.getSampleAt(this.simTimeS + DT_PHYSICS);
    }

    this.simTimeS += DT_PHYSICS;
    this.telemetrySampleAccum += DT_PHYSICS;

    const samplePeriod = 1 / this.telemetrySampleRateHz;
    if (this.telemetrySampleAccum >= samplePeriod - 1e-9) {
      this.telemetrySampleAccum -= samplePeriod;
      this.recordTelemetrySample();
    }
  }

  private recordTelemetrySample(): void {
    const G = 9.80665;
    const n = this.building.stories;
    const gAcc = this.currentGroundSample.accelMps2 / G;
    const roofAAcc = (this.stateA.aTotal[n - 1] ?? 0) / G;
    const roofBAcc = (this.stateB.aTotal[n - 1] ?? 0) / G;
    const drift1A = (this.stateA.u[0]! - this.stateA.uBase) * 100;
    const drift1B = (this.stateB.u[0]! - this.stateB.uBase) * 100;

    this.telemetryHistory.push({
      t: this.simTimeS,
      groundAccelG: gAcc,
      towerARoofAccelG: roofAAcc,
      towerBRoofAccelG: roofBAcc,
      towerAMaxDriftPct: this.stateA.maxDriftRatio * 100,
      towerBMaxDriftPct: this.stateB.maxDriftRatio * 100,
      towerABaseShearMN: this.stateA.baseShearN / 1e6,
      towerBBaseShearMN: this.stateB.baseShearN / 1e6,
      towerADrift1Cm: drift1A,
      towerBDrift1Cm: drift1B,
    });

    if (this.telemetryHistory.length > 3000) {
      this.telemetryHistory.shift();
    }

    this.groundFftBuf.push(gAcc);
    this.roofAFftBuf.push(roofAAcc);
    this.roofBFftBuf.push(roofBAcc);
    if (this.groundFftBuf.length > 1024) {
      this.groundFftBuf.shift();
      this.roofAFftBuf.shift();
      this.roofBFftBuf.shift();
    }
  }

  private tick(nowMs: number): void {
    const realDt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    if (this.isPlaying) {
      const simDt = realDt * this.timeScale;
      this.physicsAccumulator += simDt;
      let steps = 0;
      while (this.physicsAccumulator >= DT_PHYSICS && steps < 40) {
        this.stepPhysicsOnce();
        this.physicsAccumulator -= DT_PHYSICS;
        steps++;
      }

      // Loop historic earthquake cleanly after scenario completion + 3s cool-down
      const maxDur = this.ground.getDurationS();
      if (this.scenarioId !== 'manual' && this.simTimeS >= maxDur + 3.0) {
        this.resetSimulation();
      }
    }

    const groundAccelG = this.currentGroundSample.accelMps2 / 9.80665;
    this.scene.renderFrame(
      this.currentGroundSample.dispM,
      groundAccelG,
      this.stateA,
      this.stateB,
      realDt,
    );

    this.audio.update(
      groundAccelG,
      Math.max(this.stateA.maxDriftRatio, this.stateB.maxDriftRatio),
      this.isPlaying,
    );

    this.updateHud();

    // Render 2D telemetry plots smoothly (~30 Hz)
    this.chartFrameCounter++;
    if (this.chartFrameCounter % 2 === 0 && !this.dockEl.classList.contains('is-collapsed')) {
      this.renderVisibleCharts();
    }

    requestAnimationFrame((t) => this.tick(t));
  }

  private renderVisibleCharts(): void {
    const tab = this.activeChartTab;
    if (tab === 'all' || tab === 'time') {
      renderTimeHistoryChart(this.canvasTime, this.telemetryHistory, this.splitMode);
    }
    if (tab === 'all' || tab === 'fft') {
      renderFftSpectrumChart(
        this.canvasFft,
        this.groundFftBuf,
        this.roofAFftBuf,
        this.roofBFftBuf,
        this.telemetrySampleRateHz,
        this.systemA.modalFrequenciesHz,
        this.splitMode,
      );
    }
    if (tab === 'all' || tab === 'drift') {
      renderDriftProfileChart(
        this.canvasDrift,
        this.stateA,
        this.stateB,
        this.building.stories,
        this.splitMode,
      );
    }
    if (tab === 'all' || tab === 'hyst') {
      renderHysteresisChart(this.canvasHyst, this.telemetryHistory, this.splitMode);
    }
  }

  private updateHud(): void {
    const driftA = this.stateA.maxDriftRatio * 100;
    const driftB = this.stateB.maxDriftRatio * 100;
    const driftRed = driftA > 0.02 ? ((driftA - driftB) / driftA) * 100 : 0;

    const accA = this.stateA.peakRoofAccelMps2 / 9.80665;
    const accB = this.stateB.peakRoofAccelMps2 / 9.80665;
    const accRed = accA > 0.005 ? ((accA - accB) / accA) * 100 : 0;

    this.kpiDriftDeltaEl.textContent = `${driftRed >= 0 ? '-' : '+'}${Math.abs(driftRed).toFixed(0)}%`;
    this.kpiDriftDeltaEl.className = `kpi-val ${driftRed >= 25 ? 'is-good' : driftRed >= 0 ? 'is-cyan' : 'is-bad'}`;

    this.kpiAccelDeltaEl.textContent = `${accRed >= 0 ? '-' : '+'}${Math.abs(accRed).toFixed(0)}%`;
    this.kpiTmdEnergyEl.textContent = `${(this.stateB.tmdEnergyDissipatedJ / 1000).toFixed(0)} kJ`;

    const f1 = this.systemB.modalFrequenciesHz[0] ?? 0;
    const t1 = this.systemB.modalPeriodsS[0] ?? 0;
    this.kpiModalEl.textContent = `${f1.toFixed(2)} Hz · ${t1.toFixed(2)} s`;

    const pga =
      this.scenarioId === 'manual'
        ? Math.abs(this.currentGroundSample.accelMps2) / 9.80665
        : this.ground.getPeakGroundAccelG();
    this.kpiClockEl.textContent = `${this.simTimeS.toFixed(1)} s · ${pga.toFixed(2)}g`;

    this.setAsceBadge(this.kpiAsceAEl, this.stateA.asceLevel, driftA);
    this.setAsceBadge(this.kpiAsceBEl, this.stateB.asceLevel, driftB);

    // Update projected 3D tower callout tags safely clamped inside viewport
    const labels = this.scene.getTowerLabelScreens(this.currentGroundSample.dispM);
    this.positionTowerTag(
      this.towerATagEl,
      labels.towerA,
      this.splitMode,
      'TOWER A · BASELINE',
      driftA,
      this.stateA.asceLevel,
      '#f43f5e',
    );
    const retroTag = this.retrofit.baseIsolationEnabled
      ? 'TOWER B · ISOLATED'
      : this.retrofit.tmdEnabled
        ? 'TOWER B · DEN HARTOG TMD'
        : this.retrofit.crossBracingEnabled
          ? 'TOWER B · X-BRACED'
          : 'TOWER B';
    this.positionTowerTag(
      this.towerBTagEl,
      labels.towerB,
      true,
      retroTag,
      driftB,
      this.stateB.asceLevel,
      '#22d3ee',
    );
  }

  private setAsceBadge(el: HTMLElement, level: AsceLevel, driftPct: number): void {
    el.className = `asce-pill asce-${level}`;
    el.textContent = `${level} · ${driftPct.toFixed(2)}%`;
  }

  private positionTowerTag(
    el: HTMLElement,
    proj: { x: number; y: number; visible: boolean },
    show: boolean,
    title: string,
    driftPct: number,
    asce: AsceLevel,
    dotColor: string,
  ): void {
    if (!show || !proj.visible) {
      el.classList.add('is-hidden');
      return;
    }
    const minLeft = this.inspectorEl.classList.contains('is-collapsed') ? 90 : 420;
    const maxLeft = window.innerWidth - 110;
    // Hide tag cleanly when its projected tower is off-stage (e.g. during close-up presets)
    if (proj.x < minLeft - 60 || proj.x > maxLeft + 60 || proj.y < 80 || proj.y > window.innerHeight - 200) {
      el.classList.add('is-hidden');
      return;
    }
    const clampedX = Math.max(minLeft, Math.min(maxLeft, proj.x));
    const clampedY = Math.max(148, Math.min(window.innerHeight - 280, proj.y));

    el.classList.remove('is-hidden');
    el.style.left = `${clampedX}px`;
    el.style.top = `${clampedY}px`;
    el.innerHTML = `
      <span class="tag-dot" style="background:${dotColor}"></span>
      <span>${title}</span>
      <span class="asce-pill asce-${asce}">${asce} ${driftPct.toFixed(2)}%</span>
    `;
  }
}

const appRoot = document.getElementById('app');
if (appRoot) {
  new QuakeSimApp(appRoot);
}
