import { ScenarioId, TelemetryPoint } from '../physics/types';

/**
 * Exports full simulation time-history telemetry to a downloadable CSV file.
 */
export function exportTelemetryCsv(
  scenarioId: ScenarioId,
  history: readonly TelemetryPoint[],
): void {
  const header = [
    'time_s',
    'ground_accel_g',
    'towerA_baseline_roof_accel_g',
    'towerB_retrofit_roof_accel_g',
    'towerA_max_drift_pct',
    'towerB_max_drift_pct',
    'towerA_base_shear_MN',
    'towerB_base_shear_MN',
    'towerA_story1_drift_cm',
    'towerB_story1_drift_cm',
  ].join(',');

  const rows = history.map((pt) =>
    [
      pt.t.toFixed(3),
      pt.groundAccelG.toFixed(5),
      pt.towerARoofAccelG.toFixed(5),
      pt.towerBRoofAccelG.toFixed(5),
      pt.towerAMaxDriftPct.toFixed(4),
      pt.towerBMaxDriftPct.toFixed(4),
      pt.towerABaseShearMN.toFixed(4),
      pt.towerBBaseShearMN.toFixed(4),
      pt.towerADrift1Cm.toFixed(3),
      pt.towerBDrift1Cm.toFixed(3),
    ].join(','),
  );

  const csvContent = `${header}\n${rows.join('\n')}\n`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `quakesim-telemetry-${scenarioId}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
