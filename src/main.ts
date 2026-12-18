import {
  Activity,
  BarChart3,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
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
import { LaboratoryScene, type RendererDiagnostics } from './scene/LaboratoryScene';
import './styles.css';
import { exportTelemetryCsv } from './ui/CsvExport';
import { ModalManager } from './ui/Modals';

interface TestHooksContract {
  seed: (n: number) => void;
  setState: (name: string) => Promise<{ state: string }>;
  setPausedForScreenshot: (paused: boolean) => void;
  setReducedMotion: (enabled: boolean) => void;
  hideDebugUi: (hide: boolean) => void;
}

interface GameDiagnostics {
  renderer: RendererDiagnostics;
  simTimeS: number;
  driftAPct: number;
  driftBPct: number;
  asceA: AsceLevel;
  asceB: AsceLevel;
}

declare global {
  interface Window {
    __THREE_GAME_TEST_HOOKS__?: TestHooksContract;
    __THREE_GAME_DIAGNOSTICS__?: GameDiagnostics;
  }
}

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

type RailTab = 'retrofit' | 'model' | 'actuator';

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
  private pausedForScreenshot = false;

  private ground = new GroundMotionEngine('mexico-1985', 'E', 1.0);
  private systemA!: StructuralSystem;
  private systemB!: StructuralSystem;
  private stateA!: TowerState;
  private stateB!: TowerState;

  private simTimeS = 0;
  private physicsAccumulator = 0;
  private telemetrySampleAccum = 0;
  private telemetrySampleRateHz = 50;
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
  private hudLayerEl!: HTMLElement;
  private topBarEl!: HTMLElement;
  private kpiStripEl!: HTMLElement;
  private bottomBarEl!: HTMLElement;
  private leftRailEl!: HTMLElement;
  private reopenBtnEl!: HTMLElement;
  private telemetryDrawerEl!: HTMLElement;
  private telemetryGridEl!: HTMLElement;
  private telemetryToggleBtn!: HTMLButtonElement;
  private towerATagEl!: HTMLElement;
  private towerBTagEl!: HTMLElement;

  private railTabBtns = new Map<RailTab, HTMLButtonElement>();
  private railPanes = new Map<RailTab, HTMLElement>();
  private activeRailTab: RailTab = 'retrofit';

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
  private isoToggle!: HTMLInputElement;
  private isoPeriodSlider!: HTMLInputElement;
  private isoPeriodValEl!: HTMLElement;
  private braceToggle!: HTMLInputElement;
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
    // Pre-advance 3.2s on first boot so Hero opens mid-shake with live divergence
    this.prewarmSimulation(3.2, false);

    this.installKeyboardShortcuts();
    this.installTestHooks();

    window.addEventListener('resize', () => this.scene.resize());
    requestAnimationFrame((now) => this.tick(now));
  }

  private buildDom(): void {
    this.rootEl.innerHTML = '';

    const viewport = document.createElement('div');
    viewport.className = 'viewport-canvas';
    this.rootEl.appendChild(viewport);

    this.hudLayerEl = document.createElement('div');
    this.hudLayerEl.className = 'hud-layer';
    this.rootEl.appendChild(this.hudLayerEl);

    // 1. Top Precision Command Rail (36px)
    this.topBarEl = document.createElement('header');
    this.topBarEl.className = 'top-bar cad-rail cad-brackets';

    const brand = document.createElement('div');
    brand.className = 'brand-group';
    const mark = document.createElement('div');
    mark.className = 'brand-mark';
    mark.appendChild(svgIcon(Activity));
    const bText = document.createElement('div');
    bText.className = 'brand-text';
    bText.innerHTML = `<span class="brand-title">QUAKESIM</span><span class="brand-sub">CAD LAB</span>`;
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
      btn.className = `cad-btn ${id === this.scenarioId ? 'is-active' : ''}`;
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
    this.playPauseBtn = this.makeIconBtn(Pause, 'Pause', true, () => this.togglePlay());
    const resetBtn = this.makeIconBtn(RotateCcw, 'Reset', false, () => this.resetSimulation());
    this.speedBtn = this.makeIconBtn(Zap, '1.0×', false, () => this.cycleSpeed());
    this.splitBtn = this.makeIconBtn(Layers, 'A/B', true, () => this.toggleSplitMode());
    playSec.append(this.playPauseBtn, resetBtn, this.speedBtn, this.splitBtn);
    this.topBarEl.appendChild(playSec);

    this.topBarEl.appendChild(this.makeDivider());

    // View toggles
    const viewSec = document.createElement('div');
    viewSec.className = 'bar-section';
    this.xrayBtn = this.makeIconBtn(Eye, 'X-Ray', false, () => this.toggleXray());
    this.modeBtn = this.makeIconBtn(Activity, 'Modes', false, () => this.cycleModeOverlay());
    this.audioBtn = this.makeIconBtn(VolumeX, 'Audio', false, () => this.toggleAudio());
    viewSec.append(this.xrayBtn, this.modeBtn, this.audioBtn);
    this.topBarEl.appendChild(viewSec);

    this.topBarEl.appendChild(this.makeDivider());

    // Modals & export
    const actionSec = document.createElement('div');
    actionSec.className = 'bar-section';
    const challengeBtn = this.makeIconBtn(Trophy, 'Challenge', false, () =>
      this.modals.openChallengeMode(),
    );
    challengeBtn.classList.add('is-accent');
    const verifyBtn = this.makeIconBtn(ShieldCheck, 'Verify', false, () =>
      this.modals.openVerifyMath(),
    );
    const reportBtn = this.makeIconBtn(FileText, 'Report', false, () =>
      this.modals.openEngineeringReport(),
    );
    const csvBtn = this.makeIconBtn(Download, 'CSV', false, () =>
      exportTelemetryCsv(this.scenarioId, this.telemetryHistory),
    );
    actionSec.append(challengeBtn, verifyBtn, reportBtn, csvBtn);
    this.topBarEl.appendChild(actionSec);

    this.hudLayerEl.appendChild(this.topBarEl);

    // 2. Top-Right Floating Tabular Monospace Telemetry Strip
    this.kpiStripEl = document.createElement('div');
    this.kpiStripEl.className = 'kpi-strip cad-rail';
    this.kpiStripEl.innerHTML = `
      <div class="kpi-cell"><span class="kpi-lbl">Drift Δ</span><span class="kpi-val is-good" data-kpi="drift-delta">0%</span></div>
      <div class="kpi-sep"></div>
      <div class="kpi-cell"><span class="kpi-lbl">Accel Δ</span><span class="kpi-val is-cyan" data-kpi="accel-delta">0%</span></div>
      <div class="kpi-sep"></div>
      <div class="kpi-cell"><span class="kpi-lbl">TMD</span><span class="kpi-val is-warn" data-kpi="tmd-energy">0 kJ</span></div>
      <div class="kpi-sep"></div>
      <div class="kpi-cell"><span class="kpi-lbl">Mode 1</span><span class="kpi-val kpi-wide" data-kpi="modal">0.72 Hz · 1.39 s</span></div>
      <div class="kpi-sep"></div>
      <div class="kpi-cell"><span class="kpi-lbl">Run</span><span class="kpi-val kpi-clock" data-kpi="clock">0.0 s · 0.00g</span></div>
      <div class="kpi-sep"></div>
      <div class="kpi-cell"><span class="kpi-lbl">A</span><span class="asce-tag asce-IO" data-kpi="asce-a">IO 0.00%</span></div>
      <div class="kpi-cell"><span class="kpi-lbl">B</span><span class="asce-tag asce-IO" data-kpi="asce-b">IO 0.00%</span></div>
    `;
    this.kpiDriftDeltaEl = this.kpiStripEl.querySelector('[data-kpi="drift-delta"]')!;
    this.kpiAccelDeltaEl = this.kpiStripEl.querySelector('[data-kpi="accel-delta"]')!;
    this.kpiTmdEnergyEl = this.kpiStripEl.querySelector('[data-kpi="tmd-energy"]')!;
    this.kpiModalEl = this.kpiStripEl.querySelector('[data-kpi="modal"]')!;
    this.kpiClockEl = this.kpiStripEl.querySelector('[data-kpi="clock"]')!;
    this.kpiAsceAEl = this.kpiStripEl.querySelector('[data-kpi="asce-a"]')!;
    this.kpiAsceBEl = this.kpiStripEl.querySelector('[data-kpi="asce-b"]')!;
    this.hudLayerEl.appendChild(this.kpiStripEl);

    // 3. Left Collapsible Floating CAD Parameter Rail
    this.buildLeftRail();

    // 4. Collapsible Bottom Telemetry Plots Drawer (collapsed by default for >=85% 3D viewport)
    this.buildTelemetryDrawer();

    // 5. Bottom Unified Camera & Telemetry Rail
    this.bottomBarEl = document.createElement('nav');
    this.bottomBarEl.className = 'bottom-bar cad-rail cad-brackets';
    this.bottomBarEl.setAttribute('aria-label', 'Camera and Telemetry Controls');

    const camIcon = svgIcon(Camera);
    camIcon.classList.add('cam-icon');
    camIcon.setAttribute('aria-hidden', 'true');
    this.bottomBarEl.appendChild(camIcon);

    const presets: Array<[CameraPreset, string]> = [
      ['overview', 'Overview'],
      ['tmd', 'TMD Close-Up'],
      ['isolator', 'Base Isolator'],
      ['elevation', 'Elevation 2D'],
      ['orbit', 'Auto-Orbit'],
    ];
    for (const [preset, label] of presets) {
      const btn = document.createElement('button');
      btn.className = `cad-btn ${preset === 'overview' ? 'is-active' : ''}`;
      btn.textContent = label;
      btn.addEventListener('click', () => this.selectCameraPreset(preset));
      this.cameraBtns.set(preset, btn);
      this.bottomBarEl.appendChild(btn);
    }

    this.bottomBarEl.appendChild(this.makeDivider());

    this.telemetryToggleBtn = this.makeIconBtn(BarChart3, 'Telemetry', false, () =>
      this.setTelemetryExpanded(this.telemetryDrawerEl.classList.contains('is-collapsed')),
    );
    this.bottomBarEl.appendChild(this.telemetryToggleBtn);

    this.hudLayerEl.appendChild(this.bottomBarEl);

    // 6. Projected 3D Tower HUD Badges
    this.towerATagEl = document.createElement('div');
    this.towerATagEl.className = 'tower-tag';
    this.towerBTagEl = document.createElement('div');
    this.towerBTagEl.className = 'tower-tag';
    this.hudLayerEl.append(this.towerATagEl, this.towerBTagEl);
  }

  private buildLeftRail(): void {
    this.reopenBtnEl = document.createElement('button');
    this.reopenBtnEl.className = 'rail-reopen-btn cad-rail cad-brackets';
    this.reopenBtnEl.title = 'Expand CAD Inspector [H]';
    this.reopenBtnEl.setAttribute('aria-label', 'Expand CAD Inspector');
    this.reopenBtnEl.appendChild(svgIcon(ChevronRight));
    const reopenLbl = document.createElement('span');
    reopenLbl.textContent = 'Design';
    this.reopenBtnEl.appendChild(reopenLbl);
    this.reopenBtnEl.addEventListener('click', () => this.setInspectorCollapsed(false));
    this.hudLayerEl.appendChild(this.reopenBtnEl);

    this.leftRailEl = document.createElement('aside');
    this.leftRailEl.className = 'left-rail cad-rail cad-brackets';

    const header = document.createElement('div');
    header.className = 'rail-header';
    const title = document.createElement('div');
    title.className = 'rail-title';
    title.appendChild(svgIcon(Sliders));
    title.append('Design Rail');

    this.capexReadoutEl = document.createElement('span');
    this.capexReadoutEl.className = 'rail-capex';
    this.capexReadoutEl.textContent = '$652k';

    const collapseBtn = document.createElement('button');
    collapseBtn.className = 'icon-ctrl-btn';
    collapseBtn.title = 'Collapse Rail [H]';
    collapseBtn.setAttribute('aria-label', 'Collapse Design Rail');
    collapseBtn.appendChild(svgIcon(ChevronLeft));
    collapseBtn.addEventListener('click', () => this.setInspectorCollapsed(true));
    header.append(title, this.capexReadoutEl, collapseBtn);
    this.leftRailEl.appendChild(header);

    // Compact 3-tab selector (eliminates card stacking & scrolling)
    const tabsBar = document.createElement('div');
    tabsBar.className = 'rail-tabs';
    const tabs: Array<[RailTab, string]> = [
      ['retrofit', 'Retrofit'],
      ['model', 'Structure'],
      ['actuator', 'Actuator'],
    ];
    for (const [id, label] of tabs) {
      const btn = document.createElement('button');
      btn.className = `rail-tab ${id === this.activeRailTab ? 'is-active' : ''}`;
      btn.textContent = label;
      btn.addEventListener('click', () => this.selectRailTab(id));
      this.railTabBtns.set(id, btn);
      tabsBar.appendChild(btn);
    }
    this.leftRailEl.appendChild(tabsBar);

    // Pane 1: Tower B Retrofit Designer (Default active tab)
    const paneRetro = document.createElement('div');
    paneRetro.className = 'rail-pane';

    const tmdTog = this.makeToggleRow('Tuned Mass Damper', this.retrofit.tmdEnabled, (checked) => {
      this.retrofit.tmdEnabled = checked;
      this.rebuildSystemsAndReset(true);
    });
    this.tmdToggle = tmdTog.input;
    paneRetro.appendChild(tmdTog.row);

    const rTmdMass = this.makeRangeRow('Mass Ratio μ', '6.0%', 1, 10, 0.5, 6.0, (v) => {
      this.retrofit.tmdMassRatio = v / 100;
      this.tmdMassValEl.textContent = `${v.toFixed(1)}%`;
      this.rebuildSystemsAndReset(true);
    });
    this.tmdMassSlider = rTmdMass.input;
    this.tmdMassValEl = rTmdMass.valEl;
    paneRetro.appendChild(rTmdMass.row);

    const autoTuneBtn = document.createElement('button');
    autoTuneBtn.className = 'btn btn-autotune';
    autoTuneBtn.textContent = 'Auto-Tune Den Hartog';
    autoTuneBtn.addEventListener('click', () => this.autoTuneDenHartog());
    paneRetro.appendChild(autoTuneBtn);

    const rTmdTune = this.makeRangeRow('Freq. Mistune', '1.00×', 0.5, 1.5, 0.02, 1.0, (v) => {
      this.retrofit.tmdTuningScale = v;
      this.tmdTuneValEl.textContent = `${v.toFixed(2)}×`;
      this.rebuildSystemsAndReset(false);
    });
    this.tmdTuneSlider = rTmdTune.input;
    this.tmdTuneValEl = rTmdTune.valEl;
    paneRetro.appendChild(rTmdTune.row);

    const rTmdDamp = this.makeRangeRow('Damper Damping', '1.00×', 0.2, 2.5, 0.05, 1.0, (v) => {
      this.retrofit.tmdDampingScale = v;
      this.tmdDampValEl.textContent = `${v.toFixed(2)}×`;
      this.rebuildSystemsAndReset(false);
    });
    this.tmdDampSlider = rTmdDamp.input;
    this.tmdDampValEl = rTmdDamp.valEl;
    paneRetro.appendChild(rTmdDamp.row);

    this.tmdStatsEl = document.createElement('div');
    this.tmdStatsEl.className = 'tmd-readout-row';
    paneRetro.appendChild(this.tmdStatsEl);

    const isoTog = this.makeToggleRow(
      'Base Isolation',
      this.retrofit.baseIsolationEnabled,
      (checked) => {
        this.retrofit.baseIsolationEnabled = checked;
        this.rebuildSystemsAndReset(true);
      },
    );
    this.isoToggle = isoTog.input;
    paneRetro.appendChild(isoTog.row);

    const rIsoP = this.makeRangeRow('Isolated Period T_iso', '2.6 s', 1.6, 3.6, 0.1, 2.6, (v) => {
      this.retrofit.isolationPeriodS = v;
      this.isoPeriodValEl.textContent = `${v.toFixed(1)} s`;
      this.rebuildSystemsAndReset(true);
    });
    this.isoPeriodSlider = rIsoP.input;
    this.isoPeriodValEl = rIsoP.valEl;
    paneRetro.appendChild(rIsoP.row);

    paneRetro.appendChild(this.makeHairlineRule());

    const braceTog = this.makeToggleRow(
      'Steel X-Bracing',
      this.retrofit.crossBracingEnabled,
      (checked) => {
        this.retrofit.crossBracingEnabled = checked;
        this.rebuildSystemsAndReset(true);
      },
    );
    this.braceToggle = braceTog.input;
    paneRetro.appendChild(braceTog.row);

    this.railPanes.set('retrofit', paneRetro);
    this.leftRailEl.appendChild(paneRetro);

    // Pane 2: Structure & Kanai-Tajimi Soil Model
    const paneModel = document.createElement('div');
    paneModel.className = 'rail-pane is-hidden';

    const rStories = this.makeRangeRow('Stories', '8 F (28m)', 2, 12, 1, 8, (v) => {
      this.building.stories = v;
      this.storiesValEl.textContent = `${v} F (${(v * this.building.storyHeightM).toFixed(0)}m)`;
      this.rebuildSystemsAndReset(true);
    });
    this.storiesSlider = rStories.input;
    this.storiesValEl = rStories.valEl;
    paneModel.appendChild(rStories.row);

    const matRow = document.createElement('div');
    matRow.className = 'control-row';
    matRow.innerHTML = `<div class="control-label"><span>Lateral System</span></div>`;
    this.materialSelect = document.createElement('select');
    this.materialSelect.className = 'cad-select';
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
    paneModel.appendChild(matRow);

    const rDamp = this.makeRangeRow('Inherent Damping ζ', '2.0%', 0, 10, 0.5, 2.0, (v) => {
      this.building.dampingRatio = v / 100;
      this.dampingValEl.textContent = `${v.toFixed(1)}%`;
      this.rebuildSystemsAndReset(true);
    });
    this.dampingSlider = rDamp.input;
    this.dampingValEl = rDamp.valEl;
    paneModel.appendChild(rDamp.row);

    paneModel.appendChild(this.makeHairlineRule());

    const soilRow = document.createElement('div');
    soilRow.className = 'control-row';
    soilRow.innerHTML = `<div class="control-label"><span>Kanai-Tajimi Soil Site</span></div>`;
    this.soilSelect = document.createElement('select');
    this.soilSelect.className = 'cad-select';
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
    paneModel.appendChild(soilRow);

    const rInt = this.makeRangeRow('Excitation Scale', '1.00×', 0.3, 2.0, 0.05, 1.0, (v) => {
      this.intensity = v;
      this.intensityValEl.textContent = `${v.toFixed(2)}×`;
      this.ground.configure(this.scenarioId, this.soilClass, this.intensity);
      if (this.scenarioId !== 'manual') this.resetSimulation();
    });
    this.intensitySlider = rInt.input;
    this.intensityValEl = rInt.valEl;
    paneModel.appendChild(rInt.row);

    this.railPanes.set('model', paneModel);
    this.leftRailEl.appendChild(paneModel);

    // Pane 3: Manual Shake Actuator
    const paneActuator = document.createElement('div');
    paneActuator.className = 'rail-pane is-hidden';

    const actHdr = document.createElement('div');
    actHdr.className = 'control-label';
    actHdr.innerHTML = `<span>Hydraulic Shake Actuator</span><strong>LIVE</strong>`;
    paneActuator.appendChild(actHdr);

    this.shakePadEl = document.createElement('div');
    this.shakePadEl.className = 'shake-pad';
    this.shakePadEl.innerHTML = `
      <div class="shake-pad-center"></div>
      <div class="shake-pad-knob"></div>
      <span class="shake-pad-hint">DRAG HORIZONTALLY</span>
    `;
    this.shakeKnobEl = this.shakePadEl.querySelector('.shake-pad-knob')!;
    this.setupManualShakePad();
    paneActuator.appendChild(this.shakePadEl);

    const note = document.createElement('p');
    note.className = 'actuator-note';
    note.textContent =
      'Dragging switches to Manual excitation and drives both servo-hydraulic tables in real time through the Kanai-Tajimi soil filter.';
    paneActuator.appendChild(note);

    this.railPanes.set('actuator', paneActuator);
    this.leftRailEl.appendChild(paneActuator);

    this.hudLayerEl.appendChild(this.leftRailEl);
  }

  private buildTelemetryDrawer(): void {
    this.telemetryDrawerEl = document.createElement('section');
    this.telemetryDrawerEl.className = 'telemetry-drawer cad-rail cad-brackets is-collapsed';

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
        this.renderVisibleCharts();
      });
      titleWrap.appendChild(btn);
    }

    const collapseDockBtn = document.createElement('button');
    collapseDockBtn.className = 'icon-ctrl-btn';
    collapseDockBtn.title = 'Collapse Telemetry Plots [T]';
    collapseDockBtn.setAttribute('aria-label', 'Collapse Telemetry Plots');
    collapseDockBtn.appendChild(svgIcon(ChevronDown));
    collapseDockBtn.addEventListener('click', () => this.setTelemetryExpanded(false));

    header.append(titleWrap, collapseDockBtn);
    this.telemetryDrawerEl.appendChild(header);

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

    this.telemetryDrawerEl.appendChild(this.telemetryGridEl);
    this.hudLayerEl.appendChild(this.telemetryDrawerEl);
  }

  private selectRailTab(tab: RailTab): void {
    this.activeRailTab = tab;
    for (const [id, btn] of this.railTabBtns) {
      btn.classList.toggle('is-active', id === tab);
    }
    for (const [id, pane] of this.railPanes) {
      pane.classList.toggle('is-hidden', id !== tab);
    }
  }

  private setTelemetryExpanded(expanded: boolean): void {
    this.telemetryDrawerEl.classList.toggle('is-collapsed', !expanded);
    this.telemetryToggleBtn.classList.toggle('is-active', expanded);
    if (expanded) {
      this.renderVisibleCharts();
    }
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
    this.shakePadEl.addEventListener('lostpointercapture', endDrag);
  }

  private setInspectorCollapsed(collapsed: boolean): void {
    this.leftRailEl.classList.toggle('is-collapsed', collapsed);
    this.reopenBtnEl.classList.toggle('is-visible', collapsed);
    this.telemetryDrawerEl.classList.toggle('inspector-collapsed', collapsed);
  }

  private makeDivider(): HTMLElement {
    const d = document.createElement('div');
    d.className = 'bar-divider';
    return d;
  }

  private makeHairlineRule(): HTMLElement {
    const r = document.createElement('div');
    r.className = 'hairline-rule';
    return r;
  }

  private makeIconBtn(
    iconNode: Parameters<typeof createElement>[0],
    label: string,
    active: boolean,
    onClick: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = `cad-btn ${active ? 'is-active' : ''}`;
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

    if (id === 'mexico-1985') {
      this.soilClass = 'E';
    } else if (id === 'kobe-1995' || id === 'el-centro-1940' || id === 'tohoku-2011') {
      this.soilClass = 'C';
    }
    this.soilSelect.value = this.soilClass;

    this.ground.configure(this.scenarioId, this.soilClass, this.intensity);
    this.ground.resetManual();
    this.resetSimulation();
    if (!this.isPlaying && !this.pausedForScreenshot) this.togglePlay();
  }

  private selectCameraPreset(preset: CameraPreset, immediate = false): void {
    for (const [key, btn] of this.cameraBtns) {
      btn.classList.toggle('is-active', key === preset);
    }
    this.scene.setCameraPreset(preset, immediate);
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
    this.setXrayState(!this.xrayMode);
  }

  private setXrayState(enabled: boolean): void {
    this.xrayMode = enabled;
    this.xrayBtn.classList.toggle('is-active', enabled);
    this.scene.setXrayMode(enabled);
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

    this.syncControlsToState();
    this.ground.configure(this.scenarioId, this.soilClass, this.intensity);
    this.rebuildSystemsAndReset(true);
    if (!this.isPlaying) this.togglePlay();
  }

  private syncControlsToState(): void {
    this.storiesSlider.value = String(this.building.stories);
    this.storiesValEl.textContent = `${this.building.stories} F (${(this.building.stories * this.building.storyHeightM).toFixed(0)}m)`;
    this.materialSelect.value = this.building.material;
    this.dampingSlider.value = String(this.building.dampingRatio * 100);
    this.dampingValEl.textContent = `${(this.building.dampingRatio * 100).toFixed(1)}%`;
    this.soilSelect.value = this.soilClass;
    this.intensitySlider.value = String(this.intensity);
    this.intensityValEl.textContent = `${this.intensity.toFixed(2)}×`;

    this.tmdToggle.checked = this.retrofit.tmdEnabled;
    this.tmdMassSlider.value = String(this.retrofit.tmdMassRatio * 100);
    this.tmdMassValEl.textContent = `${(this.retrofit.tmdMassRatio * 100).toFixed(1)}%`;
    this.tmdTuneSlider.value = String(this.retrofit.tmdTuningScale);
    this.tmdTuneValEl.textContent = `${this.retrofit.tmdTuningScale.toFixed(2)}×`;
    this.tmdDampSlider.value = String(this.retrofit.tmdDampingScale);
    this.tmdDampValEl.textContent = `${this.retrofit.tmdDampingScale.toFixed(2)}×`;
    this.isoToggle.checked = this.retrofit.baseIsolationEnabled;
    this.isoPeriodSlider.value = String(this.retrofit.isolationPeriodS);
    this.isoPeriodValEl.textContent = `${this.retrofit.isolationPeriodS.toFixed(1)} s`;
    this.braceToggle.checked = this.retrofit.crossBracingEnabled;

    for (const [key, btn] of this.scenarioBtns) {
      btn.classList.toggle('is-active', key === this.scenarioId);
    }
  }

  private rebuildSystemsAndReset(rebuildMesh: boolean): void {
    this.systemA = buildStructuralSystem(this.building, BASELINE_RETROFIT);
    this.systemB = buildStructuralSystem(this.building, this.retrofit);

    const tmd = this.systemB.tmd;
    this.tmdStatsEl.innerHTML = `
      <div>Mass<strong>${(tmd.massKg / 1000).toFixed(1)} t</strong></div>
      <div>f_d opt<strong>${tmd.freqHz.toFixed(2)} Hz</strong></div>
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

  private prewarmSimulation(durationS: number, renderTailVisuals = false): void {
    const steps = Math.round(durationS / DT_PHYSICS);
    const tailSteps = renderTailVisuals ? Math.min(steps, 550) : 0; // last ~1.1s at 0.002s physics dt
    const solidSteps = steps - tailSteps;

    for (let i = 0; i < solidSteps; i++) {
      this.stepPhysicsOnce();
    }

    if (tailSteps > 0) {
      const stepsPerVisualFrame = 10; // 0.02s visual frames
      for (let i = 0; i < tailSteps; i++) {
        this.stepPhysicsOnce();
        if ((i + 1) % stepsPerVisualFrame === 0 || i === tailSteps - 1) {
          const groundAccelG = this.currentGroundSample.accelMps2 / 9.80665;
          this.scene.renderFrame(
            this.currentGroundSample.dispM,
            groundAccelG,
            this.stateA,
            this.stateB,
            stepsPerVisualFrame * DT_PHYSICS,
            false,
          );
        }
      }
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

    const activelySimulating = this.isPlaying && !this.pausedForScreenshot;

    if (activelySimulating) {
      const simDt = realDt * this.timeScale;
      this.physicsAccumulator += simDt;
      let steps = 0;
      while (this.physicsAccumulator >= DT_PHYSICS && steps < 40) {
        this.stepPhysicsOnce();
        this.physicsAccumulator -= DT_PHYSICS;
        steps++;
      }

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
      this.pausedForScreenshot,
    );

    this.audio.update(
      groundAccelG,
      Math.max(this.stateA.maxDriftRatio, this.stateB.maxDriftRatio),
      activelySimulating,
    );

    this.updateHud();

    window.__THREE_GAME_DIAGNOSTICS__ = {
      renderer: this.scene.getDiagnostics(),
      simTimeS: this.simTimeS,
      driftAPct: this.stateA.maxDriftRatio * 100,
      driftBPct: this.stateB.maxDriftRatio * 100,
      asceA: this.stateA.asceLevel,
      asceB: this.stateB.asceLevel,
    };

    this.chartFrameCounter++;
    if (
      this.chartFrameCounter % 2 === 0 &&
      !this.telemetryDrawerEl.classList.contains('is-collapsed')
    ) {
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

    const labels = this.scene.getTowerLabelScreens(this.currentGroundSample.dispM);
    this.positionTowerTag(
      this.towerATagEl,
      labels.towerA,
      this.splitMode,
      'TOWER A · BASELINE',
      driftA,
      this.stateA.asceLevel,
      '#fb7185',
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
      '#38bdf8',
    );
  }

  private setAsceBadge(el: HTMLElement, level: AsceLevel, driftPct: number): void {
    el.className = `asce-tag asce-${level}`;
    el.textContent = `${level} ${driftPct.toFixed(2)}%`;
  }

  private positionTowerTag(
    el: HTMLElement,
    proj: { x: number; y: number; visible: boolean },
    show: boolean,
    title: string,
    driftPct: number,
    asce: AsceLevel,
    pipColor: string,
  ): void {
    const preset = this.scene.cameraRig.getPreset();
    if (!show || !proj.visible || preset === 'tmd' || preset === 'isolator') {
      el.classList.add('is-hidden');
      return;
    }
    const minLeft = this.leftRailEl.classList.contains('is-collapsed') ? 90 : 320;
    const maxLeft = window.innerWidth - 110;
    const drawerOpen = !this.telemetryDrawerEl.classList.contains('is-collapsed');
    const maxBottom = window.innerHeight - (drawerOpen ? 275 : 75);

    if (proj.x < minLeft - 60 || proj.x > maxLeft + 60 || proj.y < 52 || proj.y > maxBottom) {
      el.classList.add('is-hidden');
      return;
    }
    const clampedX = Math.max(minLeft, Math.min(maxLeft, proj.x));
    const clampedY = Math.max(118, Math.min(maxBottom, proj.y));

    el.classList.remove('is-hidden');
    el.style.left = `${clampedX}px`;
    el.style.top = `${clampedY}px`;
    el.innerHTML = `
      <span class="tag-pip" style="background:${pipColor}"></span>
      <span>${title}</span>
      <span class="asce-tag asce-${asce}">${asce} ${driftPct.toFixed(2)}%</span>
    `;
  }

  private installKeyboardShortcuts(): void {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        this.togglePlay();
      } else if (e.key === 'x' || e.key === 'X') {
        this.toggleXray();
      } else if (e.key === 't' || e.key === 'T') {
        this.setTelemetryExpanded(this.telemetryDrawerEl.classList.contains('is-collapsed'));
      } else if (e.key === 'h' || e.key === 'H') {
        this.setInspectorCollapsed(!this.leftRailEl.classList.contains('is-collapsed'));
      } else if (e.key === '1') {
        this.selectCameraPreset('overview');
      } else if (e.key === '2') {
        this.selectCameraPreset('tmd');
      } else if (e.key === '3') {
        this.selectCameraPreset('isolator');
      } else if (e.key === '4') {
        this.selectCameraPreset('elevation');
      } else if (e.key === '5') {
        this.selectCameraPreset('orbit');
      }
    });
  }

  private installTestHooks(): void {
    const supportedStates = new Set([
      'default',
      'xray',
      'tmd-closeup',
      'tmd-xray',
      'telemetry',
      'isolator',
      'verify',
    ]);

    window.__THREE_GAME_TEST_HOOKS__ = {
      seed: (n: number) => {
        this.scene.setSeed(n);
      },
      setPausedForScreenshot: (paused: boolean) => {
        this.pausedForScreenshot = paused;
      },
      setReducedMotion: (enabled: boolean) => {
        this.scene.setReducedMotion(enabled);
      },
      hideDebugUi: (_hide: boolean) => {
        // Production UI has no separate debug overlay
      },
      setState: async (name: string) => {
        if (!supportedStates.has(name)) {
          throw new Error(`Unknown test state: ${name}`);
        }
        this.modals.close();
        this.splitMode = true;
        this.splitBtn.classList.toggle('is-active', true);
        this.scene.setSplitMode(true);
        this.setInspectorCollapsed(false);
        this.selectRailTab('retrofit');

        if (name === 'isolator') {
          this.building = { stories: 8, storyHeightM: 3.5, material: 'steel', dampingRatio: 0.02 };
          this.retrofit = {
            ...BASELINE_RETROFIT,
            tmdEnabled: false,
            baseIsolationEnabled: true,
            isolationPeriodS: 2.8,
          };
          this.scenarioId = 'kobe-1995';
          this.soilClass = 'C';
          this.intensity = 1.0;
        } else {
          this.building = { stories: 8, storyHeightM: 3.5, material: 'steel', dampingRatio: 0.02 };
          this.retrofit = {
            tmdEnabled: true,
            tmdMassRatio: 0.06,
            tmdTuningScale: 1.0,
            tmdDampingScale: 1.0,
            baseIsolationEnabled: false,
            isolationPeriodS: 2.6,
            crossBracingEnabled: false,
          };
          this.scenarioId = 'mexico-1985';
          this.soilClass = 'E';
          this.intensity = 1.0;
        }

        this.syncControlsToState();
        this.ground.configure(this.scenarioId, this.soilClass, this.intensity);
        this.rebuildSystemsAndReset(true);

        const isXray = name === 'xray' || name === 'tmd-xray';
        this.setXrayState(isXray);
        this.setTelemetryExpanded(name === 'telemetry');

        if (name === 'tmd-closeup' || name === 'tmd-xray') {
          this.selectCameraPreset('tmd', true);
          this.prewarmSimulation(11.6, true);
        } else if (name === 'isolator') {
          this.selectCameraPreset('isolator', true);
          this.prewarmSimulation(5.6, true);
        } else {
          this.selectCameraPreset('overview', true);
          this.prewarmSimulation(9.3, true);
        }

        if (name === 'telemetry') {
          this.renderVisibleCharts();
        }
        if (name === 'verify') {
          this.modals.openVerifyMath();
        }

        this.updateHud();
        return { state: name };
      },
    };
  }
}

const appRoot = document.getElementById('app');
if (appRoot) {
  new QuakeSimApp(appRoot);
}
